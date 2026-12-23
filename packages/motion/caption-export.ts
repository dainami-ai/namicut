import { rasterSVG } from "./export-visuals";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Project, duration, seconds } from "../project-core/index";
import { activeCaption, captionTop, captionSVG, captionSegments } from "../project-core/captions";
import { run, binary } from "../project-core/store";
import { exportFrameCount, frameTime, type FrameRange } from "../project-core/frames";

/** Composed stills only need the caption showing at the requested timeline time. */
export async function renderCaptionFrame(p: Project, time: number, cache: string) {
  const text = activeCaption(p, time)?.text;
  const { width, height } = p.canvas;
  return text ? rasterSVG(captionSVG(text, width, height), width, height, cache) : null;
}

export function renderCaptions(p: Project, cache: string, signal?: AbortSignal): Promise<string>;
export function renderCaptions(p: Project, cache: string, signal: AbortSignal | undefined, range: FrameRange): Promise<string | null>;
export async function renderCaptions(p: Project, cache: string, signal?: AbortSignal, range?: FrameRange) {
  return (await prepareCaptions(p, cache, signal, range))?.file ?? null;
}

/** Crop only after resolving overlapping and transcript-linked cues. */
export async function prepareCaptions(p: Project, cache: string, signal?: AbortSignal, range?: FrameRange, crop = false) {
  const { width, height, fps } = p.canvas;
  const end = duration(p), segments = captionSegments(p);
  const count = range ? exportFrameCount(range, fps) : 0;
  const samples: { offset: number; text: string }[] = [];
  if (range) {
    // Sample the original timeline on the preview's frame grid. Encode from PTS 0.
    for (let index = 0; index < count; index++) {
      const text = activeCaption(p, frameTime(range, fps, index), segments)?.text || "";
      if (samples.at(-1)?.text !== text) samples.push({ offset: Math.floor(index * 1e6 / fps), text });
    }
    if (!samples.some(({ text }) => text)) return null;
  } else {
    const times = [...new Set([0, ...segments
      .flatMap((c) => [c.start, c.start + c.duration])
      .filter((t) => t > 0 && t < end)])].sort((a, b) => a - b);
    for (const time of times) samples.push({ offset: time, text: activeCaption(p, time, segments)?.text || "" });
  }
  const stop = range ? Math.floor(count * 1e6 / fps) : end;
  const top = crop ? samples.reduce((y, { text }) =>
    text ? Math.min(y, captionTop(text, width, height)) : y, height) : 0;
  const images = new Map<string, string>();
  const entries: string[] = [];
  for (const [index, { offset, text }] of samples.entries()) {
    signal?.throwIfAborted();
    let file = images.get(text);
    if (!file) {
      file = path.basename(await rasterSVG(captionSVG(text, width, height, top), width, height - top, cache));
      images.set(text, file);
    }
    // Use a microsecond time base so PNG's default 25 Hz cannot shift a caption boundary.
    entries.push(`file '${file}'\noption framerate 1000000\nduration ${seconds((samples[index + 1]?.offset ?? stop) - offset)}`);
  }
  entries.push(entries.at(-1)!.split("\n")[0] + "\noption framerate 1000000");
  const list = path.join(cache, "captions.ffconcat");
  await fs.writeFile(list, "ffconcat version 1.0\n" + entries.join("\n"));
  const out = path.join(cache, "captions.mov");
  await run(binary("ffmpeg"), [
    "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list,
    "-vf", `scale=${width}:${height - top},fps=${fps}:round=up`,
    ...(range ? ["-frames:v", String(count)] : ["-t", String(seconds(end))]),
    "-c:v", "qtrle", "-pix_fmt", "argb", out,
  ], { signal });
  return { file: out, top };
}
