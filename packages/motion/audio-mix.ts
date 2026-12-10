import { withCompositionAudio } from "../project-core/composition-media";
import { fadeDurations, type ResolvedAudioClip } from "../project-core/audio-envelope";
import type { Clip, Project } from "../project-core/index";
import { seconds, duration } from "../project-core/index";
import { binary, confined, confinedMedia, run } from "../project-core/store";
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
export async function exportAudio(
  p: Project,
  root: string,
  output: string,
  format: "wav" | "m4a",
  channels: number,
  signal?: AbortSignal,
  onProgress?: (seconds: number) => void,
  range?: {start:number;end:number},
) {
  p=withCompositionAudio(p);
  const args = ["-hide_banner", "-loglevel", "error", "-y"],
    filters: string[] = [],
    labels: string[] = [];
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
    const input = labels.length;
    args.push(
      "-ss",
      String(seconds(c.in)),
      "-t",
      String(seconds(c.duration) * (c.speed ?? 1)),
      "-i",
      await confinedMedia(root, asset.path),
    );
    filters.push(audioClipFilter(c, input));
    labels.push(`[a${input}]`);
  }
  if (!labels.length)
    throw new Error(
      "This edit has no audible clips. Enable an audio track before exporting audio.",
    );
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
}
