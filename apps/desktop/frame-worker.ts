import { promises as fs } from "node:fs";
import path from "node:path";
import { configureMotionRuntime, configureMediaRuntime } from "../../packages/motion";
import { composeFrame, syncFrameRoot, verifyLinkedFrameSources } from "../../packages/export/frame";
import { renderPreview, type PreviewRequest } from "../../packages/export/preview";
import type { FrameRequest } from "./frame-service";
// Like the export worker: plain Node inside the NamiCut binary, no window and no Dock icon.
// It never reads the visible editor, so frames work while NamiCut is covered or minimised.
const idx = process.argv.indexOf("--namicut-frame-worker"),
  requestFile = process.argv[idx + 1];
if (idx < 0 || !requestFile || !path.isAbsolute(requestFile)) throw new Error("Missing frame request");
const controller = new AbortController();
const ownerPid = process.ppid;
process.on("SIGTERM", () => controller.abort());
const send = (value: unknown) =>
  new Promise<void>((resolve) => process.stdout.write("NAMI_FRAME " + JSON.stringify(value) + "\n", () => resolve()));
void (async () => {
  const watch = setInterval(() => {
    try {
      process.kill(ownerPid, 0);
    } catch {
      controller.abort();
    }
  }, 1000);
  try {
    const resources = process.env.NAMI_EXPORT_RESOURCES;
    let chromePath: string | undefined;
    if (resources) {
      const browserRoot = path.join(resources, "export-browser");
      const manifest = JSON.parse(await fs.readFile(path.join(browserRoot, "browser.json"), "utf8"));
      const executable = path.resolve(browserRoot, manifest.executable);
      if (!executable.startsWith(browserRoot + path.sep)) throw new Error("Invalid bundled browser path");
      chromePath = executable;
      process.env.NAMI_EXPORT_CHROME = executable;
    }
    const request = JSON.parse(await fs.readFile(requestFile, "utf8")) as FrameRequest | PreviewRequest;
    const runtime = await fs.readFile(path.join(__dirname, "hyperframes.runtime.js"), "utf8");
    configureMotionRuntime(runtime);
    configureMediaRuntime(await fs.readFile(path.join(__dirname, "motion-media.js"), "utf8"));
    await syncFrameRoot(request.root, request.project, request.files, {
      allowLink: path.basename(request.root) === "snapshot",
    });
    if ("kind" in request && request.kind === "preview") {
      // A preview: frame sheet, sound facts and/or a small video of one range, same engine as export.
      const result = await renderPreview(request, { runtime, signal: controller.signal, chromePath });
      await verifyLinkedFrameSources(request.files);
      await send({ type: "result", result });
      clearInterval(watch);
      process.exit(0);
    }
    const frame = request as FrameRequest;
    const png = await composeFrame(frame.project, frame.root, frame.time, {
      runtime,
      cacheRoot: request.cacheRoot,
      sourceCache: request.sourceCache,
      signal: controller.signal,
      temp: path.join(path.dirname(requestFile), "work"),
      maxEdge: frame.maxEdge,
      chromePath,
    });
    await verifyLinkedFrameSources(request.files);
    await fs.writeFile(frame.output, png);
    await send({ type: "result", output: frame.output });
    clearInterval(watch);
    process.exit(0);
  } catch (e) {
    await send({ type: "error", error: e instanceof Error ? (process.env.GITHUB_ACTIONS ? e.stack || e.message : e.message) : String(e) });
    clearInterval(watch);
    process.exit(1);
  }
})();
