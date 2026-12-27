import { operationScope, checkOperation } from "../../packages/project-core/operation-scope";
import { MediaSlots } from "./media-slots";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { binary, run } from "../../packages/project-core/store";
import { cachedCutout, cutoutPath, framePlan, sourceKey, workingSize, type CutoutJob } from "../../packages/project-core/cutout";
import type { Asset, Project } from "../../packages/project-core/index";

/** What the service needs from the open project (ProjectStore). */
export type CutoutStore = {
  snapshot(): Project | null;
  directory: string;
  assetPath(id: string): Promise<string>;
  readMedia(file: string, options: { trusted?: boolean; mode?: "copy" | "linked" }): Promise<Asset>;
  commit(command: any, revision: number, meta?: any): Promise<unknown>;
};

/**
 * Make cut-out jobs: one at a time, each in a worker process, progress for the "Making cut-out %" label. The
 * result is a normal asset ("<name> · cut-out.webm") beside the source; a second ask for the same source
 * content returns it (cached per source key).
 */
export class CutoutService {
  private jobs = new Map<string, CutoutJob>();
  // Only the computation is shared. Never hand a caller a live job or another approval's guard.
  private pending = new Map<string, {
    fast: boolean;
    callers: Map<string | undefined, (() => void) | undefined>;
    ready: Promise<CutoutJob>;
  }>();
  detach(owner: string, projectId?: string) {
    for (const [id, task] of this.pending) if (!projectId || id.startsWith(projectId + ":")) task.callers.delete(owner);
  }
  // Polling reads only this session's authorized job. Never re-prompt or start work on a poll.
  private requests = new WeakMap<object, Map<string, { job: CutoutJob; awaiting: boolean; denied?: boolean }>>();
  request(session: object, version: number, store: CutoutStore, assetId: string, owner: string,
    confirm: () => Promise<void>, verify: () => void) {
    verify();
    const project = store.snapshot();
    if (!project?.assets.some(a => a.id === assetId && a.kind === "video")) throw Error("Choose a video to cut out");
    const projectId = project.id;
    const key = JSON.stringify([owner, version, projectId, assetId]);
    const requests = this.requests.get(session) ?? new Map();
    this.requests.set(session, requests);
    let receipt = requests.get(key);
    if (!receipt) {
      const entry = { job: { projectId, assetId, state: "queued", progress: 0 } as CutoutJob, awaiting: true, denied: false };
      requests.set(key, entry);
      receipt = entry;
      void confirm().then(async () => {
        verify();
        if (store.snapshot()?.id !== projectId) throw Error("Project changed");
        entry.awaiting = false;
        const result = await operationScope.run({ check: verify }, () => this.start(store, assetId, false, owner));
        verify();
        entry.job = result.state === "queued" || result.state === "running"
          ? this.jobs.get(projectId + ":" + assetId) ?? result : result;
      }).catch(() => {
        entry.denied = entry.awaiting;
        entry.awaiting = false;
        entry.job = { ...entry.job, state: "failed", error: entry.denied ? "Cut-out approval declined or expired" : "Could not start cut-out" };
      });
    }
    const job: CutoutJob = { ...receipt.job };
    if (job.state === "ready" || job.state === "failed") requests.delete(key);
    return { job, awaitingApproval: receipt.awaiting, denied: !!receipt.denied };
  }
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private o: { slots?: MediaSlots; prepareModel?: (agent: boolean, progress: (percent: number) => void) => Promise<void>; executable: string; workerPath: string; modelDir: string; scratch: string; onChange: () => void }) {}
  list(projectId?: string) {
    return [...this.jobs.values()].filter((j) => !projectId || j.projectId === projectId);
  }
  private set(job: CutoutJob, value: Partial<CutoutJob>) {
    Object.assign(job, value);
    this.o.onChange();
  }
  /** Starts (or returns) the cut-out of `assetId`. Resolves at once with the job; the work runs in the background. */
  async start(store: CutoutStore, assetId: string, fast = false, owner?: string): Promise<CutoutJob> {
    const p = store.snapshot();
    if (!p) throw new Error("Open a project first");
    const asset = p.assets.find((a) => a.id === assetId);
    if (!asset || asset.kind !== "video") throw new Error("Choose a video to cut out");
    if (/ · cut-out\.webm$/.test(asset.name)) throw new Error("This file is a cut-out already");
    const id = `${p.id}:${assetId}`, caller = operationScope.getStore()?.check;
    caller?.();
    const pending = this.pending.get(id);
    if (pending) {
      if (pending.fast !== fast) throw new Error("Wait for the current cut-out to finish");
      pending.callers.set(owner, caller);
      const result = await pending.ready;
      if (!pending.callers.has(owner)) throw Error("Cut-out cancelled");
      caller?.();
      return { ...result };
    }
    const callers = new Map([[owner, caller]]);
    const check = () => {
      for (const [key, verify] of callers) {
        try { verify?.(); } catch { callers.delete(key); }
      }
      if (!callers.size) throw Error("Cut-out cancelled");
    };
    // Reserve the source before the first file lookup, including cache registration.
    const ready = operationScope.run({ check }, () => this.prepare(store, p, asset, id, fast, !!owner));
    this.pending.set(id, { fast, callers, ready });
    let job: CutoutJob | undefined;
    try {
      job = await ready;
      if (!callers.has(owner)) throw Error("Cut-out cancelled");
      caller?.();
      return { ...job };
    } finally {
      if (!job || job.state === "ready" || job.state === "failed") this.pending.delete(id);
    }
  }
  private async prepare(store: CutoutStore, p: Project, asset: Asset, id: string, fast: boolean, agent: boolean) {
    const assetId = asset.id;
    const file = await store.assetPath(assetId);
    const key = (fast ? "fast-" : "edge5-") + sourceKey(asset, await fs.stat(file));
    checkOperation();
    const cached = cachedCutout(p, asset, key);
    if (cached) return this.done(id, { projectId: p.id, assetId, progress: 1, state: "ready", resultId: cached.id });
    const output = path.join(store.directory, cutoutPath(asset, key));
    // Made before but not registered (the project was closed): register it now.
    if (await fs.stat(output).then((s) => s.size > 0, () => false)) return this.done(id, await this.register(store, p.id, assetId, output));
    const job: CutoutJob = { projectId: p.id, assetId, fast, progress: 0, state: "queued" };
    this.jobs.set(id, job);
    this.o.onChange();
    const work = () => this.run(store, job, asset, file, output, agent);
    this.queue = this.queue.then(() => this.o.slots ? this.o.slots.run(work) : work())
      .catch(e => this.set(job, { state: "failed", error: String(e) }))
      .finally(() => this.pending.delete(id));
    return job;
  }
  private done(id: string, job: CutoutJob) {
    this.jobs.set(id, job);
    this.o.onChange();
    return job;
  }
  private async register(store: CutoutStore, projectId: string, assetId: string, output: string): Promise<CutoutJob> {
    const p = store.snapshot();
    if (!p || p.id !== projectId) throw new Error("The project was closed: make the cut-out again to add it");
    checkOperation();
    const made = await store.readMedia(output, { trusted: true, mode: "copy" });
    made.cutoutFor = assetId;
    await store.commit({ type: "import", assets: [made], insert: false }, p.revision, { projectId, directory: store.directory });
    return { projectId, assetId, progress: 1, state: "ready", resultId: made.id };
  }
  private async run(store: CutoutStore, job: CutoutJob, asset: Asset, source: string, output: string, agent: boolean) {
    this.set(job, { state: "running" });
    const dir = path.join(this.o.scratch, `${job.projectId}-${job.assetId}`.replace(/[^\w.-]/g, "_"));
    try {
      checkOperation();
      await this.o.prepareModel?.(agent, percent => this.set(job, { progress: percent / 1000 }));
      checkOperation();
      const probe = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", source]));
      const s = probe.streams?.[0] ?? {};
      const plan = framePlan(s, asset.duration), size = workingSize(s.width ?? asset.width, s.height ?? asset.height);
      await fs.mkdir(dir, { recursive: true });
      const request = path.join(dir, "request.json");
      // Untagged sources read as BT.709, as the preview reads them.
      await fs.writeFile(request, JSON.stringify({ source, output, fast: job.fast, modelDir: this.o.modelDir, ffmpeg: binary("ffmpeg"), ...size, rate: plan.rate, frames: plan.frames,
        inMatrix: s.color_space && s.color_space !== "unknown" ? undefined : "bt709" }));
      const result = await new Promise<{ error?: string }>((resolve) => {
        const child = spawn(this.o.executable, [this.o.workerPath, "--namicut-cutout-worker", request],
          { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
        let buffer = "", last: any = {}, err = "";
        child.stdout.on("data", (d) => {
          buffer += String(d);
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) if (line.startsWith("NAMI_CUTOUT ")) {
            last = JSON.parse(line.slice(12));
            // The model download is the first 10 %.
            if (last.stage === "model") this.set(job, { progress: 0.1 * (last.progress ?? 0) });
            if (last.stage === "frames") this.set(job, { progress: 0.1 + 0.9 * last.progress });
          }
        });
        child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
        child.on("close", (code) => resolve(code === 0 && last.done ? {} : { error: last.error || err.trim().split("\n").pop() || "The cut-out stopped" }));
        child.on("error", (e) => resolve({ error: e.message }));
      });
      if (result.error) throw new Error(result.error);
      Object.assign(job, await this.register(store, job.projectId, job.assetId, output));
      this.o.onChange();
    } catch (e: any) {
      this.set(job, { state: "failed", error: String(e?.message || e) });
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
