import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { Rect } from "./beside";

export type HelperEvent = { event: "moved" | "resized"; pid: number; frame: Rect };
export type HelperApp = { pid: number; name: string; bundleId: string; windows?: { windowId: number; frame: Rect }[] };

/**
 * Talks to `nami-window`, the small macOS helper that finds, moves and watches another app's
 * window. Started on first use; restarted after it exits. macOS only.
 */
export class WindowHelper {
  private child: ChildProcessWithoutNullStreams | null = null;
  private next = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private buffer = "";
  onEvent: (e: HelperEvent) => void = () => {};
  constructor(private readonly executable: string) {}

  get supported() {
    return process.platform === "darwin";
  }

  private start() {
    if (this.child) return this.child;
    const child = spawn(this.executable, [], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      for (let i; (i = this.buffer.indexOf("\n")) >= 0; ) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (line) this.line(line);
      }
    });
    child.stderr.on("data", (d) => console.error("nami-window:", String(d).trim()));
    const gone = (why: string) => {
      if (this.child !== child) return;
      this.child = null;
      this.buffer = "";
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(why)); }
      this.pending.clear();
    };
    child.on("error", (e) => gone(`Window helper could not start: ${e.message}`));
    child.on("exit", () => gone("Window helper stopped"));
    this.child = child;
    return child;
  }

  private line(line: string) {
    let msg: any;
    try { msg = JSON.parse(line); } catch { return; }
    if (typeof msg.id === "number") {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg);
      else p.reject(Object.assign(new Error(msg.error || "Window helper failed"), { code: msg.code }));
    } else if (msg.event === "moved" || msg.event === "resized") {
      this.onEvent(msg as HelperEvent);
    }
  }

  request<T = any>(cmd: string, args: Record<string, unknown> = {}, timeoutMs = 4000): Promise<T> {
    if (!this.supported) return Promise.reject(new Error("Sitting beside another app needs macOS."));
    const child = this.start();
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Window helper did not answer (${cmd})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, cmd, ...args }) + "\n");
    });
  }

  front() { return this.request<HelperApp>("front"); }
  appForPid(pid: number) { return this.request<HelperApp & { chain: number[] }>("appForPid", { pid }); }
  window(pid: number) { return this.request<{ frame: Rect; fullScreen: boolean; title: string }>("window", { pid }); }
  move(pid: number, r: Rect) { return this.request<{ frame: Rect }>("move", { pid, x: r.x, y: r.y, w: r.w, h: r.h }); }
  activate(pid: number) { return this.request("activate", { pid }); }
  watch(pid: number) { return this.request("watch", { pid }); }
  unwatch(pid: number) { return this.request("unwatch", { pid }).catch(() => {}); }

  stop() {
    this.child?.stdin.end();
    this.child = null;
  }
}
