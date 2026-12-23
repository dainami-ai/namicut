import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileHash } from "../project-core/linked-media";
import { readDelivery, recordExport } from "../project-core/delivery";
import { atomic, projectRelative } from "../project-core/store";
import { finishRetirement, retireCancelled } from "./retire";
import { uid } from "../project-core";
import {
  isExportTerminal,
  type ExportJob,
  type ExportRequest,
  type ExportProgress,
} from "./types";
export type ExportRunner = (
  request: ExportRequest,
  signal: AbortSignal,
  report: (p: ExportProgress) => void,
) => Promise<NonNullable<ExportJob["result"]>>;
/** One manager per app profile. Persistence is serialized; workers never mutate this index. */
export class ExportJobs {
  private jobs: ExportJob[] = [];
  private active = new Map<string, AbortController>();
  private retiring = new Map<string, Promise<void>>();
  private writes: Promise<unknown> = Promise.resolve();
  private submitting: Promise<unknown> = Promise.resolve();
  private closing = false;
  private waiters = new Map<
    string,
    { resolve: (j: ExportJob) => void; reject: (e: Error) => void }[]
  >();
  onChange = () => {};
  constructor(
    readonly root: string,
    private runner: ExportRunner,
    private capacity: () => number = () => 1,
  ) {}
  async init() {
    await fs.mkdir(this.root, { recursive: true });
    try {
      const stored = JSON.parse(
        await fs.readFile(path.join(this.root, "jobs.json"), "utf8"),
      );
      if (!Array.isArray(stored)) throw new Error("Invalid export job index");
      this.jobs = stored;
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
    for (const j of this.jobs) {
      if (j.stage === "cancelled")
        await finishRetirement(this.root, j.id, false).catch(() => {});
      if (!isExportTerminal(j.stage)) {
        try {
          const directory = path.join(this.root, j.id),
            receipt = JSON.parse(
              await fs.readFile(path.join(directory, "published.json"), "utf8"),
            );
          if (
            path.dirname(receipt.file) !==
              path.join(j.projectDirectory, "exports") ||
            (await fileHash(receipt.file)) !== receipt.contentHash
          )
            throw new Error("Output verification failed");
          let result;
          try {
            result = JSON.parse(
              await fs.readFile(path.join(directory, "completed.json"), "utf8"),
            );
            if (result.file !== receipt.file)
              throw new Error("Output path mismatch");
          } catch (e: any) {
            if (e.code !== "ENOENT" || !receipt.record) throw e;
            let delivery = await readDelivery(j.projectDirectory);
            if (
              !delivery.exports.some(
                (item) =>
                  item.path === projectRelative(j.projectDirectory, receipt.file),
              )
            )
              delivery = await recordExport(j.projectDirectory, receipt.record);
            result = {
              file: receipt.file,
              bytes: receipt.bytes,
              delivery,
              copyError:
                "Recovered after shutdown. Check any extra delivery copy.",
            };
            await atomic(path.join(directory, "completed.json"), result);
          }
          if (!this.jobs.some(other => other.retryOf === j.id))
            await finishRetirement(this.root, j.id, true).catch(() => {});
          // Covers receipts written before completion or by an older build.
          result.exportId ??= result.delivery?.exports?.find(
            (item: {path: string}) => item.path === projectRelative(j.projectDirectory, receipt.file),
          )?.id;
          j.result = result;
          j.stage = "completed";
          j.message = "Export complete";
          j.error = undefined;
        } catch {
          j.stage = "interrupted";
          j.error = "NamiCut closed before this export completed";
          j.message = j.error;
        }
        j.finishedAt = new Date().toISOString();
      }
    }
    await this.persist();
  }
  list(workspace: string) {
    return structuredClone(this.jobs.filter((j) => j.workspace === workspace));
  }
  get(id: string, workspace: string) {
    const job = this.jobs.find((j) => j.id === id && j.workspace === workspace);
    if (!job) throw new Error("Export job not found in this workspace");
    return structuredClone(job);
  }
  hasActive() {
    return this.jobs.some((j) => !isExportTerminal(j.stage));
  }
  private persist() {
    const copy = structuredClone(this.jobs);
    const task = this.writes.then(() =>
      atomic(path.join(this.root, "jobs.json"), copy),
    );
    this.writes = task.catch(() => {});
    return task;
  }
  private async update(id: string, patch: Partial<ExportJob>) {
    const j = this.jobs.find((j) => j.id === id)!;
    Object.assign(j, patch, { updatedAt: new Date().toISOString() });
    await this.persist();
    this.onChange();
    if (isExportTerminal(j.stage)) {
      for (const w of this.waiters.get(id) || []) {
        if (j.stage === "completed") w.resolve(structuredClone(j));
        else w.reject(new Error(j.error || j.message));
      }
      this.waiters.delete(id);
    }
    return structuredClone(j);
  }
  async submit(
    input: Omit<ExportRequest, "directory" | "job"> & {
      job: Omit<
        ExportJob,
        "id" | "createdAt" | "updatedAt" | "fingerprint" | "stage" | "message"
      >;
    },
    check?: () => void,
  ) {
    const operation = this.submitting.then(async () => {
      check?.();
      if (this.closing) throw new Error("NamiCut is closing");
      const fingerprint = createHash("sha256")
        .update(
          JSON.stringify([
            input.job.projectId,
            input.job.revision,
            input.job.settings,
            input.job.range,
            input.project,
            input.files,
            input.filename,
            input.copyFolder,
          ]),
        )
        .digest("hex");
      if (input.job.idempotencyKey) {
        const old = this.jobs.find(
          (j) =>
            j.workspace === input.job.workspace &&
            j.approvalId === input.job.approvalId && j.idempotencyKey === input.job.idempotencyKey,
        );
        if (old) {
          if (old.fingerprint !== fingerprint)
            throw new Error(
              "Idempotency key already used for a different export",
            );
          return structuredClone(old);
        }
      }
      const id = uid(),
        now = new Date().toISOString(),
        job: ExportJob = {
          ...input.job,
          id,
          fingerprint,
          createdAt: now,
          updatedAt: now,
          stage: "queued",
          message: "Waiting for rendering capacity",
        };
      const directory = path.join(this.root, id);
      await fs.mkdir(directory, { recursive: true });
      await atomic(path.join(directory, "request.json"), {
        ...input,
        job,
        directory,
      });
      try { check?.(); }
      catch (error) {
        await fs.rm(directory, { recursive: true, force: true });
        throw error;
      }
      this.jobs.unshift(job);
      await this.persist();
      this.onChange();
      queueMicrotask(() => this.pump());
      return structuredClone(job);
    });
    this.submitting = operation.catch(() => {});
    return operation;
  }
  private pump() {
    if (this.closing) return;
    const max = Math.max(1, Math.min(2, this.capacity()));
    // Leave room for interactive work. Never skip a waiting UHD render.
    const exclusive = ({ settings: s }: ExportJob) =>
      s.kind === "video" && !s.originalPicture && s.encodedWidth * s.encodedHeight >= 3840 * 2160;
    if (this.jobs.some((j) => this.active.has(j.id) && exclusive(j))) return;
    for (const j of this.jobs.slice().reverse()) {
      if (j.stage !== "queued") continue;
      if (this.active.size >= max || (this.active.size && exclusive(j))) return;
      const controller = new AbortController();
      this.active.set(j.id, controller);
      void this.execute(j.id, controller);
      if (exclusive(j)) return;
    }
  }
  private async execute(id: string, controller: AbortController) {
    try {
      await this.update(id, {
        stage: "preparing",
        message: "Preparing export",
        startedAt: new Date().toISOString(),
      });
      const request = JSON.parse(
        await fs.readFile(path.join(this.root, id, "request.json"), "utf8"),
      ) as ExportRequest;
      if (controller.signal.aborted) throw new Error("Export cancelled");
      let pending: ExportProgress | undefined,
        last = 0,
        reportError: unknown;
      const report = (p: ExportProgress) => {
        // A cancellation is visible before its disk write finishes and the signal fires.
        const stage = this.jobs.find((j) => j.id === id)!.stage;
        if (controller.signal.aborted || stage === "cancelling" || isExportTerminal(stage)) return;
        if (
          !["preparing", "animations", "assembling", "saving"].includes(p.stage)
        )
          return;
        pending = p;
        if (Date.now() - last > 200) {
          last = Date.now();
          const update = pending;
          pending = undefined;
          void this.update(id, {
            ...update,
            completed: update.completed,
            total: update.total,
            unit: update.unit,
            scene: update.scene,
            cached: update.cached,
          }).catch((e) => {
            reportError = e;
            controller.abort();
          });
        }
      };
      const result = await this.runner(request, controller.signal, report);
      if (reportError) throw reportError;
      // A published result wins a racing cancellation; never describe a verified file as absent.
      await this.update(id, {
        stage: "completed",
        message: result.copyError
          ? "Export complete; delivery copy failed"
          : "Export complete",
        result,
        completed: undefined,
        total: undefined,
        unit: undefined,
        finishedAt: new Date().toISOString(),
      });
    } catch (error) {
      if (
        this.closing &&
        this.jobs.find((j) => j.id === id)?.stage === "interrupted"
      )
        return;
      // Do not hold rendering capacity during source verification. Reserve the
      // snapshot before exposing "cancelled" so even an immediate retry waits.
      if (!this.closing && controller.signal.aborted &&
          this.jobs.find(j => j.id === id)?.stage === "cancelling") {
        const cleanup = retireCancelled(this.root, id)
          .catch(() => { /* Unavailable or ambiguous inputs stay recoverable. */ })
          .finally(() => this.retiring.delete(id));
        this.retiring.set(id, cleanup);
      }
      await this.update(id, {
        stage: controller.signal.aborted ? "cancelled" : "failed",
        message: controller.signal.aborted
          ? "Export cancelled"
          : "Export failed",
        error: String(error),
        finishedAt: new Date().toISOString(),
      }).catch(() => {});
    } finally {
      this.active.delete(id);
      this.pump();
    }
  }
  async cancel(id: string, workspace: string) {
    const job = this.get(id, workspace);
    if (isExportTerminal(job.stage)) return job;
    const c = this.active.get(id);
    if (c) {
      await this.update(id, {
        stage: "cancelling",
        message: "Cancelling export",
      });
      c.abort();
      return this.get(id, workspace);
    }
    const cancelled = await this.update(id, {
      stage: "cancelled",
      message: "Export cancelled",
      finishedAt: new Date().toISOString(),
    });
    this.pump();
    return cancelled;
  }
  async dismiss(id: string, workspace: string) {
    const j = this.get(id, workspace);
    if (!isExportTerminal(j.stage))
      throw new Error("Cancel an active export before dismissing it");
    return this.update(id, { dismissed: true });
  }
  async clear(workspace: string) {
    for (const j of this.jobs)
      if (j.workspace === workspace && isExportTerminal(j.stage))
        j.dismissed = true;
    await this.persist();
    this.onChange();
  }
  async retry(id: string, workspace: string, check?: () => void) {
    const j = this.get(id, workspace);
    if (!isExportTerminal(j.stage) || j.stage === "completed")
      throw new Error("Only stopped exports can be retried");
    await this.retiring.get(id);
    const r = JSON.parse(
      await fs.readFile(path.join(this.root, id, "request.json"), "utf8"),
    ) as ExportRequest;
    // Prefer the immutable verified copy, so retry survives edits to original media.
    try {
      const manifest = JSON.parse(
        await fs.readFile(
          path.join(r.directory, "snapshot-manifest.json"),
          "utf8",
        ),
      ) as ExportRequest["files"];
      r.files = await Promise.all(
        manifest.map(async (f) => {
          // A linked (pointed-to) source is re-checked against its original; it must not have changed.
          if (f.linked) return f;
          const source = path.join(r.directory, "snapshot", f.target);
          try {
            const s = await fs.stat(source);
            return { ...f, source, size: s.size, mtimeMs: s.mtimeMs };
          } catch (e: any) {
            if (e.code !== "ENOENT") throw e;
            // Keep the verified hash when rebuilding from the original.
            return f;
          }
        }),
      );
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
    // If preparation never completed, original file identities must still match.
    const {
      id: _,
      createdAt,
      updatedAt,
      fingerprint,
      stage,
      message,
      idempotencyKey,
      error,
      result,
      finishedAt,
      startedAt,
      dismissed,
      completed,
      total,
      unit,
      scene,
      cached,
      ...base
    } = j;
    return this.submit({
      ...r,
      filename: r.filename.replace(
        /(\.[^.]+)$/,
        "-retry-" + uid().slice(0, 8) + "$1",
      ),
      job: { ...base, retryOf: id },
    }, check);
  }
  wait(id: string, workspace: string): Promise<ExportJob> {
    const j = this.get(id, workspace);
    if (j.stage === "completed") return Promise.resolve(j);
    if (isExportTerminal(j.stage))
      return Promise.reject(new Error(j.error || j.message));
    return new Promise((resolve, reject) =>
      this.waiters.set(id, [
        ...(this.waiters.get(id) || []),
        { resolve, reject },
      ]),
    );
  }
  async shutdown() {
    this.closing = true;
    for (const [id, c] of this.active) {
      await this.update(id, {
        stage: "interrupted",
        message: "Export interrupted by app shutdown",
        error: "Retry when NamiCut reopens",
      });
      c.abort();
    }
    const deadline = Date.now() + 5000;
    while (this.active.size && Date.now() < deadline)
      await new Promise((r) => setTimeout(r, 25));
    await this.writes;
  }
}
