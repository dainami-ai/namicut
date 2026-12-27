import { spawn } from "node:child_process";
import { promises as fs, rmSync } from "node:fs";
import path from "node:path";
import { uid, type Project } from "../../packages/project-core/index";
import type { SnapshotFile } from "../../packages/export/types";
import { choosePreviewMode, type PreviewModeRequest, type PreviewRequest, type PreviewResult } from "../../packages/export/preview";

export type FrameRequest = {
  project: Project;
  files: SnapshotFile[];
  /** Project cache key. Workers only write to private, service-created folders. */
  root: string;
  time: number;
  output: string;
  cacheRoot: string;
  sourceCache: string;
  maxEdge?: number;
};

/**
 * Draws frame pictures in hidden workers so agents never need the visible editor and never move
 * the user's playhead. Three lines: single frames (one at a time, never behind a preview),
 * interactive review captures (one dedicated slot, never behind agent frames) and previews (up to
 * two at once). Requests from a stopped agent or cancelled draft can be cancelled.
 */
export class FrameService {
  /** Free slots per line; a job waits for a slot in its own line only. */
  private lines = {
    frame: { free: [0], next: [] as ((slot: number) => void)[] },
    review: { free: [3], next: [] as ((slot: number) => void)[] },
    preview: { free: [1, 2], next: [] as ((slot: number) => void)[] },
  };
  private running = new Map<string, AbortController>();
  private cancelled = new Map<string, number>();
  private waiting = new Set<{ owner: string; reject: (e: Error) => void }>();
  // Only idle slots appear here. A running worker has exclusive ownership until close.
  private idle = new Map<number, { key: string; root: string; timer: NodeJS.Timeout }>();
  constructor(
    private readonly executable: string,
    private readonly workerPath: string,
    private readonly resources: string,
    private readonly workRoot: string,
    private readonly timeoutMs = 180_000,
    private readonly idleMs = 10 * 60_000,
  ) {}

  async recover() {
    const stopped = (pid: number) => {
      if (!Number.isSafeInteger(pid) || pid <= 0) return false;
      try { process.kill(pid, 0); return false; }
      catch (e: any) { return e.code === "ESRCH"; }
    };
    for (const entry of await fs.readdir(this.workRoot, { withFileTypes: true }).catch(() => [])) {
      const match = /^slot-(\d+)-(?:[a-f0-9]{8}|[a-f0-9-]{36})$/.exec(entry.name);
      if (!entry.isDirectory() || !match || !stopped(Number(match[1]))) continue;
      const root = path.join(this.workRoot, entry.name);
      try {
        const worker = Number(await fs.readFile(path.join(root, "worker.pid"), "utf8"));
        if (stopped(worker)) await fs.rm(root, { recursive: true, force: true });
      } catch { /* Unknown ownership or a busy directory: leave it alone. */ }
    }
  }

  close() {
    for (const { timer, root } of this.idle.values()) {
      clearTimeout(timer);
      try { rmSync(root, { recursive: true, force: true }); } catch { /* Retry on launch. */ }
    }
    this.idle.clear();
  }

  private async withRoot<T>(slot: number, key: string, work: (root: string) => Promise<T>) {
    const prior = this.idle.get(slot);
    this.idle.delete(slot);
    if (prior) clearTimeout(prior.timer);
    const discard = (dir: string) => fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    const retiring = prior && prior.key !== key ? discard(prior.root) : undefined;
    // Keep this name short: Windows image tools fail once a whole path reaches 260 characters.
    const slotDir = prior?.key === key ? prior.root : path.join(this.workRoot, `slot-${process.pid}-${uid().slice(0, 8)}`);
    const snapshotRoot = path.join(slotDir, "snapshot");
    try {
      const result = await work(snapshotRoot);
      await retiring;
      const timer = setTimeout(() => {
        if (this.idle.get(slot)?.root !== slotDir) return;
        this.idle.delete(slot);
        void discard(slotDir);
      }, this.idleMs).unref();
      this.idle.set(slot, { key, root: slotDir, timer });
      return result;
    } catch (error) {
      // A stopped worker might have left an incomplete copy or an old manifest.
      await discard(slotDir);
      throw error;
    }
  }

  render(
    request: Omit<FrameRequest, "output">,
    owner = "",
    options: { line?: "frame" | "review"; timeoutMs?: number } = {},
  ): Promise<Buffer> {
    const line = options.line ?? "frame";
    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    return this.enqueue(line, owner, (slot) =>
      this.withRoot(slot, request.root, (root) => this.run({ ...request, root }, owner, timeoutMs)),
    );
  }

