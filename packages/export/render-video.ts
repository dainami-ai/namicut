import { availableParallelism } from "node:os";
import { spawn } from "node:child_process";
import { promises as fs, createWriteStream, createReadStream } from "node:fs";
import { finished } from "node:stream/promises";
import path from "node:path";
import { exportProject, type SourceFrameIndex } from "../motion/export";
import { renderHyperframesMotion } from "../motion/hyperframes-export";
import { renderCaptions } from "../motion/caption-export";
import { exportAudio } from "../motion/audio-mix";
import { withCompositionAudio } from "../project-core/composition-media";
import { binary } from "../project-core/store";
import { type ExportRequest, type ExportProgress } from "./types";
import { exportFrameCount, frameTime, rawFrameBytes } from "../project-core/frames";
/** Bounded compositions stream raw frames into one delivery encoder; one continuous audio mix. */
export async function renderVideo(
  request: ExportRequest,
  root: string,
  output: string,
  runtime: string,
  signal: AbortSignal,
  report: (p: ExportProgress) => void,
  options: { preview?: boolean } = {},
) {
  const { settings, range } = request.job,
    p = structuredClone(request.project),
    fps = settings.fps;
  // Work at delivery resolution. HTML remains authored at its own size and scales in the iframe.
  p.canvas.width = settings.width;
  p.canvas.height = settings.height;
  p.canvas.fps = fps;
  const temp = path.join(request.directory, "assembly");
  await fs.mkdir(temp, { recursive: true });
  const visible = p.clips.filter(
    (c) =>
      c.motionId &&
      c.start < range.end &&
      c.start + c.duration > range.start &&
      !p.tracks.find((t) => t.id === c.trackId)?.hidden,
  );
  const prepared: Record<string, string> = {},
    motionOffsets: Record<string, number> = {};
  const captureRange = (c: (typeof visible)[number]) => ({
    start: Math.max(0, range.start - c.start),
    end: Math.min(c.duration, range.end - c.start),
  });
  const frameCount = (c: (typeof visible)[number]) => {
    const r = captureRange(c);
    return exportFrameCount(r, fps);
  };
  const totalFrames = visible.reduce((n, c) => n + frameCount(c), 0);
  let done = 0;
  try {
    for (const c of visible) {
      signal.throwIfAborted();
      motionOffsets[c.id] = captureRange(c).start;
      prepared[c.id] = await renderHyperframesMotion(p, c, root, {
        cacheRoot: request.cacheRoot,
        sourceCache: request.sourceCache,
        runtime,
        signal,
        captureRange: captureRange(c),
        chromePath: process.env.NAMI_EXPORT_CHROME,
        report: (progress) =>
          report({
            ...progress,
            completed: done + (progress.completed || 0),
            total: totalFrames,
          }),
      });
      done += frameCount(c);
    }
    let captions: string | null | undefined;
    if (
      settings.captions &&
      p.captionsEnabled !== false &&
      p.captions?.length
    ) {
      report({ stage: "assembling", message: "Preparing captions" });
      captions = options.preview ? await renderCaptions(p, temp, signal, range) : await renderCaptions(p, temp, signal);
    }
    // One frame rule for composition, encoding and verification.
    const total = exportFrameCount(range, fps);
    const workers = Math.min(
      2,
      Math.max(1, Math.floor((availableParallelism() - 2) / 2)),
    );
    const frameBytes = settings.encodedWidth * settings.encodedHeight * 1.5;
    const step = Math.max(
      1,
      Math.min(fps * 4, Math.floor((768 * 1024 ** 2) / workers / frameBytes)),
    );
    const audioProject = withCompositionAudio(p),
      hasAudio = audioProject.clips.some(
        (c) =>
          c.start < range.end &&
          c.start + c.duration > range.start &&
          !c.muted &&
          c.volume > 0 &&
          !p.tracks.find((t) => t.id === c.trackId)?.muted &&
          audioProject.assets.find((a) => a.id === c.assetId)?.hasAudio,
      );
    const audio = path.join(temp, "mix.wav");
    if (hasAudio)
      await exportAudio(
        p,
        root,
        audio,
        "wav",
        settings.channels,
        signal,
        (completed) =>
          report({
            stage: "assembling",
            message: "Mixing continuous audio",
            completed,
            total: (range.end - range.start) / 1e6,
            unit: "seconds",
          }),
        range,
      );
    report({
      stage: "assembling",
      message: "Composing and encoding video",
      completed: 0,
      total,
      unit: "frames",
    });
    const encode = spawn(
      binary("ffmpeg"),
      [
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p",
        "-s",
        `${settings.encodedWidth}x${settings.encodedHeight}`,
        "-r",
        String(fps),
        "-i",
        "pipe:0",
        ...(hasAudio ? ["-i", audio] : []),
        "-map",
        "0:v",
        ...(hasAudio ? ["-map", "1:a", "-c:a", "aac", "-b:a", "192k"] : []),
        "-c:v",
        "libx264",
        "-preset",
        settings.encoderPreset,
        "-crf",
        String(settings.crf),
        "-threads",
        "2",
        "-pix_fmt",
        "yuv420p",
        "-r",
        String(fps),
        "-frames:v",
        String(total),
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
        "-progress",
        "pipe:1",
        "-nostats",
        output,
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const composeAbort = new AbortController();
    let error = "",
      buffer = "",
      timer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      composeAbort.abort();
      encode.kill("SIGTERM");
      timer ??= setTimeout(() => encode.kill("SIGKILL"), 1500);
      timer.unref();
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    encode.stdin.on("error", () => composeAbort.abort());
    encode.stderr.on("data", (d) => (error = (error + String(d)).slice(-6000)));
    encode.stdout.on("data", (d) => {
      buffer += String(d);
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines)
        if (line.startsWith("frame=")) {
          const completed = Number(line.slice(6));
          if (Number.isFinite(completed))
            report({
              stage: "assembling",
              message: "Composing and encoding video",
              completed: Math.min(total, completed),
              total,
              unit: "frames",
            });
        }
    });
    const encoded = new Promise<void>((resolve, reject) => {
      encode.once("error", (e) => {
        composeAbort.abort();
        reject(e);
      });
      encode.once("close", (code) => {
        if (code !== 0) composeAbort.abort();
        code === 0
          ? resolve()
          : reject(new Error(error || "Delivery encoder failed"));
      });
    });
    void encoded.catch(() => {});
    try {
      // Bounded raw-frame blocks allow composition and encoding to overlap without
      // recompressing intermediate videos or keeping an unbounded frame queue in memory.
      const count = Math.ceil(total / step),
        pending = new Map<number, Promise<string>>(),
        sourceFrames: SourceFrameIndex = new Map();
      const compose = async (index: number) => {
        const frame = index * step,
          frames = Math.min(step, total - frame),
          start = frameTime(range, fps, frame),
          end = Math.min(range.end, frameTime(range, fps, frame + step)),
          file = path.join(temp, `frames-${index}.yuv`),
          stream = createWriteStream(file);
        const flushed = finished(stream);
        void flushed.catch(() => {});
        try {
          await exportProject(p, root, () => {}, {
            ...settings,
            output: path.join(temp, `unused-${index}`),
            range: { start, end },
            losslessVideoOnly: true,
            videoStream: stream,
            videoFrames: frames,
            frameGrid: { origin: range.start, blockFrame: frame },
            preparedMotion: prepared,
            motionOffsets,
            preparedCaptions: captions,
            captionOrigin: options.preview ? range.start : undefined,
            motionRuntime: runtime,
            signal: composeAbort.signal,
            sourceFrames,
          });
          stream.end();
          await flushed;
          // Every block must deliver exactly its frames; a short block is a composition bug,
          // so name it instead of letting the encoder silently shorten the delivery.
          const bytes = (await fs.stat(file)).size,
            expected = rawFrameBytes(settings.encodedWidth, settings.encodedHeight, frames);
          if (bytes !== expected)
            throw new Error(
              `Composition block ${index + 1} of ${count} (${(start / 1e6).toFixed(3)}-${(end / 1e6).toFixed(3)} s) produced ${(bytes / rawFrameBytes(settings.encodedWidth, settings.encodedHeight, 1)).toFixed(2)} of ${frames} frames`,
            );
          return file;
        } catch (e) {
          stream.destroy();
          await flushed.catch(() => {});
          throw e;
        }
      };
      const start = (index: number) => {
        if (index >= count) return;
        const work = compose(index);
        void work.catch(() => composeAbort.abort());
        pending.set(index, work);
      };
      for (let index = 0; index < workers; index++) start(index);
      try {
        for (let index = 0; index < count; index++) {
          composeAbort.signal.throwIfAborted();
          const file = await pending.get(index)!;
          pending.delete(index);
          for await (const chunk of createReadStream(file)) {
            composeAbort.signal.throwIfAborted();
            await new Promise<void>((resolve, reject) =>
              encode.stdin.write(chunk, (e) => (e ? reject(e) : resolve())),
            );
          }
          await fs.rm(file, { force: true });
          start(index + workers);
        }
      } catch (e) {
        abort();
        throw e;
      } finally {
        if (composeAbort.signal.aborted) abort();
        await Promise.allSettled(pending.values());
      }

      encode.stdin.end();
      await encoded;
      signal.throwIfAborted();
    } catch (e) {
      abort();
      await encoded.catch(() => {});
      throw new Error(error || String(e));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
