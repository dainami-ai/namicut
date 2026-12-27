import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { operationScope } from "./operation-scope";
import type { ProjectSession, ChangeMeta } from "./store";
import { samePath } from "./files";

export type CaptureStatus = {
  id: string;
  projectId: string;
  stage: "queued" | "recording" | "importing" | "done" | "cancelled" | "failed";
  position: number;
  reason?: string;
};

type CaptureOwner = {
  session: ProjectSession;
  /** Browser and project approvals are independent. The host invalidates both on stop. */
  check: () => void;
  signal: AbortSignal;
  maxBytes: number;
  meta?: ChangeMeta;
};

type Take = { file: string; interactions?: string; insert?: boolean };

export type CaptureContext = {
  id: string;
  directory: string;
  signal: AbortSignal;
  /** Check before browser actions and as the recording grows. */
  check: (bytes?: number) => void;
  /** Supply the revision explicitly. A stale write can be reviewed and retried while the take is live. */
  register: (take: Take, revision: number) => ReturnType<ProjectSession["importBrowserTake"]>;
};

type Pending = { start: () => void; status: CaptureStatus };

/**
 * One queue per local host, independent of native desktop capture. Only trusted
 * recorder adapters run here. Each owns one fresh browser context and must close
 * it on abort and before returning. Never accept a script or a root from a tool.
 */
export class BrowserCaptureQueue {
  private readonly waiting: Pending[] = [];
  private running = 0;
  private constrained = false;

  constructor(
    private readonly scratch: string,
    private readonly qualifiedSlots: 1 | 2 = 1,
  ) {
    if (qualifiedSlots !== 1 && qualifiedSlots !== 2) throw new Error("Unsupported browser recording capacity");
  }

  /** Pressure only changes admission. Never interrupt a healthy recording. */
  setConstrained(value: boolean) {
    this.constrained = value;
    this.pump();
  }

  private pump() {
    const slots = this.constrained ? 1 : this.qualifiedSlots;
    while (this.running < slots && this.waiting.length) {
      const next = this.waiting.shift()!;
      this.running++;
      next.start();
    }
    this.waiting.forEach(({ status }, index) => {
      status.position = index + 1;
      status.reason = this.constrained ? "System under load" : "Waiting for a browser recording slot";
    });
  }

  submit<T>(owner: CaptureOwner, work: (ctx: CaptureContext) => Promise<T>) {
    const { session, maxBytes, meta, check: authorized } = owner;
    const parent = operationScope.getStore();
    const id = randomUUID();
    const status: CaptureStatus = { id, projectId: session.id, stage: "queued", position: 0 };
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, owner.signal]);
    let active = true;
    const check = (bytes = 0) => {
      signal.throwIfAborted();
      if (!active) throw new Error("Browser recording has ended");
      parent?.check();
      authorized();
      if (
        !Number.isSafeInteger(maxBytes) ||
        maxBytes <= 0 ||
        !Number.isSafeInteger(bytes) ||
        bytes < 0 ||
        bytes > maxBytes
      )
        throw new Error("Browser recording storage budget exceeded");
    };
    const execute = async () => {
      check();
      const directory = await fs.mkdtemp(path.join(this.scratch, "browser-"));
      try {
        check();
        let registered = false,
          registering = false;
        const register = async (take: Take, revision: number) => {
          check();
          if (registered) throw new Error("A recording has already been registered");
          if (registering) throw new Error("Recording registration already in progress");
          registering = true;
          try {
            const file = await fs.realpath(take.file);
            if (!samePath(path.dirname(file), await fs.realpath(directory)))
              throw new Error("Use this recording's own output");
            const stat = await fs.stat(file);
            if (!stat.isFile() || stat.nlink !== 1) throw new Error("Use a private recording file");
            check(stat.size);
            status.stage = "importing";
            const receipt = await session.importBrowserTake(
              {
                file,
                projectId: status.projectId,
                requestId: id,
                revision,
                interactions: take.interactions,
                insert: take.insert,
              },
              meta,
            );
            registered = true;
            return receipt;
          } finally {
            registering = false;
            if (!registered) status.stage = "recording";
          }
        };
        const value = await work({ id, directory, signal, check, register });
        if (!registered) check();
        return value;
      } finally {
        active = false;
        await fs.rm(directory, { recursive: true, force: true, maxRetries: 2 });
      }
    };
    const result = new Promise<T>((resolve, reject) => {
      const cancel = () => {
        const i = this.waiting.indexOf(item);
        if (i < 0) return;
        this.waiting.splice(i, 1);
        status.stage = "cancelled";
        status.position = 0;
        delete status.reason;
        reject(signal.reason);
        this.pump();
      };
      const item: Pending = {
        status,
        start: async () => {
          signal.removeEventListener("abort", cancel);
          status.stage = "recording";
          status.position = 0;
          delete status.reason;
          // Restore the submitting caller, even when a different caller freed the slot.
          try {
            const value = await operationScope.run({ check, inputs: parent?.inputs }, execute);
            status.stage = "done";
            resolve(value);
          } catch (error) {
            status.stage = signal.aborted ? "cancelled" : "failed";
            reject(error);
          } finally {
            this.running--;
            this.pump();
          }
        },
      };
      this.waiting.push(item);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
      else this.pump();
    });
    return { result, status: () => ({ ...status }), cancel: () => controller.abort() };
  }
}
