import { homedir } from "node:os";
import path from "node:path";
/** Where the installed app keeps its settings, on the computer this runs on. */
export const profileFolder = () => path.join(
  process.platform === "win32" ? process.env.APPDATA || path.join(homedir(), "AppData", "Roaming")
    : path.join(homedir(), "Library", "Application Support"), "Nami Editor");