  /** A preview (frame sheet, sound facts, small video) waits in the preview line, never in front of single frames. */
  preview(
    request: Omit<PreviewRequest, "kind" | "work" | "mode">,
    owner = "",
    mode: PreviewModeRequest = "auto",
    exportActive: () => boolean = () => false,
    timeoutMs = 600_000,
  ): Promise<PreviewResult> {
    const queuedAt = Date.now();
    const busy = () => this.lines.preview.free.length < 1 || this.lines.frame.free.length === 0 || exportActive();
    const busyOnArrival = this.lines.preview.free.length < 2 || busy();
    return this.enqueue("preview", owner, async (slot) => {
      const queue = Date.now() - queuedAt;
      if (request.video && mode === "auto" && !busyOnArrival && !busy()) {
        // Let requests dispatched together reserve their slots before the first worker commits to a frame rate.
        await new Promise<void>((resolve) => setTimeout(resolve, 120));
      }
      if ((this.cancelled.get(owner) ?? -1) >= queuedAt) throw new Error("Frame cancelled");
      const resolvedMode = choosePreviewMode(mode, busyOnArrival || busy());
      const dir = path.join(this.workRoot, "jobs", uid());
      // Each active preview needs its own snapshot, even when the requests span different revisions of one project.
      return this.withRoot(slot, request.root, async (root) => {
        try {
          const out = await this.spawnWorker({ ...request, root, mode: resolvedMode, kind: "preview", work: path.join(dir, "work") }, dir, owner, timeoutMs, "The preview took too long. Try a shorter range, or ask for fewer of frames, sound and video.");
          const sheet = out.result?.sheet ? await fs.readFile(out.result.sheet.file) : undefined;
          return { ...out.result, timings: { ...out.result.timings, queue }, ...(sheet ? { sheet: { ...out.result.sheet, png: sheet } } : {}) } as PreviewResult;
        } finally {
          await fs.rm(dir, { recursive: true, force: true });
        }
      });
    });
  }

  private enqueue<T>(lineName: "frame" | "review" | "preview", owner: string, job: (slot: number) => Promise<T>): Promise<T> {
    const line = this.lines[lineName];
    const queuedAt = Date.now();
    let waiter!: { owner: string; reject: (e: Error) => void };
    // A cancelled frame stops waiting at once instead of holding its place in line.
    const cancelled = new Promise<never>((_, reject) => {
      waiter = { owner, reject };
      this.waiting.add(waiter);
    });
    const slot = new Promise<number>((resolve) => {
      const available = line.free.pop();
      if (available === undefined) line.next.push(resolve);
      else resolve(available);
    });
    const work = slot.then(async (available) => {
      try {
        this.waiting.delete(waiter);
        if ((this.cancelled.get(owner) ?? -1) >= queuedAt) throw new Error("Frame cancelled");
        return await job(available);
      } finally {
        const next = line.next.shift();
        if (next) next(available);
        else line.free.push(available);
      }
    });
    void cancelled.catch(() => {});
    void work.catch(() => {});
    return Promise.race([work, cancelled]);
  }

  /** Cancels queued and running frames for one owner (for example a stopped agent or discarded draft). */
  cancel(owner: string) {
    this.cancelled.set(owner, Date.now());
    if (this.cancelled.size > 200) this.cancelled.delete(this.cancelled.keys().next().value!);
    for (const w of this.waiting)
      if (w.owner === owner) {
        this.waiting.delete(w);
        w.reject(new Error("Frame cancelled"));
      }
    for (const [id, c] of this.running) if (id.startsWith(owner + ":")) c.abort();
  }

  private async run(request: Omit<FrameRequest, "output">, owner: string, timeoutMs: number) {
    const dir = path.join(this.workRoot, "jobs", uid());
    const output = path.join(dir, "frame.png");
    try {
      await this.spawnWorker({ ...request, output }, dir, owner, timeoutMs, "Drawing the frame took too long. Try again, or try a shorter project.");
      return await fs.readFile(output);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  /** Runs one worker request in `dir`; resolves with its result line. */
  private async spawnWorker(request: object, dir: string, owner: string, timeoutMs: number, tooLong: string) {
    const id = `${owner}:${uid()}`;
    const controller = new AbortController();
    this.running.set(id, controller);
    await fs.mkdir(dir, { recursive: true });
    const requestFile = path.join(dir, "request.json");
    try {
      await fs.writeFile(requestFile, JSON.stringify(request));
      return await new Promise<{ type: string; error?: string; result?: any }>((resolve, reject) => {
        const child = spawn(this.executable, [this.workerPath, "--namicut-frame-worker", requestFile], {
          windowsHide: true,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NAMI_EXPORT_RESOURCES: this.resources },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let result: { type: string; error?: string; result?: any } | undefined, err = "", buffer = "";
        child.stdout.on("data", (d) => {
          buffer += String(d);
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) if (line.startsWith("NAMI_FRAME ")) result = JSON.parse(line.slice(11));
        });
        child.stderr.on("data", (d) => (err = (err + d).slice(-3000)));
        const stop = () => child.kill("SIGTERM");
        // A cancel that arrived while the request was being written still stops the worker.
        if (controller.signal.aborted) stop();
        else controller.signal.addEventListener("abort", stop, { once: true });
        let timedOut = false;
        let forceStop: ReturnType<typeof setTimeout> | undefined;
        const timer = setTimeout(() => {
          timedOut = true;
          stop();
          forceStop = setTimeout(() => child.kill("SIGKILL"), 2000);
        }, timeoutMs);
        child.on("error", (e) => { clearTimeout(timer); reject(e); });
        child.on("close", () => {
          clearTimeout(timer);
          clearTimeout(forceStop);
          controller.signal.removeEventListener("abort", stop);
          if (timedOut) reject(new Error(tooLong));
          else if (controller.signal.aborted) reject(new Error("Frame cancelled"));
          else if (result?.type === "result") resolve(result);
          else reject(new Error(result?.error || err.trim() || "The frame could not be drawn"));
        });
      });
    } finally {
      this.running.delete(id);
    }
  }
}
