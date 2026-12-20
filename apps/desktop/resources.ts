import { app } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";

// The Windows development exercise uses the installer resource layout. Keep
// unprepared source checkouts usable with the existing PATH-based defaults.
const staged = path.join(__dirname, "..", "native", "windows-x64");
export const resources = app.isPackaged ? process.resourcesPath
  : process.platform === "win32" && existsSync(staged) ? staged : "";

export function configureMediaTools() {
  if (process.platform !== "win32" || !resources) return;
  for (const name of ["ffmpeg", "ffprobe"]) {
    const key = "NAMI_" + name.toUpperCase();
    if (app.isPackaged || !process.env[key])
      process.env[key] = path.join(resources, "media-tools", name + ".exe");
  }
}
