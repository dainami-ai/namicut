import { withCompositionAudio } from "../project-core/composition-media";
import { fadeDurations, type ResolvedAudioClip } from "../project-core/audio-envelope";
import type { Clip, Project } from "../project-core/index";
import { seconds, duration } from "../project-core/index";
import { binary, confined, confinedMedia, run } from "../project-core/store";
import { promises as fs } from "node:fs";
import path from "node:path";
export function audioClipFilter(c: ResolvedAudioClip, input: number, rate = c.speed ?? 1) {
  const {fadeIn,fadeOut}=fadeDurations(c);
  let fades=(fadeIn?`afade=t=in:st=0:d=${fadeIn},`:"")+(fadeOut?`afade=t=out:st=${Math.max(0,seconds(c.duration)-fadeOut)}:d=${fadeOut},`:"");
  for(const e of c.gainEnvelopes || []) {
    const gains=[e.fadeIn?`clip((t+${e.offset})/${e.fadeIn},0,1)`:"1",e.fadeOut?`clip((${e.duration}-t-${e.offset})/${e.fadeOut},0,1)`:"1"];
    fades+=`aeval=exprs='val(ch)*${gains.join("*")}':c=same,`;
  }
  // FFmpeg's WSOLA tempo filter can move transients even at rate 1.
  // Preserve normal-speed sample timing by bypassing it entirely.
  const stages:string[]=[];let remaining=rate;
  while(remaining>2){stages.push("atempo=2");remaining/=2;}
  while(remaining<.5){stages.push("atempo=.5");remaining*=2;}
  if(remaining!==1)stages.push(`atempo=${remaining}`);
  const tempo=stages.length?stages.join(",")+",":"";
  // Delay in output samples: rounding split boundaries to milliseconds creates gaps/overlaps.
  return `[${input}:a]atrim=duration=${seconds(c.duration) * rate},asetpts=PTS-STARTPTS,${tempo}asetpts=N/SR/TB,volume=${c.volume},${fades}aresample=48000,adelay=${Math.round(c.start * 48000 / 1_000_000)}S:all=1,asetpts=N/SR/TB[a${input}]`;
}
export function audioMixFilter(labels: string[], total: number) {
  return `${labels.join("")}amix=inputs=${labels.length}:normalize=0:duration=longest,apad=whole_len=${Math.round(total*48000)},atrim=end_sample=${Math.round(total*48000)}[outa]`;
}
/** Windows allows about 32,000 characters in one command, which some 100 clips with sound fill up. */
const COMMAND_LIMIT = process.platform === "win32" ? 24_000 : Infinity;
export async function exportAudio(
  p: Project,
  root: string,
  output: string,
  format: "wav" | "m4a",
  channels: number,
  signal?: AbortSignal,
  onProgress?: (seconds: number) => void,
  range?: {start:number;end:number},
  limit = COMMAND_LIMIT,
) {
  p=withCompositionAudio(p);
  const start = ["-hide_banner", "-loglevel", "error", "-y"];
  const sounds: { clip: ResolvedAudioClip; input: string[]; size: number }[] = [];
  for (const c of p.clips) {
    const asset = p.assets.find((a) => a.id === c.assetId);
    if (
      (range && (c.start>=range.end||c.start+c.duration<=range.start)) ||
      !asset?.hasAudio || c.sourceStream === "picture" ||
      c.muted ||
      c.volume <= 0 ||
      p.tracks.find((t) => t.id === c.trackId)?.muted
    )
      continue;
    const input = [
      "-ss",
      String(seconds(c.in)),
      "-t",
      String(seconds(c.duration) * (c.speed ?? 1)),
      "-i",
      await confinedMedia(root, asset.path),
    ];
    sounds.push({ clip: c, input, size: [...input, audioClipFilter(c, 1000), "[a1000]"].join("   ").length });
  }
  if (!sounds.length)
    throw new Error(
      "This edit has no audible clips. Enable an audio track before exporting audio.",
    );
  // Too many clips for one command: mix them in groups first. Each group is one lossless file, placed where it starts.
  const groups: (typeof sounds)[] = [];
  let room = 0;
  for (const s of sounds) {
    if (!groups.length || room + s.size > limit) { groups.push([]); room = 0; }
    groups.at(-1)!.push(s);
    room += s.size;
  }
  const args = [...start], filters: string[] = [], labels: string[] = [];
  const temporary: string[] = [];
  try {
  if (groups.length === 1) for (const { clip, input } of sounds) {
    args.push(...input);
    filters.push(audioClipFilter(clip, labels.length));
    labels.push(`[a${labels.length}]`);
  } else for (const [i, group] of groups.entries()) {
    const from = Math.min(...group.map(({ clip }) => clip.start));
    const end = Math.max(...group.map(({ clip }) => clip.start + clip.duration));
    const file = `${output}.group-${i}.w64`;
    temporary.push(file);
    const parts = group.map(({ clip }, n) => audioClipFilter({ ...clip, start: clip.start - from }, n));
    // A clip with changed speed can run a few samples past its end. One spare second keeps them.
    parts.push(audioMixFilter(group.map((_, n) => `[a${n}]`), seconds(end - from) + 1));
    await run(binary("ffmpeg"), [...start, ...group.flatMap(({ input }) => input), "-filter_complex", parts.join(";"),
      "-map", "[outa]", "-ar", "48000", "-ac", String(channels), "-c:a", "pcm_f32le", "-f", "w64", "-progress", "pipe:1", "-nostats", file],
      { signal, onProgress: (s) => onProgress?.((i + Math.min(1, s / seconds(end - from))) / groups.length * seconds(range ? range.end - range.start : duration(p)) * 0.8) });
    args.push("-i", file);
    filters.push(`[${i}:a]adelay=${Math.round(from * 48000 / 1_000_000)}S:all=1,asetpts=N/SR/TB[a${i}]`);
    labels.push(`[a${i}]`);
  }
  filters.push(audioMixFilter(labels, seconds(range?.end ?? duration(p))));
  if(range)filters.push(`[outa]atrim=start_sample=${Math.round(range.start*48000/1e6)}:end_sample=${Math.round(range.end*48000/1e6)},asetpts=PTS-STARTPTS[rangedAudio]`);
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    range ? "[rangedAudio]" : "[outa]",
    "-vn",
    "-ar",
    "48000",
    "-ac",
    String(channels),
    "-c:a",
    format === "wav" ? "pcm_s24le" : "aac",
  );
  if (format === "m4a") args.push("-b:a", "192k");
  args.push(
    "-t",
    String(seconds(range ? range.end-range.start : duration(p))),
    "-f",
    format === "wav" ? "wav" : "ipod",
    "-progress",
    "pipe:1",
    "-nostats",
    output,
  );
  await run(binary("ffmpeg"), args, { signal, onProgress });
  } finally {
    for (const file of temporary) await fs.rm(file, { force: true });
  }
}
