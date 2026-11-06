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
  const doc = frameDocument(m);
  const file = path.join(dir, "frame.html");
  await fs.writeFile(
    file,
    `<!doctype html><html style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden;color-scheme:dark"><body style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden"><iframe id="motion" sandbox="allow-scripts" style="display:block;border:0;width:100%;height:100%;background:transparent"></iframe><script>const f=document.querySelector('iframe');let sequence=0;const pending=new Map();window.ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Composition did not initialize')),5000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;if(e.data.kind==='nami:ready'){clearTimeout(timer);resolve()}if(e.data.kind==='nami:motion-error'){clearTimeout(timer);reject(new Error(e.data.message));pending.get(e.data.requestId)?.reject(new Error(e.data.message))}if(e.data.kind==='nami:frame'){const p=pending.get(e.data.requestId);if(p){clearTimeout(p.timer);pending.delete(e.data.requestId);p.resolve()}}});});f.srcdoc=${JSON.stringify(doc).replace(/</g, "\\u003c")};window.seek=async(time)=>{await window.ready;return new Promise((resolve,reject)=>{const requestId=++sequence;const timer=setTimeout(()=>reject(new Error('Composition seek timed out')),5000);pending.set(requestId,{resolve,reject,timer});f.contentWindow.postMessage({kind:'nami:seek',requestId,time,parameters:${JSON.stringify(m.parameters).replace(/</g, "\\u003c")}},'*');});};</script></body></html>`,
  );
  try {
    await win.loadURL(pathToFileURL(file).href);
    await win.webContents.executeJavaScript("window.ready");
    const frames = Math.ceil(seconds(c.duration) * p.canvas.fps);
    for (let i = 0; i < frames; i++) {
      await win.webContents.executeJavaScript(
        `window.seek(${seconds(c.in) + (i / p.canvas.fps) * (c.speed ?? 1)})`,
      );
      await fs.writeFile(
        path.join(dir, String(i).padStart(6, "0") + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
      if (i % 30 === 0)
        onProgress(`Rendering ${m.name}: ${Math.round((i / frames) * 100)}%`);
    }
  } finally {
    win.destroy();
  }
  const result = path.join(dir, "motion.mov");
  await run(binary("ffmpeg"), [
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
  ]);
  return result;
}
export async function exportProject(
  p: Project,
  root: string,
  onProgress: (text: string) => void,
): Promise<string> {
  const total = seconds(duration(p));
  if (total <= 0) throw new Error("Add media or motion before exporting");
  const cache = path.join(root, ".cache", uid());
  await fs.mkdir(cache, { recursive: true });
  const outputDir = path.join(root, "exports");
  await fs.mkdir(outputDir, { recursive: true });
  const output = path.join(
    outputDir,
    `export-r${p.revision}-${Date.now()}.mp4`,
  );
  const { width: w, height: h, fps, background } = p.canvas;
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${total}`,
  ];
  const filters: string[] = [],
    audio: string[] = [];
  let layer = "0:v",
    input = 1;
  const clips = [...p.clips].sort(
    (a, b) =>
      p.tracks.findIndex((t) => t.id === a.trackId) -
      p.tracks.findIndex((t) => t.id === b.trackId),
  );
  try {
    for (const c of clips) {
      const a = p.assets.find((a) => a.id === c.assetId);
      let file: string,
        hasAudio = false;
      if (c.motionId) {
        file = await renderMotion(p, c, cache, onProgress);
        args.push("-i", file);
      } else {
        if (!a) throw new Error("Missing asset");
        file = await confined(root, path.resolve(root, a.path));
        hasAudio = a.hasAudio;
        if (a.kind === "image")
          args.push(
            "-loop",
            "1",
            "-t",
            String(seconds(c.duration)),
            "-i",
            file,
          );
        else
          args.push(
            "-ss",
            String(seconds(c.in)),
            "-t",
            String(seconds(c.duration) * (c.speed ?? 1)),
            "-i",
            file,
          );
      }
      const v = input++;
      const rate = c.motionId || a?.kind === "image" ? 1 : (c.speed ?? 1);
      const crop = c.crop
        ? `crop=iw*${c.crop.width}:ih*${c.crop.height}:iw*${c.crop.x}:ih*${c.crop.y},`
        : "";
      if (c.motionId || a?.kind !== "audio") {
        const rw = Math.max(2, Math.round(c.rect.width * w)),
          rh = Math.max(2, Math.round(c.rect.height * h));
        const fit =
          c.fit === "cover"
            ? `scale=${rw}:${rh}:force_original_aspect_ratio=increase,crop=${rw}:${rh}`
            : `scale=${rw}:${rh}:force_original_aspect_ratio=decrease,pad=${rw}:${rh}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
        filters.push(
          `[${v}:v]format=rgba,${crop}${fit},setsar=1,setpts=(PTS-STARTPTS)/${rate}+${seconds(c.start)}/TB[v${v}]`,
        );
        filters.push(
          `[${layer}][v${v}]overlay=x=${Math.round(c.rect.x * w)}:y=${Math.round(c.rect.y * h)}:eof_action=pass:repeatlast=0:enable='gte(t,${seconds(c.start)})*lt(t,${seconds(c.start + c.duration)})'[layer${v}]`,
        );
        layer = `layer${v}`;
      }
      if (hasAudio && !c.muted && c.volume > 0) {
        filters.push(
          `[${v}:a]atrim=duration=${seconds(c.duration) * rate},asetpts=PTS-STARTPTS,${rate < 0.5 ? `atempo=0.5,atempo=${rate * 2}` : rate > 2 ? `atempo=2,atempo=${rate / 2}` : `atempo=${rate}`},volume=${c.volume},adelay=${Math.round(c.start / 1000)}:all=1[a${v}]`,
        );
        audio.push(`[a${v}]`);
      }
    }
    if (p.captionsEnabled !== false && p.captions?.length) {
      onProgress("Rendering captions…");
      args.push("-i", await renderCaptions(p, cache));
      filters.push(
        `[${layer}][${input++}:v]overlay=eof_action=pass:repeatlast=0[captioned]`,
      );
      layer = "captioned";
    }
    filters.push(
      `[${layer}]pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p[outv]`,
    );
    if (audio.length)
      filters.push(
        `${audio.join("")}amix=inputs=${audio.length}:normalize=0:duration=longest,apad,atrim=duration=${total}[outa]`,
      );
    args.push("-filter_complex", filters.join(";"), "-map", "[outv]");
    if (audio.length)
      args.push("-map", "[outa]", "-c:a", "aac", "-b:a", "192k");
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "18",
      "-r",
      String(fps),
      "-t",
      String(total),
      "-movflags",
      "+faststart",
      output,
    );
    onProgress("Encoding the timeline…");
    await run(binary("ffmpeg"), args);
    onProgress("Export complete");
    return output;
  } catch (e) {
    await fs.rm(output, { force: true });
    throw e;
  } finally {
    await fs.rm(cache, { recursive: true, force: true });
  }
}
