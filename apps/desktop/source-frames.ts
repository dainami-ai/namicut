import { spawn } from "node:child_process";
import sharp from "sharp";
import { frameTimes } from "../../packages/project-core/source-index";

export type Crop = { x: number; y: number; w: number; h: number };
export type FramesRequest = { times: number[]; crop?: Crop; sheet: boolean; maxEdge: number };

/** Checks `editor_source_frames` input against the file's length (microseconds). */
export function checkFramesArgs(a: any, duration: number): FramesRequest {
  const times = frameTimes({ times: a?.times, range: a?.range }, duration);
  let crop: Crop | undefined;
  if (a?.crop !== undefined) {
    const c = a.crop, ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
    if (!c || ![c.x, c.y, c.w, c.h].every(ok) || c.w < 0.01 || c.h < 0.01 || c.x + c.w > 1.0001 || c.y + c.h > 1.0001)
      throw new Error("crop is {x,y,w,h} as fractions of the picture (0–1), inside it");
    crop = { x: c.x, y: c.y, w: c.w, h: c.h };
  }
  const sheet = a?.sheet === true;
  const maxEdge = a?.maxEdge === undefined ? (sheet ? 1600 : 1280) : Number(a.maxEdge);
  if (!Number.isInteger(maxEdge) || maxEdge < 160 || maxEdge > 1920) throw new Error("maxEdge is 160–1920 pixels");
  return { times, crop, sheet, maxEdge };
}

// Adjacent frames often share a tenth of a second. Round before splitting at the minute boundary.
export const sourceTimeLabel = (t: number) => {
  const ms = Math.round(t / 1000);
  return `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, "0")}`;
};

/** One full-size frame of a file at a source time, as PNG (ffmpeg, accurate seek). */
function grab(ffmpeg: string, file: string, t: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ["-nostdin", "-v", "error", "-ss", (t / 1e6).toFixed(6), "-i", file, "-frames:v", "1", "-an", "-f", "image2pipe", "-c:v", "png", "-compression_level", "1", "-"],
      { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    child.on("error", reject);
    child.on("close", (code) => {
      const png = Buffer.concat(out);
      if (code === 0 && png.length) resolve(png);
      else reject(new Error("Could not read a frame at " + sourceTimeLabel(t) + (err ? `: ${err.trim().split("\n").at(-1)}` : "")));
    });
  });
}

/** Frames (or one contact sheet) from a source file: optional crop, longest edge at most `maxEdge`. */
export async function sourceFrames(ffmpeg: string, file: string, req: FramesRequest): Promise<Buffer[]> {
  const pictures: Buffer[] = [];
  for (const t of req.times) {
    let img = sharp(await grab(ffmpeg, file, t));
    if (req.crop) {
      const { width = 1, height = 1 } = await img.metadata();
      const left = Math.round(req.crop.x * width), top = Math.round(req.crop.y * height);
      img = sharp(await img.extract({
        left, top, width: Math.max(1, Math.min(width - left, Math.round(req.crop.w * width))), height: Math.max(1, Math.min(height - top, Math.round(req.crop.h * height))),
      }).png().toBuffer());
    }
    pictures.push(await img.resize({ width: req.maxEdge, height: req.maxEdge, fit: "inside", withoutEnlargement: true }).png().toBuffer());
  }
  if (!req.sheet) return pictures;
  // Contact sheet: a grid, each tile labelled with its source time.
  const n = pictures.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), gap = 6;
  const first = await sharp(pictures[0]).metadata();
  const aspect = (first.width || 16) / (first.height || 9);
  let tileW = Math.floor((req.maxEdge - gap * (cols + 1)) / cols), tileH = Math.round(tileW / aspect);
  if (rows * tileH + gap * (rows + 1) > req.maxEdge) { tileH = Math.floor((req.maxEdge - gap * (rows + 1)) / rows); tileW = Math.round(tileH * aspect); }
  const W = cols * tileW + gap * (cols + 1), H = rows * tileH + gap * (rows + 1);
  const tiles = await Promise.all(pictures.map(async (p, i) => {
    const tag = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${tileW}" height="${tileH}">
      <rect x="4" y="${tileH - 24}" rx="4" width="${sourceTimeLabel(req.times[i]).length * 8 + 12}" height="20" fill="rgba(0,0,0,0.7)"/>
      <text x="10" y="${tileH - 9}" font-family="Menlo, monospace" font-size="13" fill="#fff">${sourceTimeLabel(req.times[i])}</text></svg>`);
    const input = await sharp(p).resize(tileW, tileH, { fit: "contain", background: "#000" }).composite([{ input: tag }]).png().toBuffer();
    return { input, left: gap + (i % cols) * (tileW + gap), top: gap + Math.floor(i / cols) * (tileH + gap) };
  }));
  return [await sharp({ create: { width: W, height: H, channels: 3, background: "#202020" } }).composite(tiles).png().toBuffer()];
}
