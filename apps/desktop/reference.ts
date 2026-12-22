import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { binary, type ProjectStore } from "../../packages/project-core/store";
import { checkFramesArgs } from "./source-frames";

const execute = promisify(execFile);
const frameBytes = 96 * 54 * 3;
const maxWindow = 15_000_000;

export function referenceWindow(a: any, duration: number) {
  const { mode, start = 0, end = Math.min(duration, start + maxWindow), fps = 30 } = a;
  if (!["style", "scene"].includes(mode)) throw new Error("Choose style or scene.");
  if (![start, end, fps].every(Number.isSafeInteger) || fps < 1 || fps > 60 ||
      start < 0 || end > duration || end <= start || end - start > maxWindow)
    throw new Error("Choose up to 15 seconds inside the source in µs and an integer fps from 1 to 60.");
  const { crop } = checkFramesArgs({ times: [start], crop: a.crop }, duration);
  return { mode, start, end, fps, crop };
}

// Peaks nominate windows for inspection. Camera motion and music can also produce strong changes.
function peaks(samples: number[], rate: number, threshold: number) {
  const chosen: number[] = [];
  for (const i of samples.map((_, i) => i).filter(i => i > 0 && samples[i] >= threshold &&
      samples[i] > samples[i - 1] && samples[i] >= (samples[i + 1] ?? 0)).sort((a,b) => samples[b] - samples[a])) {
    if (chosen.every(j => Math.abs(i - j) >= rate * .25)) chosen.push(i);
    if (chosen.length === 10) break;
  }
  return chosen.sort((a,b) => a - b);
}

export function visualChanges(rgb: Buffer, start: number, fps: number) {
  if (rgb.length < frameBytes || rgb.length % frameBytes) throw new Error("No complete pictures. Try a wider range.");
  const changes = [0];
  for (let i = frameBytes; i < rgb.length; i += frameBytes) {
    let delta = 0;
    for (let j = i; j < i + frameBytes; j++) delta += Math.abs(rgb[j] - rgb[j - frameBytes]);
    changes.push(delta / frameBytes);
  }
  const time = (i: number) => start + Math.round(i * 1e6 / fps);
  const candidates = peaks(changes, fps, .8).map(i => ({
    at: time(i), meanAbsoluteChange255: Number(changes[i].toFixed(2)),
    inspect: [i - 1, i, i + 1].filter(j => j < changes.length).map(time),
  }));
  return { frames: changes.length, candidates };
}

// Mono 16 kHz signed PCM, 10 ms blocks.
export function levelRises(pcm: Buffer, start: number) {
  let previous = 0;
  const rises: number[] = [];
  for (let i = 0; i + 320 <= pcm.length; i += 320) {
    let sum = 0;
    for (let j = i; j < i + 320; j += 2) sum += (pcm.readInt16LE(j) / 32768) ** 2;
    const rms = Math.sqrt(sum / 160);
    rises.push(rms - previous);
    previous = rms;
  }
  return peaks(rises, 100, .015).map(i => ({ at: start + i * 10000, rmsIncrease: Number(rises[i].toFixed(4)) }));
}

export async function inspectReference(view: ProjectStore, a: any) {
  const asset = view.project?.assets.find(x => x.id === a?.assetId);
  if (asset?.kind !== "video") throw new Error("Choose a video assetId from editor_state in this project.");
  const window = referenceWindow(a, asset.duration);
  const { start, end, fps, crop } = window;
  const file = await view.assetPath(asset.id);
  const decode = async (args: string[]) => {
    const { stdout } = await execute(binary("ffmpeg"), ["-nostdin", "-v", "error", "-ss", String(start / 1e6),
      "-t", String((end - start) / 1e6), "-i", file, ...args, "pipe:1"],
      { encoding: "buffer", timeout: 45000, maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  };
  const region = crop ? `crop=iw*${crop.w}:ih*${crop.h}:iw*${crop.x}:ih*${crop.y},` : "";
  const rgb = await decode(["-map", "0:v:0", "-an", "-vf", `${region}fps=${fps},scale=96:54`,
    "-frames:v", String(Math.ceil((end - start) * fps / 1e6)), "-pix_fmt", "rgb24", "-f", "rawvideo"]);
  const visual = visualChanges(rgb, start, fps);
  const audio = asset.hasAudio ? levelRises(await decode(["-map", "0:a:0", "-vn", "-ar", "16000",
    "-ac", "1", "-f", "s16le"]), start) : null;
  return { assetId: asset.id, ...window, visual, audio,
    measurement: "Source µs on a resampled grid. Mean RGB change at 96×54 and 10 ms audio level rises (null without audio). Peaks are candidates, not verified events.",
    next: window.mode === "style"
      ? "Inspect representative frames with editor_source_frames. Describe repeatable layout, type, motion and sound. Omit source wording, values and event times."
      : "Check consecutive source frames around each candidate and both ends with editor_source_frames. Identify the trigger, delay, proof, editable slots and missing clean media." };
}
