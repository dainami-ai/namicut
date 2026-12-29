import { moveFile } from "../project-core/files";
import { allowMotionCaptureRequest, motionConnections } from "./isolation";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { spawn } from "node:child_process";
import { availableParallelism, totalmem } from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { frameDocument } from "./index";
import { packageAsset } from "./source-package";
import { mediaResponse } from "../project-core/media-response";
import { graphicFootage, resolveMotion } from "../project-core/motion-bindings";
import { binary, confinedMedia } from "../project-core/store";
import { exportFrameCount } from "../project-core/frames";
import { seconds, uid, type Project, type Clip } from "../project-core";
import type { ExportProgress } from "../export/types";
import { markUsed } from "./cache-limit";
function motionCacheKeys(
  p: Project,
  c: Clip,
  m: NonNullable<ReturnType<typeof resolveMotion>["motion"]>,
  doc: string,
  capture: { start: number; end: number },
) {
  const full = capture.start === 0 && capture.end === c.duration;
  const key = createHash("sha256")
    .update(
      JSON.stringify([
        "namicut-hf-capture-0.9.70-qtrle-3",
        doc,
        m.package?.files,
        m.duration,
        c.in,
        c.duration,
        c.speed ?? 1,
        p.canvas.width,
        p.canvas.height,
        p.canvas.fps,
        ...(full ? [] : [capture]),
      ]),
    )
    .digest("hex");
  const legacyKey = full
    ? createHash("sha256")
        .update(
          JSON.stringify([
            "namicut-motion-pixels-1",
            doc,
            m.package?.files,
            m.duration,
            c.in,
            c.duration,
            c.speed ?? 1,
            p.canvas.width,
            p.canvas.height,
            p.canvas.fps,
          ]),
        )
        .digest("hex")
    : undefined;
  return { key, legacyKey };
}

