import {pipeVideo} from '../export/video-pipe';
import { renderHyperframesMotion } from "./hyperframes-export";
import { resolveMotion } from "../project-core/motion-bindings";
import { punchFilter } from "./punch-filter";
import { withCompositionAudio } from "../project-core/composition-media";
import { alphaInputOptions } from "./alpha-input";
import { packageAsset } from "./source-package";
import { mediaResponse } from "../project-core/media-response";
import { backgroundAsset } from "../project-core/backgrounds";
import { audioClipFilter, audioMixFilter } from "./audio-mix";
import {
  backdropFile,
  chromeFile,
  alphaFilter,
  transitionFilter,
  overlayPosition,
} from "./export-visuals";
import { frameGeometry } from "../project-core/visuals";
import {
  evaluatedClip,
  evaluatedCanvas,
  layoutBoundaries,
} from "../project-core/layouts";
import { renderCaptions } from "./caption-export";
import { promises as fs } from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import { pathToFileURL } from "node:url";
import { Project, Clip, duration, seconds, uid } from "../project-core/index";
import { binary, confined, run } from "../project-core/store";
import { frameDocument } from "./index";
import { exportFrameCount } from "../project-core/frames";
// Seek to the cached frame containing the requested time, not the next frame.
// Stay just below its timestamp so FFmpeg's microsecond rounding cannot discard it.
function cachedFrameSeek(offset: number, fps: number) {
  return Math.max(0, Math.floor(seconds(offset) * fps + 1e-9) / fps - 1e-6);
}
export async function renderMotion(
  p: Project,
  c: Clip,
  cache: string,
  onProgress: (text: string) => void,
  signal?: AbortSignal,
  runtime?: string,
) {
  const resolved=resolveMotion(p,c);
  if(resolved.issues.length)throw new Error(resolved.issues.join("; "));
  const m = resolved.motion!;
  const projectRoot=path.dirname(path.dirname(cache));
  const doc = frameDocument(m, runtime);
  const cacheKey=createHash("sha256").update(JSON.stringify(["namicut-motion-pixels-1",doc,m.package?.files,m.duration,c.in,c.duration,c.speed??1,p.canvas.width,p.canvas.height,p.canvas.fps])).digest("hex");
  const motionCache=path.join(projectRoot,".cache","motion"),cached=path.join(motionCache,cacheKey+".mov");
  await fs.mkdir(motionCache,{recursive:true});
  try {if((await fs.stat(cached)).size>0){await confined(projectRoot,cached);onProgress(`Using prepared animation: ${m.name}`);return cached;}}catch(error:any){if(error.code!=="ENOENT")throw error;}
  const dir = path.join(cache, uid());
  await fs.mkdir(dir, { recursive: true });
  const [{BrowserWindow,screen},{captureStillPNG}]=await Promise.all([import("electron"),import("./capture-still")]);
  const display=screen.getPrimaryDisplay(), scale=display.scaleFactor || 1;
  const win = new BrowserWindow({
    show: false,
    x:display.bounds.x,y:display.bounds.y,
    width: Math.ceil(p.canvas.width/scale),
    height: Math.ceil(p.canvas.height/scale),
    useContentSize: true,
    transparent: true,
    frame: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      partition: `motion-${uid()}`,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) =>
    cb(false),
  );
  win.webContents.session.protocol.handle("nami-motion",async request=>{
    try {const u=new URL(request.url); if(u.hostname!=="asset")return new Response(null,{status:404});
      const [id,...parts]=u.pathname.slice(1).split("/").map(decodeURIComponent);
      const root=path.dirname(path.dirname(cache));
      return mediaResponse(await packageAsset(root,m.package?[m.package]:[],id,parts.join("/")),request);
    }catch{return new Response(null,{status:404});}
  });
  const file = path.join(dir, "frame.html");
  await fs.writeFile(
    file,
    `<!doctype html><html style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden;color-scheme:dark"><meta charset="utf-8"><body style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden"><iframe id="motion" sandbox="allow-scripts" style="display:block;border:0;width:100%;height:100%;background:transparent"></iframe><script>const f=document.querySelector('iframe');let sequence=0;const pending=new Map();window.ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Composition did not initialize')),5000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;if(e.data.kind==='nami:ready'){const {width,height}=e.data;if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=16384&&height<=16384){const scale=Math.min(innerWidth/width,innerHeight/height);Object.assign(f.style,{position:'absolute',width:width+'px',height:height+'px',left:(innerWidth-width*scale)/2+'px',top:(innerHeight-height*scale)/2+'px',transformOrigin:'top left',transform:'scale('+scale+')'});}clearTimeout(timer);resolve()}if(e.data.kind==='nami:motion-error'){clearTimeout(timer);reject(new Error(e.data.message));pending.get(e.data.requestId)?.reject(new Error(e.data.message))}if(e.data.kind==='nami:frame'){const p=pending.get(e.data.requestId);if(p){clearTimeout(p.timer);pending.delete(e.data.requestId);p.resolve()}}});});f.srcdoc=${JSON.stringify(doc).replace(/</g, "\\u003c")};window.seek=async(time)=>{await window.ready;return new Promise((resolve,reject)=>{const requestId=++sequence;const timer=setTimeout(()=>reject(new Error('Composition seek timed out')),5000);pending.set(requestId,{resolve,reject,timer});f.contentWindow.postMessage({kind:'nami:seek',requestId,time,parameters:${JSON.stringify(m.parameters).replace(/</g, "\\u003c")}},'*');});};</script></body></html>`,
  );
  try {
    await win.loadURL(pathToFileURL(file).href);
    await win.webContents.executeJavaScript("window.ready");
    const frames = Math.ceil(seconds(c.duration) * p.canvas.fps);
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new Error("Export canceled");
      await win.webContents.executeJavaScript(
        `window.seek(${seconds(c.in) + (i / p.canvas.fps) * (c.speed ?? 1)})`,
      );
      await fs.writeFile(
        path.join(dir, String(i).padStart(6, "0") + ".png"),
        await captureStillPNG(win, { width: p.canvas.width, height: p.canvas.height },true),
      );
      if (i % 30 === 0)
        onProgress(`Rendering ${m.name}: ${Math.round((i / frames) * 100)}%`);
    }
  } finally {
    win.destroy();
  }
  const result = path.join(dir, "motion.mov");
  await run(
    binary("ffmpeg"),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-framerate",
      String(p.canvas.fps),
      "-i",
      path.join(dir, "%06d.png"),
      "-c:v",
      "qtrle",
      "-pix_fmt",
      "argb",
      result,
    ],
    { signal },
  );
  // Publish a complete disposable cache entry. Original source/parameters remain authoritative.
  const temporary=cached+"."+uid()+".tmp";
  try {await fs.copyFile(result,temporary);await fs.rename(temporary,cached);}
  finally {await fs.rm(temporary,{force:true});}
  return cached;
}
export async function exportProject(
  p: Project,
  root: string,
  onProgress: (text: string) => void,
  options: {
    output?: string;
    losslessVideoOnly?: boolean;
    videoStream?: import("node:stream").Writable;
    videoFrames?: number;
    preparedMotion?: Record<string,string>;
    motionOffsets?: Record<string,number>;
    preparedCaptions?: string;
    width?: number;
    height?: number;
    fps?: number;
    crf?: number;
    encoderPreset?: string;
    captions?: boolean;
    signal?: AbortSignal;
    onPercent?: (seconds: number) => void;
    motionRuntime?: string;
    range?: {start:number;end:number};
    cacheRoot?: string;
    sourceCache?: string;
    onDetail?: (progress: import("../export/types").ExportProgress)=>void;
  } = {},
): Promise<string> {
  p = withCompositionAudio(structuredClone(p));
  if (options.fps) p.canvas.fps = options.fps;
  if (options.captions !== undefined) p.captionsEnabled = options.captions;
  const total = seconds(options.range?.end ?? duration(p));
  const rangeStart=options.range?.start ?? 0,rangeEnd=options.range?.end ?? duration(p);
  if (total <= 0) throw new Error("Add media or motion before exporting");
  const cache = path.join(root, ".cache", uid()),
    outputDir = path.join(root, "exports");
  await fs.mkdir(cache, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  const output =
      options.output ||
      path.join(outputDir, `export-r${p.revision}-${Date.now()}.mp4`),
    { width: w, height: h, fps, background } = p.canvas;
  const offset=options.losslessVideoOnly?rangeStart:0;
  // Frames this run must deliver, by the shared frame rule; the base layer always covers them.
  const frames=options.videoFrames??exportFrameCount({start:rangeStart,end:rangeEnd},fps);
  const baseSeconds=Math.max(total-seconds(offset),(frames+0.5)/fps+(options.range&&!options.losslessVideoOnly?seconds(rangeStart):0));
  const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...(options.videoStream ? ["-filter_complex_threads", "4"] : []),
      "-f",
      "lavfi",
      "-i",
      `color=c=${background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${baseSeconds}`,
    ],
    filters: string[] = [],
    audio: string[] = [];
  let layer = "0:v",
    input = 1,
    serial = 0;
  const overlay = (
    visual: string,
    start: number,
    end: number,
    x = "0",
    y = "0",
  ) => {
    const next = `layer${serial++}`;
    filters.push(
      `[${layer}][${visual}]overlay=x='${x}':y='${y}':eof_action=pass:repeatlast=0:enable='gte(t,${seconds(start-offset)})*lt(t,${seconds(end-offset)})'[${next}]`,
    );
    layer = next;
  };
  try {
    if (options.signal?.aborted) throw new Error("Export canceled");
    const boundaries = layoutBoundaries(p, rangeStart, rangeEnd);
    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = boundaries[i],
        end = boundaries[i + 1],
        canvas = evaluatedCanvas(p, start),
        v = input++;
      let file: string | null = null;
      if (backgroundAsset(canvas)) {
        const asset = p.assets.find(
          (a) => a.id === backgroundAsset(canvas) && a.kind === "image",
        );
        if (!asset) throw new Error("Background image not found");
        file = await confined(root, path.resolve(root, asset.path));
      } else file = await backdropFile(canvas, cache);
      if (file)
        args.push(
          "-loop",
          "1",
          "-framerate",
          String(fps),
          "-t",
          String(seconds(end - start)),
          "-i",
          file,
        );
      else
        args.push(
          "-f",
          "lavfi",
          "-i",
          `color=c=${canvas.background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${seconds(end - start)}`,
        );
      filters.push(
        `[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,tpad=stop_mode=clone:stop=2,setpts=PTS-STARTPTS+${seconds(start-offset)}/TB[bg${v}]`,
      );
      overlay(`bg${v}`, start, end);
    }
    const clips = [...p.clips].sort(
      (a, b) =>
        p.tracks.findIndex((t) => t.id === a.trackId) -
        p.tracks.findIndex((t) => t.id === b.trackId),
    );
    for (const original of clips) {
      if(original.start>=rangeEnd||original.start+original.duration<=rangeStart)continue;
      if (options.signal?.aborted) throw new Error("Export canceled");
      const asset = p.assets.find((a) => a.id === original.assetId),
        track = p.tracks.find((t) => t.id === original.trackId);
      const cuts = layoutBoundaries(
        p,
        Math.max(rangeStart,original.start),
        Math.min(rangeEnd,original.start + original.duration),
      );
      const pieces = cuts
        .slice(0, -1)
        .map((start, i) => ({
          start,
          end: cuts[i + 1],
          clip: evaluatedClip(p, original, start),
        }))
        .filter((part) => part.clip.layoutVisible !== false);
      const hasAudio = !!asset?.hasAudio,
        audible =
          !options.losslessVideoOnly && hasAudio && !original.muted && !track?.muted && original.volume > 0;
      const visible =
        !track?.hidden && asset?.kind !== "audio" && pieces.length > 0;
      if (!audible && !visible) continue;
      const v = input++;
      const readOffset=options.losslessVideoOnly?Math.max(0,rangeStart-original.start):0;
      let file: string;
      if (original.motionId) {
        file = options.preparedMotion?.[original.id] || (options.cacheRoot ? await renderHyperframesMotion(p,original,root,{cacheRoot:options.cacheRoot,runtime:options.motionRuntime,sourceCache:options.sourceCache,signal:options.signal,report:options.onDetail,chromePath:process.env.NAMI_EXPORT_CHROME}) : await renderMotion(
          p,
          original,
          cache,
          onProgress,
          options.signal,
          options.motionRuntime,
        ));
        const motionOffset=Math.max(0,readOffset-(options.motionOffsets?.[original.id]||0));
        // Cached motion is sampled at a known FPS. Seeking between its frame timestamps
        // discards the containing frame and can leave the final output sample blank.
        // Seek just before that frame boundary to survive FFmpeg's microsecond rounding.
        const motionSeek=cachedFrameSeek(motionOffset,fps);
        args.push(...(options.videoStream?["-threads","2"]:[]),...(motionSeek?["-ss",String(motionSeek)]:[]),"-i", file);
      } else {
        if (!asset) throw new Error("Missing asset");
        file = await confined(root, path.resolve(root, asset.path));
        if (asset.kind === "image")
          args.push(
            "-loop",
            "1",
            "-framerate",
            String(fps),
            "-t",
            String(seconds(original.duration)),
            "-i",
            file,
          );
        else
          args.push(
            ...(asset.kind === "video" ? await alphaInputOptions(file) : []),
            ...(options.videoStream ? ["-threads", "2"] : []),
            "-ss",
            String(seconds(original.in+Math.round(readOffset*(original.speed??1)))),
            "-t",
            String(seconds(original.duration) * (original.speed ?? 1)),
            "-i",
            file,
          );
      }
      const rate =
        original.motionId || asset?.kind === "image"
          ? 1
          : (original.speed ?? 1);
      if (visible) {
        if (pieces.length > 1)
          filters.push(
            `[${v}:v]split=${pieces.length}${pieces.map((_, i) => `[source${v}_${i}]`).join("")}`,
          );
        for (let i = 0; i < pieces.length; i++) {
          const { start, end, clip: c } = pieces[i],
            tag = `${v}_${i}`,
            elapsed = seconds(start - original.start),
            rw = Math.max(2, Math.round(c.rect.width * w)),
            rh = Math.max(2, Math.round(c.rect.height * h)),
            geometry = frameGeometry(c, rw, rh),
            g = geometry.content,
            m = geometry.margin;
          // Crop and scale in the source pixel format, then convert only the fitted frame to
          // RGBA: converting a 4K source to RGBA before scaling cost most of the composition time.
          const crop = c.crop
            ? `crop=iw*${c.crop.width}:ih*${c.crop.height}:iw*${c.crop.x}:ih*${c.crop.y}:exact=1,`
            : "";
          const fit =
            c.fit === "cover"
              ? `scale=${g.width}:${g.height}:force_original_aspect_ratio=increase,format=rgba,crop=${g.width}:${g.height}`
              : `scale=${g.width}:${g.height}:force_original_aspect_ratio=decrease,format=rgba,pad=${g.width}:${g.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
          const inputLabel = pieces.length > 1 ? `source${v}_${i}` : `${v}:v`;
          const noTransition = { ...c, transition: undefined };
          filters.push(
            `[${inputLabel}]trim=start=${(elapsed-seconds(readOffset)) * rate}:duration=${seconds(end - start) * rate},setpts=(PTS-STARTPTS)/${rate},${crop}${fit}${punchFilter(original,g.width,g.height,elapsed)},pad=${rw}:${rh}:${g.x}:${g.y}:color=black@0,setsar=1${alphaFilter(noTransition, rw, rh)},pad=${rw + 2 * m}:${rh + 2 * m}:${m}:${m}:color=black@0[fit${tag}]`,
          );
          let visual = `fit${tag}`;
          const chrome = await chromeFile(c, rw, rh, cache);
          if (chrome) {
            const cv = input++;
            args.push(
              "-loop",
              "1",
              "-framerate",
              String(fps),
              "-t",
              String(seconds(end - start)),
              "-i",
              chrome,
            );
            filters.push(
              `[${visual}][${cv}:v]overlay=shortest=1:format=auto[chrome${tag}]`,
            );
            visual = `chrome${tag}`;
          }
          filters.push(
            `[${visual}]format=rgba${alphaFilter(c, rw + 2 * m, rh + 2 * m, elapsed, false)}${transitionFilter(c, elapsed)},tpad=stop_mode=clone:stop=2,setpts=PTS+${seconds(start-offset)}/TB[visual${tag}]`,
          );
          const position = overlayPosition({...c,start:c.start-offset}, w, h, rw, rh);
          overlay(
            `visual${tag}`,
            start,
            end,
            `(${position.x})-${m}`,
            `(${position.y})-${m}`,
          );
        }
      }
      if (audible) {
        filters.push(audioClipFilter(original, v, rate));
        audio.push(`[a${v}]`);
      }
    }
    if (p.captionsEnabled !== false && p.captions?.length) {
      onProgress("Rendering captions…");
      args.push(...(offset?["-ss",String(cachedFrameSeek(offset,fps))]:[]),"-i", options.preparedCaptions || await renderCaptions(p, cache, options.signal));
      filters.push(
        `[${layer}][${input++}:v]overlay=eof_action=pass:repeatlast=0[captioned]`,
      );
      layer = "captioned";
    }
    filters.push(
      `[${layer}]${options.range&&!options.losslessVideoOnly?`trim=start=${seconds(rangeStart)}:end=${seconds(rangeStart)+frames/fps},setpts=PTS-STARTPTS,`:""}${options.width && options.height ? `scale=${options.width}:${options.height}:flags=lanczos,` : ""}pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p[outv]`,
    );
    if (audio.length) {filters.push(audioMixFilter(audio, total));if(options.range)filters.push(`[outa]atrim=start=${seconds(rangeStart)}:end=${seconds(rangeEnd)},asetpts=PTS-STARTPTS[rangedAudio]`); }
    args.push("-filter_complex", filters.join(";"), "-map", "[outv]");
    if (audio.length)
      args.push("-map", options.range?"[rangedAudio]":"[outa]", "-c:a", "aac", "-b:a", "192k");
    if(options.videoStream)args.push("-an","-c:v","rawvideo","-threads","1","-pix_fmt","yuv420p","-r",String(fps),"-frames:v",String(frames),"-f","rawvideo","pipe:1");
    else if(options.losslessVideoOnly)args.push("-an","-c:v","ffv1","-level","3","-threads","2","-pix_fmt","yuv420p","-r",String(fps),"-frames:v",String(frames),"-f","matroska","-progress","pipe:1","-nostats",output);
    else args.push(
      "-c:v",
      "libx264",
      "-preset",
      options.encoderPreset || "fast",
      "-crf",
      String(options.crf ?? 18),
      "-r",
      String(fps),
      "-frames:v",
      String(frames),
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      "-progress",
      "pipe:1",
      "-nostats",
      output,
    );
    onProgress("Encoding the timeline…");
    if(options.videoStream)await pipeVideo(args,options.videoStream,options.signal);
    else await run(binary("ffmpeg"), args, {
      signal: options.signal,
      onProgress: options.onPercent,
    });
    onProgress("Export complete");
    return output;
  } catch (error) {
    await fs.rm(output, { force: true });
    throw error;
  } finally {
    await fs.rm(cache, { recursive: true, force: true });
  }
}
