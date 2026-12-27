import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { IndexLine } from "../../packages/project-core/source-index";

export type TextResult = { lines?: IndexLine[]; error?: string };

/**
 * Reads text in pictures with the native helper (`nami-capture ocr`, macOS Vision).
 * Pictures can be added while earlier ones are still being read; `close` waits for the rest.
 */
export class ScreenText {
  private child: ChildProcessWithoutNullStreams;
  private next = 0;
  private waiting = new Map<number, { resolve: (r: TextResult) => void; timer?: ReturnType<typeof setTimeout> }>();
  private failed: Error | null = null;
  private exited: Promise<void>;
  private timeoutMs: number | undefined;
  constructor(helper: string, signal?: AbortSignal, timeoutMs?: number) {
    this.timeoutMs = timeoutMs;
    this.child = spawn(helper, ["ocr"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], signal });
    let buffer = "", errors = "";
    this.child.stdout.on("data", (d) => {
      buffer += String(d);
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const v = JSON.parse(line);
          const entry = this.waiting.get(v.id);
          if (!entry) continue;
          if (entry.timer) clearTimeout(entry.timer);
          this.waiting.delete(v.id);
          entry.resolve(v.error ? { error: String(v.error) } : { lines: Array.isArray(v.lines) ? v.lines : [] });
        } catch {}
      }
    });
    this.child.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
    this.child.stdin.on("error", () => {});
    this.exited = new Promise((resolve) => {
      const end = (e?: Error) => {
        if (!this.failed) this.failed = e ?? new Error(errors.trim() || "Reading text stopped");
        for (const entry of this.waiting.values()) {
          if (entry.timer) clearTimeout(entry.timer);
          entry.resolve({ error: this.failed.message });
        }
        this.waiting.clear();
        resolve();
      };
      this.child.on("error", end);
      this.child.on("close", () => end());
    });
  }
  private failAll(message: string) {
    if (!this.failed) this.failed = new Error(message);
    for (const entry of this.waiting.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.resolve({ error: this.failed.message });
    }
    this.waiting.clear();
    this.kill();
  }
  read(file: string): Promise<TextResult> {
    if (this.failed) return Promise.resolve({ error: this.failed.message });
    const id = ++this.next;
    return new Promise((resolve) => {
      const timer =
        this.timeoutMs && this.timeoutMs > 0
          ? setTimeout(() => this.failAll("Native helper timed out (run npm run build:native)"), this.timeoutMs)
          : undefined;
      this.waiting.set(id, { resolve, timer });
      this.child.stdin.write(JSON.stringify({ id, path: file }) + "\n");
    });
  }
  /** Waits for every picture already sent, then stops the helper. */
  async close() {
    this.child.stdin.end();
    if (this.timeoutMs && this.timeoutMs > 0) {
      let t: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.exited,
        new Promise<void>((resolve) => {
          t = setTimeout(() => { this.kill(); resolve(); }, this.timeoutMs);
        }),
      ]);
      if (t) clearTimeout(t);
    } else {
      await this.exited;
    }
  }
  kill() {
    this.child.kill("SIGTERM");
    setTimeout(() => { if (this.child.exitCode === null && !this.child.killed) this.child.kill("SIGKILL"); }, 400).unref();
  }
}

/** Reads a list of pictures; `onEach(i)` fires as each one finishes. */
export async function readScreenText(helper: string, files: string[], onEach?: (i: number) => void, timeoutMs?: number) {
  const reader = new ScreenText(helper, undefined, timeoutMs);
  const out = await Promise.all(files.map((f, i) => reader.read(f).then((r) => (onEach?.(i), r))));
  await reader.close();
  return out;
}
