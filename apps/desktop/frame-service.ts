import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { uid, type Project } from "../../packages/project-core/index";
import type { SnapshotFile } from "../../packages/export/types";
import { choosePreviewMode, type PreviewModeRequest, type PreviewRequest, type PreviewResult } from "../../packages/export/preview";

export type FrameRequest = {
  project: Project;
  files: SnapshotFile[];
  /** Private per-project folder with copy-on-write copies of the frame's media. */
  root: string;
  time: number;
  output: string;
  cacheRoot: string;
  sourceCache: string;
  maxEdge?: number;
};

/**
 * Draws frame pictures in hidden workers so agents never need the visible editor and never move
 * the user's playhead. Two lines: single frames (one at a time, never behind a preview) and
 * previews (up to two at once). Requests from a stopped agent can be cancelled.
 */
export class FrameService {
  /** Free slots per line; a job waits for a slot in its own line only. */
  private lines = {
    frame: { free: [0], next: [] as ((slot: number) => void)[] },
    preview: { free: [1, 2], next: [] as ((slot: number) => void)[] },
  };
  private running = new Map<string, AbortController>();
  private cancelled = new Map<string, number>();
  private waiting = new Set<{ owner: string; reject: (e: Error) => void }>();
  constructor(
    private readonly executable: string,
    private readonly workerPath: string,
    private readonly resources: string,
    private readonly workRoot: string,
    private readonly timeoutMs = 180_000,
  ) {}

  render(request: Omit<FrameRequest, "output">, owner = ""): Promise<Buffer> {
    return this.enqueue("frame", owner, () => this.run(request, owner));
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
      const root = request.root + ".preview-" + slot;
      try {
        const out = await this.spawnWorker({ ...request, root, mode: resolvedMode, kind: "preview", work: path.join(dir, "work") }, dir, owner, timeoutMs, "The preview took too long. Try a shorter range, or ask for fewer of frames, sound and video.");
        const sheet = out.result?.sheet ? await fs.readFile(out.result.sheet.file) : undefined;
        return { ...out.result, timings: { ...out.result.timings, queue }, ...(sheet ? { sheet: { ...out.result.sheet, png: sheet } } : {}) } as PreviewResult;
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
  }

  private enqueue<T>(lineName: "frame" | "preview", owner: string, job: (slot: number) => Promise<T>): Promise<T> {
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
    return Promise.race([work, cancelled]);
  }

  /** Cancels queued and running frames for one owner (for example a stopped agent). */
  cancel(owner: string) {
    this.cancelled.set(owner, Date.now());
    for (const w of this.waiting)
      if (w.owner === owner) {
        this.waiting.delete(w);
        w.reject(new Error("Frame cancelled"));
      }
    for (const [id, c] of this.running) if (id.startsWith(owner + ":")) c.abort();
  }

  private async run(request: Omit<FrameRequest, "output">, owner: string) {
    const dir = path.join(this.workRoot, "jobs", uid());
    const output = path.join(dir, "frame.png");
    try {
      await this.spawnWorker({ ...request, output }, dir, owner, this.timeoutMs, "Drawing the frame took too long. Try again, or try a shorter project.");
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
