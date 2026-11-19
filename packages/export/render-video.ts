import { availableParallelism } from "node:os";
import { spawn } from "node:child_process";
import { promises as fs, createWriteStream, createReadStream } from "node:fs";
import { finished } from "node:stream/promises";
import path from "node:path";
import { exportProject } from "../motion/export";
import { renderHyperframesMotion } from "../motion/hyperframes-export";
import { renderCaptions } from "../motion/caption-export";
import { exportAudio } from "../motion/audio-mix";
import { withCompositionAudio } from "../project-core/composition-media";
import { binary } from "../project-core/store";
import { type ExportRequest, type ExportProgress } from "./types";
/** Bounded compositions stream raw frames into one delivery encoder; one continuous audio mix. */
export async function renderVideo(
  request: ExportRequest,
  root: string,
  output: string,
  runtime: string,
  signal: AbortSignal,
  report: (p: ExportProgress) => void,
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
    return Math.ceil(((r.end - r.start) / 1e6) * fps);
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
    let captions: string | undefined;
    if (
      settings.captions &&
      p.captionsEnabled !== false &&
      p.captions?.length
    ) {
      report({ stage: "assembling", message: "Preparing captions" });
      captions = await renderCaptions(p, temp, signal);
    }
    const total = Math.ceil(((range.end - range.start) / 1e6) * fps);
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
        "-t",
        String((range.end - range.start) / 1e6),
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
        pending = new Map<number, Promise<string>>();
      const compose = async (index: number) => {
        const frame = index * step,
          start = range.start + Math.round((frame / fps) * 1e6),
          end = Math.min(
            range.end,
            range.start + Math.round(((frame + step) / fps) * 1e6),
          ),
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
            videoFrames: Math.min(step, total - frame),
            preparedMotion: prepared,
            motionOffsets,
            preparedCaptions: captions,
            motionRuntime: runtime,
            signal: composeAbort.signal,
          });
          stream.end();
          await flushed;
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
