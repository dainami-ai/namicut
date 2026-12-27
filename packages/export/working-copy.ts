import { execFile } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { copyWithProgress } from "../project-core/files";

const execute = promisify(execFile);
export const LARGE_INPUT = 64 * 1024 * 1024;

// Node's FICLONE can silently make a full copy on macOS. The helper uses
// fclonefileat so each job owns an independent file even if the original changes.
export async function copyWorkingFile(
  source: string, target: string, size: number, sameDevice: boolean,
  helper = process.env.NAMI_EXPORT_RESOURCES
    ? path.join(process.env.NAMI_EXPORT_RESOURCES, "nami-clone")
    : typeof __dirname === "string" ? path.resolve(__dirname, "../native/clone-macos/bin/nami-clone") : undefined,
  onBytes?: (bytes: number) => void, signal?: AbortSignal,
) {
  if (process.platform === "darwin" && sameDevice && size >= LARGE_INPUT && helper) {
    try {
      await execute(helper, [source, target]);
      return;
    } catch (error: any) {
      // Unsupported filesystem, or a development checkout before build:native.
      // In particular, never retry a collision, permissions error or ENOSPC.
      if (error.code !== 75 && !(error.code === "ENOENT" && !process.env.NAMI_EXPORT_RESOURCES))
        throw error;
    }
  }
  // Windows never shares blocks here, so a big copy is slow: do it in steps that can be reported and stopped.
  if (process.platform === "win32" && size >= LARGE_INPUT)
    return copyWithProgress(source, target, onBytes ?? (() => {}), signal);
  await fs.copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
}
