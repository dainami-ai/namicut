import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { uid, type Project } from "../../packages/project-core/index";
import type { SnapshotFile } from "../../packages/export/types";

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
 * Draws frame pictures in a hidden worker, one at a time, so agents never need the visible
 * editor and never move the user's playhead. Requests from a stopped agent can be cancelled.
 */
export class FrameService {
  private tail: Promise<unknown> = Promise.resolve();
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
    const queuedAt = Date.now();
    let waiter!: { owner: string; reject: (e: Error) => void };
    // A cancelled frame stops waiting at once instead of holding its place in line.
    const cancelled = new Promise<never>((_, reject) => {
      waiter = { owner, reject };
      this.waiting.add(waiter);
    });
    const work = this.tail.then(() => {
      this.waiting.delete(waiter);
      if ((this.cancelled.get(owner) ?? -1) >= queuedAt) throw new Error("Frame cancelled");
      return this.run(request, owner);
    });
    this.tail = work.catch(() => {});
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
    const id = `${owner}:${uid()}`;
    const controller = new AbortController();
    this.running.set(id, controller);
    const dir = path.join(this.workRoot, "jobs", uid());
    await fs.mkdir(dir, { recursive: true });
    const output = path.join(dir, "frame.png"), requestFile = path.join(dir, "request.json");
    try {
      await fs.writeFile(requestFile, JSON.stringify({ ...request, output }));
      await new Promise<void>((resolve, reject) => {
        const child = spawn(this.executable, [this.workerPath, "--namicut-frame-worker", requestFile], {
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NAMI_EXPORT_RESOURCES: this.resources },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let result: { type: string; error?: string } | undefined, err = "", buffer = "";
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
        const timer = setTimeout(() => {
          stop();
          reject(new Error("Drawing the frame took too long. Try again, or try a shorter project."));
        }, this.timeoutMs);
        child.on("error", (e) => { clearTimeout(timer); reject(e); });
        child.on("close", () => {
          clearTimeout(timer);
          controller.signal.removeEventListener("abort", stop);
          if (controller.signal.aborted) reject(new Error("Frame cancelled"));
          else if (result?.type === "result") resolve();
          else reject(new Error(result?.error || err.trim() || "The frame could not be drawn"));
        });
      });
      return await fs.readFile(output);
    } finally {
      this.running.delete(id);
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
