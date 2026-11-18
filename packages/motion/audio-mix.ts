import type { Clip, Project } from "../project-core/index";
import { seconds, duration } from "../project-core/index";
import { binary, confined, run } from "../project-core/store";
import path from "node:path";
export function audioClipFilter(c: Clip, input: number, rate = c.speed ?? 1) {
  // FFmpeg's WSOLA tempo filter can move transients even at rate 1.
  // Preserve normal-speed sample timing by bypassing it entirely.
  const tempo = rate === 1 ? "" : `${rate < 0.5 ? `atempo=.5,atempo=${rate * 2}` : rate > 2 ? `atempo=2,atempo=${rate / 2}` : `atempo=${rate}`},`;
  // Delay in output samples: rounding split boundaries to milliseconds creates gaps/overlaps.
  return `[${input}:a]atrim=duration=${seconds(c.duration) * rate},asetpts=PTS-STARTPTS,${tempo}asetpts=N/SR/TB,volume=${c.volume},aresample=48000,adelay=${Math.round(c.start * 48000 / 1_000_000)}S:all=1,asetpts=N/SR/TB[a${input}]`;
}
export function audioMixFilter(labels: string[], total: number) {
  return `${labels.join("")}amix=inputs=${labels.length}:normalize=0:duration=longest,apad,atrim=duration=${total}[outa]`;
}
export async function exportAudio(
  p: Project,
  root: string,
  output: string,
  format: "wav" | "m4a",
  channels: number,
  signal?: AbortSignal,
  onProgress?: (seconds: number) => void,
) {
  const args = ["-hide_banner", "-loglevel", "error", "-y"],
    filters: string[] = [],
    labels: string[] = [];
  for (const c of p.clips) {
    const asset = p.assets.find((a) => a.id === c.assetId);
    if (
      !asset?.hasAudio ||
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
      await confined(root, path.resolve(root, asset.path)),
    );
    filters.push(audioClipFilter(c, input));
    labels.push(`[a${input}]`);
  }
  if (!labels.length)
    throw new Error(
      "This edit has no audible clips. Enable an audio track before exporting audio.",
    );
  filters.push(audioMixFilter(labels, seconds(duration(p))));
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[outa]",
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
    String(seconds(duration(p))),
    "-f",
    format === "wav" ? "wav" : "ipod",
    "-progress",
    "pipe:1",
    "-nostats",
    output,
  );
  await run(binary("ffmpeg"), args, { signal, onProgress });
}
