import { setPriority } from "node:os";
import { spawn } from "node:child_process";
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import { atomic, binary, confined, run } from "../project-core/store";
import { withCompositionAudio } from "../project-core/composition-media";
import { recordExport } from "../project-core/delivery";
import { fileHash } from "../project-core/linked-media";
import type { ExportRunner } from "./jobs";
import type { ExportProgress } from "./types";
import { exportFrameCount } from "../project-core/frames";
/** Put a finished file in place without ever replacing an existing one. Hard links do this atomically; drives that
 * cannot hard-link (Nami Cloud and other network drives) reserve the name exclusively, then rename into it. */
export async function publishExclusive(from: string, to: string) {
  try { await fs.link(from, to); return; }
  catch (error: any) { if (error.code === "EEXIST") throw error; }
  const reserved = await fs.open(to, "wx");
  await reserved.close();
  try { await fs.rename(from, to); }
  catch (error) { await fs.rm(to, { force: true }); throw error; }
}
/** Main-process adapter. Workers never access the active ProjectStore or write delivery history. */
export function desktopExportRunner(
  executable: string,
  workerPath: string,
  packaged: boolean,
  temporaryRender = false,
): ExportRunner {
  return async (request, signal, report) => {
    const output = path.join(request.directory, "result.partial"),
      log = path.join(request.directory, "worker.log");
    await new Promise<void>((resolve, reject) => {
      // Run the worker as plain Node inside the same binary: no GUI process, no Dock icon.
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        NAMI_EXPORT_RESOURCES: packaged ? process.resourcesPath : "",
      };
      const child = spawn(
        executable,
        [
          workerPath,
          "--namicut-export-worker",
          path.join(request.directory, "request.json"),
        ],
        {
          env,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      try {
        if (child.pid) setPriority(child.pid, 10);
      } catch {}
      let buffer = "",
        failure = "",
        result = false,
        settled = false,
        heartbeat = Date.now(),
        activity = Date.now(),
        lastProgress = "";
      let escalation: ReturnType<typeof setTimeout> | undefined;
      const kill = (sig: NodeJS.Signals) => {
        try {
          if (process.platform !== "win32" && child.pid)
            process.kill(-child.pid, sig);
          else child.kill(sig);
        } catch {}
      };
      const abort = () => {
        if (escalation) return;
        kill("SIGTERM");
        escalation = setTimeout(() => kill("SIGKILL"), 2000);
      };
      const watchdog = setInterval(() => {
        if (
          Date.now() - heartbeat > 30_000 ||
          Date.now() - activity > 180_000
        ) {
          failure =
            "Export worker stopped making progress. Retry reuses completed animations.";
          abort();
        }
      }, 1000);
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      const append = (text: string) => {
        void fs.appendFile(log, text.slice(-16000)).catch(() => {});
      };
      child.stderr.on("data", (d) => {
        append(String(d));
        failure = (failure + String(d)).slice(-6000);
      });
      child.stdout.on("data", (d) => {
        buffer += String(d);
        if (buffer.length > 1_000_000) {
          failure = "Invalid export worker response";
          abort();
          buffer = "";
          return;
        }
        let end;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          if (!line.startsWith("NAMI_EXPORT ")) {
            append(line + "\n");
            continue;
          }
          try {
            const event = JSON.parse(line.slice(12));
            heartbeat = Date.now();
            if (event.type === "progress") {
              const p = event.progress as ExportProgress;
              if (
                !p ||
                !["preparing", "animations", "assembling", "saving"].includes(
                  p.stage,
                ) ||
                typeof p.message !== "string"
              )
                throw new Error("Invalid progress");
              for (const n of [p.completed, p.total])
                if (n !== undefined && (!Number.isFinite(n) || n < 0))
                  throw new Error("Invalid progress count");
              const key = JSON.stringify(p);
              if (key !== lastProgress) {
                lastProgress = key;
                activity = Date.now();
              }
              report(p);
            } else if (event.type === "result" && event.output === output) {
              result = true;
              activity = Date.now();
            } else if (event.type === "error") {
              failure = String(event.error);
              append(failure + "\n");
            }
          } catch (e) {
            failure = String(e);
            abort();
          }
        }
      });
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        clearTimeout(escalation);
        signal.removeEventListener("abort", abort);
        error ? reject(error) : resolve();
      };
      child.once("error", finish);
      child.once("close", (code) => {
        kill("SIGKILL");
        finish(
          signal.aborted
            ? new Error("Export cancelled")
            : code === 0 && result
              ? undefined
              : new Error(failure || "Export worker exited without a result"),
        );
      });
    });
    signal.throwIfAborted();
    report({ stage: "saving", message: "Checking and saving export" });
    const { job } = request;
    if (job.settings.kind === "video" || job.settings.kind === "audio") {
      const probe = JSON.parse(
        await run(
          binary("ffprobe"),
          [
            "-v",
            "error",
            "-show_streams",
            "-show_format",
            "-of",
            "json",
            output,
          ],
          { signal },
        ),
      );
      const actual = Number(probe.format?.duration),
        expected = (job.range.end - job.range.start) / 1e6;
      if (
        !Number.isFinite(actual) ||
        Math.abs(actual - expected) > Math.max(0.15, 2 / job.settings.fps)
      )
        throw new Error("Rendered duration does not match the requested range");
      if (job.settings.kind === "video") {
        const v = probe.streams.find((s: any) => s.codec_type === "video");
        if (
          !v ||
          v.width !== job.settings.encodedWidth ||
          v.height !== job.settings.encodedHeight
        )
          throw new Error("Rendered video dimensions are incorrect");
        if (Number(v.nb_frames) !== exportFrameCount(job.range, job.settings.fps))
          throw new Error(
            "Rendered frame count does not match the requested range",
          );
        const p = withCompositionAudio(request.project);
        const needsAudio = p.clips.some(
          (c) =>
            c.start < job.range.end &&
            c.start + c.duration > job.range.start &&
            !c.muted &&
            c.volume > 0 &&
            !p.tracks.find((t) => t.id === c.trackId)?.muted &&
            p.assets.find((a) => a.id === c.assetId)?.hasAudio,
        );
        if (
          needsAudio &&
          !probe.streams.some((s: any) => s.codec_type === "audio")
        )
          throw new Error("Rendered audio is missing");
      } else if (!probe.streams.some((s: any) => s.codec_type === "audio"))
        throw new Error("Rendered audio is missing");
    }
    // A drag range is verified by the same checks but has no delivery record.
    if (temporaryRender) {
      signal.throwIfAborted();
      return { file: output, bytes: (await fs.stat(output)).size, delivery: null };
    }
    const folder = path.join(job.projectDirectory, "exports");
    await fs.mkdir(folder, { recursive: true });
    await confined(job.projectDirectory, folder);
    const file = path.join(folder, request.filename),
      temporary = path.join(folder, "." + job.id + ".partial");
    signal.throwIfAborted();
    try {
      await fs.copyFile(
        output,
        temporary,
        constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
      );
      signal.throwIfAborted();
      await publishExclusive(temporary, file);
    } finally {
      await fs.rm(temporary, { force: true });
    }
    const bytes = (await fs.stat(file)).size,
      contentHash = await fileHash(file);
    const record = {
      path: file,
      revision: job.revision,
      duration: job.range.end - job.range.start,
      width: job.settings.kind === "video" ? job.settings.encodedWidth : 0,
      height: job.settings.kind === "video" ? job.settings.encodedHeight : 0,
      fps: job.settings.kind === "video" ? job.settings.fps : 0,
      kind: job.settings.kind,
      format: job.settings.format,
      bytes,
      settings: { ...job.settings, range: job.range, jobId: job.id },
      contentHash: request.sourceIdentity || contentHash,
    };
    // Receipt records enough to finish history publication after a main-process crash.
    await atomic(path.join(request.directory, "published.json"), {
      file,
      bytes,
      contentHash,
      record,
    });
    let copyPath: string | undefined, copyError: string | undefined;
    if (request.copyFolder) {
      copyPath = path.join(request.copyFolder, request.filename);
      const temp = copyPath + "." + job.id + ".partial";
      try {
        await fs.copyFile(file, temp, constants.COPYFILE_EXCL);
        await publishExclusive(temp, copyPath);
      } catch (e) {
        copyError = String(e);
        copyPath = undefined;
      } finally {
        await fs.rm(temp, { force: true });
      }
    }
    const delivery = await recordExport(job.projectDirectory, {
      ...record,
      copyPath,
      copyError,
    });
    const result = { file, bytes, delivery, copyError };
    await atomic(path.join(request.directory, "completed.json"), result);
    await fs.rm(output, { force: true });
    await fs
      .rm(path.join(request.directory, "snapshot"), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
    await fs
      .rm(path.join(request.directory, "worker-profile"), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
    return result;
  };
}
