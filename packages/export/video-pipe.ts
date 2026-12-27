import { spawn } from "node:child_process";
import type { Writable } from "node:stream";
import { binary } from "../project-core/store";
/** Drain every frame into the destination before reporting composition complete. */
export async function pipeVideo(
  args: string[],
  destination: Writable,
  signal?: AbortSignal,
  accelerated?: { args: string[]; disable: () => void },
): Promise<void> {
  if (accelerated) {
    let sent = false;
    try {
      return await compose(accelerated.args, destination, signal, () => { sent = true; });
    } catch (error) {
      // Retry only decoder startup. Replaying a partial stream would duplicate
      // frames, and a write error or cancellation must always reach the caller.
      if (sent || signal?.aborted || destination.destroyed || !/videotoolbox|hwaccel|hardware device/i.test(String(error))) throw error;
      accelerated.disable();
    }
  }
  return compose(args, destination, signal);
}

async function compose(args: string[], destination: Writable, signal?: AbortSignal, onData?: () => void) {
  if (signal?.aborted) throw new Error("Export cancelled");
  const child = spawn(binary("ffmpeg"), args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let error = "",
    killTimer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    child.kill("SIGTERM");
    killTimer ??= setTimeout(() => child.kill("SIGKILL"), 1500);
    killTimer.unref();
  };
  const failed = (e: Error) => {
    error = String(e);
    stop();
  };
  signal?.addEventListener("abort", stop, { once: true });
  destination.on("error", failed);
  child.stderr.on("data", (d) => (error = (error + String(d)).slice(-6000)));
  const closed = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 && !error
        ? resolve()
        : reject(new Error(error || "Composition process failed")),
    );
  });
  void closed.catch(() => {});
  try {
    for await (const chunk of child.stdout) {
      if (signal?.aborted) throw new Error("Export cancelled");
      onData?.();
      await new Promise<void>((resolve, reject) =>
        destination.write(chunk, (e) => (e ? reject(e) : resolve())),
      );
    }
    await closed;
    if (signal?.aborted) throw new Error("Export cancelled");
  } catch (e) {
    stop();
    await closed.catch(() => {});
    throw e;
  } finally {
    clearTimeout(killTimer);
    signal?.removeEventListener("abort", stop);
    destination.removeListener("error", failed);
  }
}
