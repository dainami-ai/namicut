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

// Rebase every interval independently. Paused time is never part of a take.
// Pad the last frame (a static desktop might produce very few) or audio silence.
export function trackArgs(role: Track, durations: number[], fps: number) {
  if (!durations.length || durations.some(t => !Number.isSafeInteger(t) || t <= 0))
    throw Error("Invalid recording interval");
  const audio = audioTrack(role);
  const filters = durations.map((us, i) => {
    const length = (us / 1e6).toFixed(6);
    return audio
      ? `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000:async=1,apad,atrim=duration=${length}[p${i}]`
      : `[${i}:v]setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${length},fps=${fps},trim=duration=${length},scale=trunc(iw/2)*2:trunc(ih/2)*2[p${i}]`;
  });
  const pads = durations.map((_, i) => `[p${i}]`).join("");
  filters.push(pads + `concat=n=${durations.length}:v=${+!audio}:a=${+audio}[out]`);
  return ["-nostdin", "-v", "error", "-n", "-filter_complex", filters.join(";"), "-map", "[out]",
    ...(audio ? ["-c:a", "aac", "-b:a", "192k"] :
      ["-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p"]),
    "-movflags", "+faststart"];
}

export async function finishTrack(root: string, role: Track, durations: number[], fps: number) {
  const name = outputs[role];
  const inputs = durations.flatMap((_, i) => ["-protocol_whitelist", "file", "-f", "matroska",
    "-i", path.join(root, segmentName(role, i))]);
  const file = path.join(root, name);
  await run(binary("ffmpeg"), [...inputs, ...trackArgs(role, durations, fps), file]);
  const info = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-show_streams", "-of", "json", file]));
  const stream = info.streams.find((s: any) => s.codec_type === (audioTrack(role) ? "audio" : "video"));
  if (!stream || !(Number(stream.duration) > 0)) throw Error("Empty recording: " + name);
  return { name, frames: Number(stream.nb_frames) || 1, startOffset: 0,
    ...(audioTrack(role) ? { audioRate: 48000, audioSamples: Math.round(Number(stream.duration) * 48000) } : {}) };
}
