import { copyPicture } from "../../packages/export/original-picture";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  configureMotionRuntime,
  configureMediaRuntime,
} from "../../packages/motion";
import { renderVideo } from "../../packages/export/render-video";
import { exportAudio } from "../../packages/motion/audio-mix";
import { exportText } from "../../packages/project-core/text-export";
import { materializeSnapshot, verifyLinkedSources } from "../../packages/export/snapshot";
import type {
  ExportRequest,
  ExportProgress,
} from "../../packages/export/types";
// The export worker is a plain Node process (the NamiCut binary with ELECTRON_RUN_AS_NODE):
// no window server connection, so it can never appear in the Dock or app switcher.
// Scenes render in the bundled browser; the worker needs no Electron app APIs.
const idx = process.argv.indexOf("--namicut-export-worker"),
  requestFile = process.argv[idx + 1];
if (idx < 0 || !requestFile || !path.isAbsolute(requestFile))
  throw new Error("Missing export worker request");
const controller = new AbortController();
process.stdout.on("error", () => controller.abort());
const ownerPid = process.ppid;
const send = (value: unknown) =>
  process.stdout.write("NAMI_EXPORT " + JSON.stringify(value) + "\n");
process.on("SIGTERM", () => controller.abort());
const exit = (code: number) => process.exit(code);
void (async () => {
  const heartbeat = setInterval(() => {
    // Node caches process.ppid at startup; probe the original owner instead.
    try {
      process.kill(ownerPid, 0);
    } catch {
      controller.abort();
    }
    if (!controller.signal.aborted) send({ type: "heartbeat" });
  }, 1000);
  try {
    const resources = process.env.NAMI_EXPORT_RESOURCES;
    if (resources) {
      const browserRoot = path.join(resources, "export-browser"),
        manifest = JSON.parse(
          await fs.readFile(path.join(browserRoot, "browser.json"), "utf8"),
        );
      const executable = path.resolve(browserRoot, manifest.executable);
      if (!executable.startsWith(browserRoot + path.sep))
        throw new Error("Invalid bundled browser path");
      await fs.access(executable);
      process.env.NAMI_EXPORT_CHROME = executable;
    }

    const request = JSON.parse(
      await fs.readFile(requestFile, "utf8"),
    ) as ExportRequest;
    const runtime = await fs.readFile(
      path.join(__dirname, "hyperframes.runtime.js"),
      "utf8",
    );
    configureMotionRuntime(runtime);
    configureMediaRuntime(
      await fs.readFile(path.join(__dirname, "motion-media.js"), "utf8"),
    );
    const report = (progress: ExportProgress) =>
      send({ type: "progress", progress });
    const root = await materializeSnapshot(request, report, controller.signal);
    const output = path.join(request.directory, "result.partial"),
      { settings, range } = request.job;
    if (settings.originalPicture) {
      report({stage:"assembling",message:"Copying original picture and mixing PCM sound",completed:0,total:1,unit:"seconds"});
      await copyPicture(request, root, output, controller.signal);
    } else if (settings.kind === "video")
      await renderVideo(
        request,
        root,
        output,
        runtime,
        controller.signal,
        report,
      );
    else if (settings.kind === "audio")
      await exportAudio(
        request.project,
        root,
        output,
        settings.format as "wav" | "m4a",
        settings.channels,
        controller.signal,
        (completed) =>
          report({
            stage: "assembling",
            message: "Mixing audio",
            completed,
            total: (range.end - range.start) / 1e6,
            unit: "seconds",
          }),
        range,
      );
    else
      await fs.writeFile(
        output,
        exportText(request.project, settings.format as "txt" | "srt", range),
        { flag: "wx" },
      );
    controller.signal.throwIfAborted();
    await verifyLinkedSources(request);
    await new Promise<void>((resolve) =>
      process.stdout.write(
        "NAMI_EXPORT " + JSON.stringify({ type: "result", output }) + "\n",
        () => resolve(),
      ),
    );
    clearInterval(heartbeat);
    exit(0);
  } catch (e) {
    send({ type: "error", error: String(e) });
    clearInterval(heartbeat);
    exit(1);
  }
})();
