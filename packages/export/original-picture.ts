import { promises as fs } from "node:fs";
import path from "node:path";
import { exportAudio } from "../motion/audio-mix";
import type { Project, Rect } from "../project-core";
import { evaluatedClip } from "../project-core/layouts";
import { binary, confinedMedia, run } from "../project-core/store";
import type { ExportRange, ExportRequest } from "./types";

const full = (r: Rect) => !r.x && !r.y && r.width === 1 && r.height === 1;

export function originalPicture(p: Project, range: ExportRange, captions: boolean) {
  const pictures = p.clips.filter(c => c.sourceStream !== "audio" &&
    p.assets.find(a => a.id === c.assetId)?.kind !== "audio");
  const c = pictures[0];
  const a = p.assets.find(a => a.id === c?.assetId);
  if (pictures.length !== 1 || !a || a.kind !== "video" || c.trackId !== "video" ||
      p.tracks.find(t => t.id === c.trackId)?.hidden || c.in || c.start || (c.speed ?? 1) !== 1 ||
      range.start || range.end !== a.duration || c.duration !== a.duration)
    throw Error("Original picture requires one full untrimmed video. Use a normal render for cuts or overlays.");
  const visual = evaluatedClip(p, c, 0);
  if (!a.width || !a.height || a.width*p.canvas.height !== a.height*p.canvas.width ||
      (p.layoutStyle?.padding ?? (p.layoutStyle?.padded ? 1 : 0)) > 0 || !full(c.rect) || !full(visual.rect) || visual.layoutVisible === false ||
      (visual.layoutOpacity ?? 1) !== 1 || (visual.crop && !full(visual.crop)) ||
      visual.appearance?.cornerRadius || visual.appearance?.elevation || c.crop || c.appearance || c.punch || c.transition || c.effects?.length || c.masks?.length ||
      p.layouts?.length || p.zooms?.length || a.takeId || (captions && p.captions?.length))
    throw Error("Original picture would skip visual edits. Check padding, framing and captions or use a normal render.");
  return a;
}

export async function inspectPicture(file: string, asset: ReturnType<typeof originalPicture>, signal?: AbortSignal) {
  const info = JSON.parse(await run(binary("ffprobe"), ["-v","error","-select_streams","v",
    "-show_streams","-show_format","-of","json",file], {signal}));
  const v = info.streams[0];
  const [n,d] = String(v?.avg_frame_rate).split("/").map(Number);
  const fps = n/d;
  if (info.streams.length !== 1 || !info.format.format_name.split(",").includes("mov") ||
      !["hevc","h264"].includes(v.codec_name) || v.width !== asset.width || v.height !== asset.height ||
      v.disposition?.attached_pic || v.side_data_list?.length || v.tags?.rotate ||
      (v.sample_aspect_ratio && v.sample_aspect_ratio !== "1:1") ||
      !Number.isFinite(fps) || fps < 1 || fps > 60 || v.width>7680 || v.height>7680 || v.width<16 || v.height<16 || Number(v.start_time) !== 0 ||
      !(Math.abs(Number(v.duration)*1e6 - asset.duration) <= 1000) || !(Number(v.nb_frames) > 0))
    throw Error("Use a normal render. Original picture needs a zero-start, 1–60 fps square-pixel AVC or HEVC MOV/MP4 with matching duration and no display transform.");
  return {fps, codec:v.codec_name, tag:v.codec_tag_string, frames:v.nb_frames, duration:v.duration,
    pixels:v.pix_fmt, range:v.color_range, space:v.color_space, transfer:v.color_transfer, primaries:v.color_primaries};
}

export async function copyPicture(request: ExportRequest, root: string, output: string, signal: AbortSignal) {
  const {project,job:{range,settings}} = request;
  const asset = originalPicture(project,range,settings.captions);
  const file = await confinedMedia(root,asset.path);
  const before = await inspectPicture(file,asset,signal);
  if (settings.fps !== before.fps) throw Error("Source frame rate changed");
  const mix = path.join(request.directory,"mix.wav");
  const audible = project.clips.some(c => c.sourceStream !== "picture" && !c.muted && c.volume>0 &&
    !project.tracks.find(t=>t.id===c.trackId)?.muted && project.assets.find(a=>a.id===c.assetId)?.hasAudio);
  try {
    if (audible) await exportAudio(project,root,mix,"wav",settings.channels,signal,undefined,range);
    await run(binary("ffmpeg"),["-nostdin","-v","error","-i",file,
      ...(audible ? ["-i",mix,"-map","0:v:0","-map","1:a:0"] : ["-map","0:v:0"]),
      "-map_metadata","-1","-map_chapters","-1","-c","copy","-tag:v",before.tag,"-f","mov",output],{signal});
    const after = await inspectPicture(output,asset,signal);
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw Error("Picture metadata changed during export. Use a normal render.");
  } finally {
    await fs.rm(mix,{force:true});
  }
}
