import { moveFile } from "../../packages/project-core/files";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";

// Report cleanup failures without masking the original processing error.
async function withCleanup<T>(work: () => Promise<T>, cleanup: () => Promise<void>) {
  let failed = false;
  try {
    return await work();
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await cleanup();
    } catch (error) {
      if (!failed) throw error;
      console.error("Cut-out cleanup failed", error);
    }
  }
}

export async function writeCutoutFile(file: string, write: (part: string) => Promise<void>) {
  const folder = path.dirname(file);
  await fs.mkdir(folder, { recursive: true });
  const part = path.join(folder, `.cutout-${randomUUID()}.part${path.extname(file)}`);
  const handle = await fs.open(part, "wx", 0o600);
  let published = false;
  await withCleanup(async () => {
    await handle.close();
    await write(part);
    if (!(await fs.stat(part)).size) throw new Error("Empty cut-out file");
    await moveFile(part, file);
    published = true;
  }, async () => {
    if (!published) await fs.rm(part, { force: true });
  });
}

export function writeCutoutVideo<T extends { release(): Promise<void> }>(
  file: string,
  createSession: () => Promise<T>,
  render: (part: string, session: T, inflight: Promise<Buffer>[]) => Promise<void>,
) {
  // Keep the previous cut-out until rendering and session cleanup both succeed.
  return writeCutoutFile(file, async part => {
    const session = await createSession();
    const inflight: Promise<Buffer>[] = [];
    await withCleanup(() => render(part, session, inflight), async () => {
      // A failed write can leave the next frame using the same native session.
      await Promise.allSettled(inflight);
      await session.release();
    });
  });
}

export async function runCutoutPipes(
  ffmpeg: string, decode: string[], encode: string[],
  processFrames: (input: Readable, write: (frame: Buffer) => Promise<void>) => Promise<void>,
) {
  const children: ChildProcess[] = [];
  const closed: Promise<void>[] = [];
  const abort = new AbortController();
  let errors = "";
  function stop(reason: unknown) {
    if (abort.signal.aborted) return;
    abort.abort(reason);
    for (const child of children) {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  }
  function watch(child: ChildProcess) {
    children.push(child);
    child.on("error", stop);
    child.stderr!.on("data", (d) => (errors = (errors + d).slice(-2000)));
    closed.push(new Promise<void>((resolve) => child.once("close", (code) => {
      if (code !== 0) stop(new Error("Couldn't make the cut-out: " + (errors.trim().split("\n").pop() || "FFmpeg stopped")));
      resolve();
    })));
  }
  try {
    const decoder = spawn(ffmpeg, decode, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    watch(decoder);
    decoder.stdout.on("error", stop);
    const encoder = spawn(ffmpeg, encode, { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
    watch(encoder);
    encoder.stdin.on("error", stop);
    encoder.stdin.on("close", () => {
      if (!encoder.stdin.writableFinished) stop(new Error("Cut-out encoder closed early"));
    });
    await processFrames(decoder.stdout, async (frame) => {
      abort.signal.throwIfAborted();
      if (!encoder.stdin.write(frame)) await once(encoder.stdin, "drain", { signal: abort.signal });
    });
    encoder.stdin.end();
  } catch (error) {
    stop(error);
  } finally {
    await Promise.all(closed);
  }
  abort.signal.throwIfAborted();
}
