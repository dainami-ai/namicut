import { promises as fs } from "node:fs";
import path from "node:path";
import { binary, run } from "../../packages/project-core/store";

export const outputs = {
  screen: "screen.mov", camera: "camera.mov",
  microphone: "microphone.m4a", system: "system-audio.m4a",
} as const;
export type Track = keyof typeof outputs;
export const audioTrack = (role: Track) => role === "microphone" || role === "system";
export function segmentName(role: Track, index: number) {
  if (!Object.hasOwn(outputs, role) || !Number.isSafeInteger(index) || index < 0)
    throw Error("Invalid recording segment");
  return role + "-" + index + ".webm";
}

/** VP8 always runs on the processor. Two at once are too much for a small one, or for a middling one with a 4K screen. H.264 is far lighter. */
export const needsH264 = (roles: Set<Track>, threads: number, screenPixels: number) =>
  roles.has("screen") && roles.has("camera") && (threads < 8 || threads < 16 && screenPixels > 2560 * 1600);

/** Notices a recorder window that stopped delivering. Counts one-second ticks, so a sleeping PC is never "stuck". */
export class RecordingWatch {
  private phase: "idle" | "recording" | "ending" = "idle";
  private silent = 0;
  private waited = 0;
  private videos = new Map<Track, { silent: number; limit: number }>();
  recording(roles: Iterable<Track>) {
    this.phase = "recording";
    // Sound can rightly be silent. A video always delivers, and its first data comes within a second.
    this.videos = new Map([...roles].filter(role => !audioTrack(role)).map(role => [role, { silent: 0, limit: 10 }]));
  }
  ending() { if (this.phase !== "ending") this.waited = 0; this.phase = "ending"; this.silent = 0; }
  idle() { this.phase = "idle"; }
  wrote(role: Track) {
    this.silent = 0;
    if (this.videos.has(role)) this.videos.set(role, { silent: 0, limit: 30 });
  }
  /** One second passed. True when a video never started, went silent, or Pause or Stop hangs: no data for 30 seconds, or 2 minutes in all. */
  tick() {
    if (this.phase === "idle") return false;
    if (this.phase === "ending") return ++this.silent >= 30 || ++this.waited >= 120;
    return [...this.videos.values()].some(video => ++video.silent >= video.limit);
  }
}

/** Segments joined by one FFmpeg run. Windows limits a command line to 32,767 characters. */
export const BATCH = 40;
/** Whole frames (or 48 kHz samples) per interval, cut from the running total so many pauses never add up to drift. */
export function intervalUnits(durations: number[], rate: number) {
  let time = 0, done = 0;
  return durations.map(us => {
    time += us;
    const units = Math.round(time * rate / 1e6) - done;
    done += units;
    return units;
  });
}

// Rebase every interval independently. Paused time is never part of a take.
// Pad the last frame (a static desktop might produce very few) or audio silence.
export function trackArgs(role: Track, durations: number[], fps: number, units = intervalUnits(durations, audioTrack(role) ? 48000 : fps), part = false) {
  if (!durations.length || durations.some(t => !Number.isSafeInteger(t) || t <= 0))
    throw Error("Invalid recording interval");
  const audio = audioTrack(role);
  const filters: string[] = [], pads: string[] = [];
  durations.forEach((us, i) => {
    // Shorter than half a frame: nothing to show. Its time moves to the next interval.
    if (units[i] < 1) return;
    const length = (us / 1e6 + 1).toFixed(6);
    filters.push(audio
      ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000:async=1,apad,atrim=end_sample=${units[i]}[p${i}]`
      : `[${i}:v]setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${length},fps=${fps},trim=end_frame=${units[i]},scale=trunc(iw/2)*2:trunc(ih/2)*2[p${i}]`);
    pads.push(`[p${i}]`);
  });
  if (!pads.length) throw Error("Invalid recording interval");
  filters.push(pads.join("") + `concat=n=${pads.length}:v=${+!audio}:a=${+audio}[out]`);
  return ["-nostdin", "-v", "error", "-n", "-filter_complex", filters.join(";"), "-map", "[out]",
    // Parts keep exact samples and frame order, so joining them neither shifts sound nor encodes the picture again.
    ...(audio ? part ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "192k"] :
      ["-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", ...(part ? ["-bf", "0"] : [])]),
    ...(part && audio ? [] : ["-movflags", "+faststart"])];
}

export async function finishTrack(root: string, role: Track, durations: number[], fps: number) {
  const name = outputs[role], audio = audioTrack(role);
  const units = intervalUnits(durations, audio ? 48000 : fps);
  const file = path.join(root, name);
  const join = (from: number, to: number, output: string, part: boolean) => run(binary("ffmpeg"), [
    ...durations.slice(from, to).flatMap((_, i) => ["-protocol_whitelist", "file", "-f", "matroska", "-i", path.join(root, segmentName(role, from + i))]),
    ...trackArgs(role, durations.slice(from, to), fps, units.slice(from, to), part), output]);
  if (durations.length <= BATCH) await join(0, durations.length, file, false);
  else {
    const work = await fs.mkdtemp(path.join(root, "join-"));
    try {
      const parts: string[] = [];
      for (let at = 0; at < durations.length; at += BATCH) {
        if (units.slice(at, at + BATCH).every(n => n < 1)) continue;
        const part = "part-" + parts.length + (audio ? ".wav" : ".mp4");
        await join(at, at + BATCH, path.join(work, part), true);
        parts.push(part);
      }
      const list = path.join(work, "parts.txt");
      await fs.writeFile(list, parts.map(p => `file ${p}\n`).join(""));
      await run(binary("ffmpeg"), ["-nostdin", "-v", "error", "-n", "-protocol_whitelist", "file", "-f", "concat", "-i", list,
        ...(audio ? ["-c:a", "aac", "-b:a", "192k"] : ["-c", "copy"]), "-movflags", "+faststart", file]);
    } finally { await fs.rm(work, { recursive: true, force: true, maxRetries: 5 }); }
  }
  const info = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-show_streams", "-of", "json", file]));
  const stream = info.streams.find((s: any) => s.codec_type === (audioTrack(role) ? "audio" : "video"));
  if (!stream || !(Number(stream.duration) > 0)) throw Error("Empty recording: " + name);
  return { name, frames: Number(stream.nb_frames) || 1, startOffset: 0,
    ...(audioTrack(role) ? { audioRate: 48000, audioSamples: Math.round(Number(stream.duration) * 48000) } : {}) };
}

/** Finish every track that can be. `open`: the last part was cut short and may lack a track; leave it out rather than lose the earlier ones, and say so in `cut`. */
export async function finishTake(root: string, roles: Track[], durations: number[], fps: number, open = false): Promise<{ files: Awaited<ReturnType<typeof finishTrack>>[]; lost: Track[]; cut: boolean }> {
  const files: Awaited<ReturnType<typeof finishTrack>>[] = [], lost: Track[] = [];
  let failure: unknown;
  for (const role of roles) {
    try { files.push(await finishTrack(root, role, durations, fps)); }
    catch (error) { failure = error; lost.push(role); await fs.rm(path.join(root, outputs[role]), { force: true }); }
  }
  if (lost.length && open && durations.length > 1) {
    for (const { name } of files) await fs.rm(path.join(root, name), { force: true });
    return { ...await finishTake(root, roles, durations.slice(0, -1), fps), cut: true };
  }
  if (roles.length && !files.length) throw failure;
  return { files, lost, cut: false };
}
