import { execFile } from "node:child_process";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
export const LARGE_INPUT = 64 * 1024 * 1024;

// Node's FICLONE can silently make a full copy on macOS. The helper uses
// fclonefileat so each job owns an independent file even if the original changes.
export async function copyWorkingFile(
  source: string, target: string, size: number, sameDevice: boolean,
  helper = process.env.NAMI_EXPORT_RESOURCES
    ? path.join(process.env.NAMI_EXPORT_RESOURCES, "nami-clone")
    : typeof __dirname === "string" ? path.resolve(__dirname, "../native/clone-macos/bin/nami-clone") : undefined,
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
  await fs.copyFile(source, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
}