/** Returns an already-rendered motion `.mov` for `captureRange` (default: full clip), or null on cache miss. */
export async function findCachedMotion(
  p: Project,
  c: Clip,
  options: {
    cacheRoot: string;
    runtime?: string;
    sourceCache?: string;
    captureRange?: { start: number; end: number };
  },
): Promise<string | null> {
  const resolved = resolveMotion(p, c);
  if (resolved.issues.length || !resolved.motion) return null;
  const m = resolved.motion;
  const capture = options.captureRange || { start: 0, end: c.duration };
  const doc = frameDocument(m, options.runtime);
  const { key, legacyKey } = motionCacheKeys(p, c, m, doc, capture);
  if (options.sourceCache && legacyKey) {
    const legacy = path.join(options.sourceCache, legacyKey + ".mov");
    try {
      if ((await fs.stat(legacy)).size > 0) return legacy;
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  const cached = path.join(options.cacheRoot, key + ".mov");
  try {
    if ((await fs.stat(cached)).size > 0) {
      await markUsed(cached);
      return cached;
    }
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  return null;
}

/** Public HyperFrames capture API with NamiCut's opaque iframe and native timeline seek contract. */
export async function renderHyperframesMotion(
  p: Project,
  c: Clip,
  root: string,
  options: {
    cacheRoot: string;
    runtime?: string;
    sourceCache?: string;
    signal?: AbortSignal;
    report?: (p: ExportProgress) => void;
    chromePath?: string;
    captureRange?: { start: number; end: number };
  },
) {
  const engine = await import("@hyperframes/engine");
  const resolved = resolveMotion(p, c);
  if (resolved.issues.length || !resolved.motion)
    throw new Error(resolved.issues.join("; ") || "Motion missing");
  const capture = options.captureRange || { start: 0, end: c.duration };
  const m = resolved.motion,
    doc = frameDocument(m, options.runtime),
    frames = exportFrameCount(capture, p.canvas.fps),
    report = options.report || (() => {});
  const footage = graphicFootage(m);
  const { key, legacyKey } = motionCacheKeys(p, c, m, doc, capture);
  if (options.sourceCache && legacyKey) {
    const legacy = path.join(options.sourceCache, legacyKey + ".mov");
    try {
      if ((await fs.stat(legacy)).size > 0) {
        report({
          stage: "animations",
          message: "Using prepared animation",
          scene: m.name,
          completed: frames,
          total: frames,
          unit: "frames",
          cached: true,
        });
        return legacy;
      }
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  const cached = path.join(options.cacheRoot, key + ".mov");
  await fs.mkdir(options.cacheRoot, { recursive: true });
  try {
    if ((await fs.stat(cached)).size > 0) {
      await markUsed(cached);
      report({
        stage: "animations",
        message: "Using prepared animation",
        scene: m.name,
        completed: frames,
        total: frames,
        unit: "frames",
        cached: true,
      });
      return cached;
    }
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  const temp = cached + "." + uid() + ".mov",
    nonce = uid();
  let pageHTML = "";
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === `/${nonce}/index.html`) {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Connection-Allowlist":motionConnections(m.package?`${origin}/${nonce}/asset/${m.package.id}/`:undefined, footage.map(r => r.url.replace("nami-motion://asset/", `${origin}/${nonce}/asset/`))),
        });
        res.end(pageHTML);
        return;
      }
      if (!url.pathname.startsWith(`/${nonce}/asset/`)) {
        res.writeHead(404).end();
        return;
      }
      const [id, ...parts] = url.pathname
        .slice(`/${nonce}/asset/`.length)
        .split("/")
        .map(decodeURIComponent);
      const ref = id === "live-" + m.id && parts.length === 1 ? footage.find(v => v.id === parts[0]) : undefined;
      const file = ref ? await confinedMedia(root, p.assets.find(a => a.id === ref.assetId)!.path) : await packageAsset(
        root,
        m.package ? [m.package] : [],
        id,
        parts.join("/"),
      );
      const response = await mediaResponse(
        file,
        new Request(url, { headers: req.headers as HeadersInit }),
      );
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.statusCode = response.status;
      if (response.body) Readable.fromWeb(response.body as any).pipe(res);
      else res.end();
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`,
    url = `${origin}/${nonce}`;
  const source = doc
    .replaceAll("nami-motion://asset/", `${origin}/${nonce}/asset/`)
    .replaceAll("nami-motion:", origin);
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
  pageHTML = `<!doctype html><html style="margin:0;background:transparent;overflow:hidden;color-scheme:dark"><head><meta charset="utf-8"></head><body style="margin:0;background:transparent;overflow:hidden"><iframe id="motion" sandbox="allow-scripts" style="border:0;display:block;width:100vw;height:100vh"></iframe><script>
 const f=document.getElementById('motion');let seq=0;const pending=new Map();
 const ready=new Promise((resolve,reject)=>{setTimeout(()=>reject(Error('Animation initialization timed out')),10000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;const v=e.data;if(v.kind==='nami:ready'){const scale=Math.min(innerWidth/(v.width||innerWidth),innerHeight/(v.height||innerHeight));if(v.width&&v.height)Object.assign(f.style,{position:'absolute',width:v.width+'px',height:v.height+'px',left:(innerWidth-v.width*scale)/2+'px',top:(innerHeight-v.height*scale)/2+'px',transformOrigin:'top left',transform:'scale('+scale+')'});resolve();}if(v.kind==='nami:frame'){pending.get(v.requestId)?.resolve();pending.delete(v.requestId);}if(v.kind==='nami:motion-error'){reject(Error(v.message));pending.get(v.requestId)?.reject(Error(v.message));}});});
 f.srcdoc=${json(source)};
 window.__hf={duration:${seconds(capture.end - capture.start)},seek(t){window.__namiFrame=ready.then(()=>new Promise((resolve,reject)=>{const requestId=++seq;const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('Animation seek timed out'));},10000);pending.set(requestId,{resolve:()=>{clearTimeout(timer);resolve();},reject});f.contentWindow.postMessage({kind:'nami:seek',requestId,time:${seconds(c.in + Math.round(capture.start * (c.speed ?? 1)))}+t*${c.speed ?? 1},parameters:${json(m.parameters)}},'*');}));}};
 window.__hfWaitForSeekCompletion=()=>window.__namiFrame;window.__namiReady=ready;
 </script></body></html>`;
  const local = new AbortController();
  const abort = () => local.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) local.abort();
  const sessions: Awaited<ReturnType<typeof engine.createCaptureSession>>[] =
    [];
  const reorder = engine.createFrameReorderBuffer(0, frames);
  const encoder = spawn(
    binary("ffmpeg"),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-vcodec",
      "png",
      "-framerate",
      String(p.canvas.fps),
      "-i",
      "pipe:0",
      "-an",
      "-c:v",
      "qtrle",
      "-pix_fmt",
      "argb",
      temp,
    ],
    { windowsHide: true, stdio: ["pipe", "ignore", "pipe"] },
  );
  let err = "";
  encoder.stderr.on("data", (d) => (err = (err + String(d)).slice(-6000)));
  encoder.stdin.on("error", () => {});
  const encoded = new Promise<void>((resolve, reject) => {
    encoder.once("error", reject);
    encoder.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(err || "Motion encoder failed")),
    );
  });
  void encoded.catch(() => {});
  const stop = () => {
    reorder.abort(new Error("Motion render cancelled"));
    encoder.kill("SIGTERM");
    setTimeout(() => {
      if (encoder.exitCode === null) encoder.kill("SIGKILL");
    }, 2000).unref();
    for (const s of sessions) {
      const pid = s.browser.process()?.pid;
      try {
        if (pid && process.platform !== "win32") process.kill(-pid, "SIGKILL");
      } catch {}
      void engine.closeCaptureSession(s).catch(() => {});
    }
  };
  local.signal.addEventListener("abort", stop, { once: true });
  try {
    // Each session gets its own browser. Sessions sharing one browser share its compositor,
    // so extra sessions barely helped; separate browsers capture ~2.4x faster with 4 sessions.
    // A browser costs about 0.75 GiB, so smaller Macs get fewer.
    const count = Math.min(
      frames,
      Math.max(1, Math.min(4, Math.floor((availableParallelism() - 2) / 2), Math.floor(totalmem() / 6 / 1024 ** 3))),
    );
    const open = async () => {
      local.signal.throwIfAborted();
      const s = await engine.createCaptureSession(
        url,
        options.cacheRoot,
        {
          width: p.canvas.width,
          height: p.canvas.height,
          fps: { num: p.canvas.fps, den: 1 },
          format: "png",
          transparent: true,
          deviceScaleFactor: 1,
        },
        async (page) => {
          await page.evaluate(() => (window as any).__namiFrame);
        },
        {
          chromePath: options.chromePath,
          forceScreenshot: true,
          useDrawElement: false,
          staticFrameDedup: false,
          enableBrowserPool: false,
          protocolTimeout: 30_000,
          browserTimeout: 30_000,
        },
      );
      sessions.push(s);
      const browserVersion=await s.browser.version();
      if(Number(browserVersion.match(/(?:Chrome|HeadlessChrome)\/(\d+)/)?.[1]||0)<152)throw new Error("Secure graphics export requires Chromium 152 or newer");
      local.signal.throwIfAborted();
      const assets = new Set(m.package?.files.map(f => `${url}/asset/${m.package!.id}/${f.path.split("/").map(encodeURIComponent).join("/")}`) || []);
      for (const ref of footage) assets.add(ref.url.replace("nami-motion://asset/", url + "/asset/"));
      await s.page.setRequestInterception(true);
      s.page.on("request", (req) => {
        const u = req.url();
        void (allowMotionCaptureRequest(u, req.isNavigationRequest(), req.frame() === s.page.mainFrame(), `${url}/index.html`, assets)
          ? req.continue() : req.abort());
      });
      await engine.initializeSession(s);
      await s.page.evaluate(() => (window as any).__namiReady);
      return s;
    };
    const write = (buffer: Buffer) =>
      new Promise<void>((resolve, reject) =>
        encoder.stdin.write(buffer, (e) => (e ? reject(e) : resolve())),
      );
    const first = await open();
    const still =
      frames >= 2 * p.canvas.fps
        ? await stillFrame(first.page, frames, p.canvas.fps, seconds(m.duration), async (i) =>
            (await engine.captureFrameToBuffer(first, i, i / p.canvas.fps)).buffer,
          )
        : null;
    if (still)
      for (let i = 0; i < frames; i++) {
        local.signal.throwIfAborted();
        await write(still);
        if (i % 15 === 0 || i === frames - 1)
          report({ stage: "animations", message: "Animation does not move; captured once", scene: m.name, completed: i + 1, total: frames, unit: "frames" });
      }
    else await Promise.all(
      Array.from({ length: count }, async (_, worker) => {
        const s = worker === 0 ? first : await open();
        for (let i = worker; i < frames; i += count) {
          local.signal.throwIfAborted();
          const captured = await engine.captureFrameToBuffer(
            s,
            i,
            i / p.canvas.fps,
          );
          await reorder.waitForFrame(i);
          await write(captured.buffer);
          reorder.advanceTo(i + 1);
          if (i % 15 === 0 || i === frames - 1)
            report({
              stage: "animations",
              message: "Rendering animations",
              scene: m.name,
              completed: i + 1,
              total: frames,
              unit: "frames",
            });
        }
      }).map((work) =>
        work.catch((e) => {
          local.abort();
          throw e;
        }),
      ),
    );
    encoder.stdin.end();
    await encoded;
    options.signal?.throwIfAborted();
    await moveFile(temp, cached);
    return cached;
  } finally {
    options.signal?.removeEventListener("abort", abort);
    if (encoder.exitCode === null) stop();
    await Promise.all(sessions.map((s) => engine.closeCaptureSession(s)));
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(temp, { force: true });
  }
}

/**
 * A layer is still when nothing in it can change over time (no media, canvas, CSS or GSAP
 * motion, no timed clips) and frames sampled every second across its length are
 * pixel-identical. It is then captured once. Anything unknown captures every frame.
 */
export async function stillFrame(
  page: any,
  frames: number,
  fps: number,
  duration: number,
  capture: (frame: number) => Promise<Buffer>,
): Promise<Buffer | null> {
  const first = await capture(0);
  const motion = page.frames().find((f: any) => f !== page.mainFrame());
  const canChange = await motion
    ?.evaluate((duration: number) => {
      const d = document,
        gsap = (window as any).gsap;
      if (d.querySelector("video,audio,canvas,iframe,object,embed,animate,animateTransform,animateMotion,set"))
        return true;
      if (d.getAnimations().length) return true;
      for (const el of d.querySelectorAll("*")) {
        const style = getComputedStyle(el);
        if (style.animationName !== "none" || style.transitionDuration.split(",").some((v) => parseFloat(v) > 0))
          return true;
      }
      for (const el of d.querySelectorAll("[data-start],[data-duration],[data-end]")) {
        const length = el.getAttribute("data-duration");
        if (!(Number(el.getAttribute("data-start") ?? 0) <= 0) || el.hasAttribute("data-end") || (length !== null && !(Number(length) >= duration)))
          return true;
      }
      // Only instant GSAP sets at the very start: anything with length, repeats or a later
      // start moves, and a timeline that is not GSAP cannot be inspected.
      const timelines = Object.values((window as any).__timelines ?? {}) as any[];
      if (timelines.some((tl) => typeof tl?.getChildren !== "function")) return true;
      const tweens = [gsap?.globalTimeline, ...timelines].flatMap((tl) => tl?.getChildren(true, true, false) ?? []);
      for (const tween of tweens) {
        if (tween.duration() > 0 || tween.repeat() !== 0) return true;
        let at = 0;
        for (let a = tween; a.parent && a.parent !== gsap.globalTimeline; a = a.parent) at += a.startTime();
        if (at > 1e-6) return true;
      }
      return false;
    }, duration)
    .catch(() => true);
  if (canChange !== false) return null;
  for (let i = fps; ; i = Math.min(i + fps, frames - 1)) {
    if (!(await capture(i)).equals(first)) return null;
    if (i === frames - 1) return first;
  }
}
