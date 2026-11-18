import { backgroundAsset } from "../project-core/backgrounds";
import { audioClipFilter, audioMixFilter } from "./audio-mix";
import { captureStill } from "./capture-still";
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
import { BrowserWindow } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Project, Clip, duration, seconds, uid } from "../project-core/index";
import { binary, confined, run } from "../project-core/store";
import { frameDocument } from "./index";
export async function renderMotion(
  p: Project,
  c: Clip,
  cache: string,
  onProgress: (text: string) => void,
  signal?: AbortSignal,
  runtime?: string,
) {
  const m = p.motions.find((m) => m.id === c.motionId)!;
  const dir = path.join(cache, uid());
  await fs.mkdir(dir, { recursive: true });
  const win = new BrowserWindow({
    show: false,
    width: p.canvas.width,
    height: p.canvas.height,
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
  const doc = frameDocument(m, runtime);
  const file = path.join(dir, "frame.html");
  await fs.writeFile(
    file,
    `<!doctype html><html style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden;color-scheme:dark"><body style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden"><iframe id="motion" sandbox="allow-scripts" style="display:block;border:0;width:100%;height:100%;background:transparent"></iframe><script>const f=document.querySelector('iframe');let sequence=0;const pending=new Map();window.ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Composition did not initialize')),5000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;if(e.data.kind==='nami:ready'){const {width,height}=e.data;if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=16384&&height<=16384){const scale=Math.min(innerWidth/width,innerHeight/height);Object.assign(f.style,{position:'absolute',width:width+'px',height:height+'px',left:(innerWidth-width*scale)/2+'px',top:(innerHeight-height*scale)/2+'px',transformOrigin:'top left',transform:'scale('+scale+')'});}clearTimeout(timer);resolve()}if(e.data.kind==='nami:motion-error'){clearTimeout(timer);reject(new Error(e.data.message));pending.get(e.data.requestId)?.reject(new Error(e.data.message))}if(e.data.kind==='nami:frame'){const p=pending.get(e.data.requestId);if(p){clearTimeout(p.timer);pending.delete(e.data.requestId);p.resolve()}}});});f.srcdoc=${JSON.stringify(doc).replace(/</g, "\\u003c")};window.seek=async(time)=>{await window.ready;return new Promise((resolve,reject)=>{const requestId=++sequence;const timer=setTimeout(()=>reject(new Error('Composition seek timed out')),5000);pending.set(requestId,{resolve,reject,timer});f.contentWindow.postMessage({kind:'nami:seek',requestId,time,parameters:${JSON.stringify(m.parameters).replace(/</g, "\\u003c")}},'*');});};</script></body></html>`,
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
        (await captureStill(win, { width: p.canvas.width, height: p.canvas.height })).toPNG(),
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
  return result;
}
export async function exportProject(
  p: Project,
  root: string,
  onProgress: (text: string) => void,
  options: {
    output?: string;
    width?: number;
    height?: number;
    fps?: number;
    crf?: number;
    encoderPreset?: string;
    captions?: boolean;
    signal?: AbortSignal;
    onPercent?: (seconds: number) => void;
    motionRuntime?: string;
  } = {},
): Promise<string> {
  p = structuredClone(p);
  if (options.fps) p.canvas.fps = options.fps;
  if (options.captions !== undefined) p.captionsEnabled = options.captions;
  const total = seconds(duration(p));
  if (total <= 0) throw new Error("Add media or motion before exporting");
  const cache = path.join(root, ".cache", uid()),
    outputDir = path.join(root, "exports");
  await fs.mkdir(cache, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  const output =
      options.output ||
      path.join(outputDir, `export-r${p.revision}-${Date.now()}.mp4`),
    { width: w, height: h, fps, background } = p.canvas;
  const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      `color=c=${background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${total}`,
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
      `[${layer}][${visual}]overlay=x='${x}':y='${y}':eof_action=pass:repeatlast=0:enable='gte(t,${seconds(start)})*lt(t,${seconds(end)})'[${next}]`,
    );
    layer = next;
  };
  try {
    if (options.signal?.aborted) throw new Error("Export canceled");
    const boundaries = layoutBoundaries(p, 0, duration(p));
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
        `[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,setpts=PTS-STARTPTS+${seconds(start)}/TB[bg${v}]`,
      );
      overlay(`bg${v}`, start, end);
    }
    const clips = [...p.clips].sort(
      (a, b) =>
        p.tracks.findIndex((t) => t.id === a.trackId) -
        p.tracks.findIndex((t) => t.id === b.trackId),
    );
    for (const original of clips) {
      if (options.signal?.aborted) throw new Error("Export canceled");
      const asset = p.assets.find((a) => a.id === original.assetId),
        track = p.tracks.find((t) => t.id === original.trackId);
      const cuts = layoutBoundaries(
        p,
        original.start,
        original.start + original.duration,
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
          hasAudio && !original.muted && !track?.muted && original.volume > 0;
      const visible =
        !track?.hidden && asset?.kind !== "audio" && pieces.length > 0;
      if (!audible && !visible) continue;
      const v = input++;
      let file: string;
      if (original.motionId) {
        file = await renderMotion(
          p,
          original,
          cache,
          onProgress,
          options.signal,
          options.motionRuntime,
        );
        args.push("-i", file);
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
            "-ss",
            String(seconds(original.in)),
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
          const crop = c.crop
            ? `crop=iw*${c.crop.width}:ih*${c.crop.height}:iw*${c.crop.x}:ih*${c.crop.y},`
            : "";
          const fit =
            c.fit === "cover"
              ? `scale=${g.width}:${g.height}:force_original_aspect_ratio=increase,crop=${g.width}:${g.height}`
              : `scale=${g.width}:${g.height}:force_original_aspect_ratio=decrease,pad=${g.width}:${g.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
          const inputLabel = pieces.length > 1 ? `source${v}_${i}` : `${v}:v`;
          const noTransition = { ...c, transition: undefined };
          filters.push(
            `[${inputLabel}]trim=start=${elapsed * rate}:duration=${seconds(end - start) * rate},setpts=(PTS-STARTPTS)/${rate},format=rgba,${crop}${fit},pad=${rw}:${rh}:${g.x}:${g.y}:color=black@0,setsar=1${alphaFilter(noTransition, rw, rh)},pad=${rw + 2 * m}:${rh + 2 * m}:${m}:${m}:color=black@0[fit${tag}]`,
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
            `[${visual}]format=rgba${alphaFilter(c, rw + 2 * m, rh + 2 * m, elapsed, false)}${transitionFilter(c, elapsed)},setpts=PTS+${seconds(start)}/TB[visual${tag}]`,
          );
          const position = overlayPosition(c, w, h, rw, rh);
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
      args.push("-i", await renderCaptions(p, cache, options.signal));
      filters.push(
        `[${layer}][${input++}:v]overlay=eof_action=pass:repeatlast=0[captioned]`,
      );
      layer = "captioned";
    }
    filters.push(
      `[${layer}]${options.width && options.height ? `scale=${options.width}:${options.height}:flags=lanczos,` : ""}pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p[outv]`,
    );
    if (audio.length) filters.push(audioMixFilter(audio, total));
    args.push("-filter_complex", filters.join(";"), "-map", "[outv]");
    if (audio.length)
      args.push("-map", "[outa]", "-c:a", "aac", "-b:a", "192k");
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      options.encoderPreset || "fast",
      "-crf",
      String(options.crf ?? 18),
      "-r",
      String(fps),
      "-t",
      String(total),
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
    await run(binary("ffmpeg"), args, {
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
