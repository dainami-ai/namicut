import { promises as fs } from "node:fs";
import path from "node:path";
import { binary, run, atomic } from "./store";

/**
 * Home card pictures: one small JPEG per project in `<project>/.cache/home-thumbnail.jpg`, remade when its
 * source changes. Videos skip dark opening frames: the first sampled frame whose mean luma is above
 * DARK_LUMA is used; if every sampled frame is dark, the picked Post cover is used, else the brightest frame.
 */
export const THUMBNAIL_FILE = "home-thumbnail.jpg";
/** Mean luma (0–255, limited range: black is 16) a frame must pass to count as a picture. */
export const DARK_LUMA = 28;
/** How much of the start of a video is sampled, and how often. */
export const SAMPLE_SECONDS = 8;
export const SAMPLE_FPS = 4;
const BOX = 640;

export type ThumbnailSource = { file: string; kind: "video" | "image" };

/** Reads ffmpeg `metadata=print` output: one mean luma per sampled frame, with its time in seconds. */
export function lumaSamples(text: string) {
  const out: { time: number; luma: number }[] = [];
  let time: number | null = null;
  for (const line of text.split(/\r?\n/)) {
    const t = /pts_time:([\d.]+)/.exec(line);
    if (t) time = Number(t[1]);
    const y = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(line);
    if (y && time !== null) out.push({ time, luma: Number(y[1]) });
  }
  return out;
}

/** The first frame bright enough to show, or null when every sampled frame is dark. */
export function firstBrightTime(samples: { time: number; luma: number }[], threshold = DARK_LUMA) {
  return samples.find((s) => s.luma > threshold)?.time ?? null;
}

async function sample(file: string) {
  const text = await run(binary("ffmpeg"), [
    "-v", "error", "-nostdin", "-t", String(SAMPLE_SECONDS), "-i", file, "-an",
    "-vf", `fps=${SAMPLE_FPS},scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
    "-f", "null", "-",
  ]);
  return lumaSamples(text);
}

async function still(file: string, output: string, time?: number) {
  await run(binary("ffmpeg"), [
    "-v", "error", "-nostdin", "-y",
    ...(time ? ["-ss", time.toFixed(3)] : []), "-i", file,
    "-frames:v", "1", "-an",
    "-vf", `scale=w=${BOX}:h=${BOX}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
    "-q:v", "4", output,
  ]);
}

async function stamp(file: string) {
  const s = await fs.stat(file);
  return `${file}\n${s.size}\n${s.mtimeMs}`;
}

/** At most two pictures are made at once; asking again for a project already being made waits for it. */
const making = new Map<string, Promise<string>>();
let slots = 2;
const waiting: (() => void)[] = [];
async function limited<T>(work: () => Promise<T>) {
  if (slots > 0) slots--;
  else await new Promise<void>((r) => waiting.push(r));
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else slots++;
  }
}
export function homeThumbnail(directory: string, source: ThumbnailSource, cover?: string | null) {
  const running = making.get(directory);
  if (running) return running;
  const job = limited(() => makeThumbnail(directory, source, cover)).finally(() => making.delete(directory));
  making.set(directory, job);
  return job;
}

/**
 * Makes (or reuses) the project's Home picture. `cover` is the picked Post cover, used when the video opens
 * on dark frames all the way through the sampled start. Returns the JPEG path.
 */
async function makeThumbnail(directory: string, source: ThumbnailSource, cover?: string | null) {
  const cache = path.join(directory, ".cache");
  const jpg = path.join(cache, THUMBNAIL_FILE), meta = path.join(cache, "home-thumbnail.json");
  const key = (await stamp(source.file)) + "\n" + (cover ? await stamp(cover).catch(() => "") : "");
  try {
    const saved = JSON.parse(await fs.readFile(meta, "utf8"));
    if (saved.key === key && (await fs.stat(jpg)).isFile()) return jpg;
  } catch {}
  await fs.mkdir(cache, { recursive: true });
  const tmp = path.join(cache, `home-thumbnail-${process.pid}-${Date.now()}.jpg`);
  try {
    if (source.kind === "image") await still(source.file, tmp);
    else {
      const samples = await sample(source.file);
      const bright = firstBrightTime(samples);
      if (bright === null && cover) await still(cover, tmp);
      else {
        const best = bright ?? [...samples].sort((a, b) => b.luma - a.luma)[0]?.time ?? 0;
        await still(source.file, tmp, best);
      }
    }
    await fs.rename(tmp, jpg);
  } finally {
    await fs.rm(tmp, { force: true });
  }
  await atomic(meta, { key });
  return jpg;
}
