import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
if (process.platform !== "darwin")
  throw new Error("Native capture currently supports macOS.");
await mkdir("native/capture-macos/bin", { recursive: true });
const r = spawnSync(
  "xcrun",
  [
    "swiftc",
    "-swift-version",
    "5",
    "-O",
    "-parse-as-library",
    "native/capture-macos/Capture.swift",
    "-o",
    "native/capture-macos/bin/nami-capture",
    "-framework",
    "ScreenCaptureKit",
    "-framework",
    "AVFoundation",
    "-framework",
    "AppKit",
    "-framework",
    "Vision",
  ],
  { stdio: "inherit" },
);
if (r.status) process.exit(r.status);
// nami-window: finds and moves the agent's window for "show me in NamiCut".
await mkdir("native/window-macos/bin", { recursive: true });
const w = spawnSync(
  "xcrun",
  [
    "swiftc",
    "-swift-version",
    "5",
    "-O",
    "-parse-as-library",
    "native/window-macos/Window.swift",
    "-o",
    "native/window-macos/bin/nami-window",
    "-framework",
    "AppKit",
    "-framework",
    "ApplicationServices",
  ],
  { stdio: "inherit" },
);
if (w.status !== 0) process.exit(w.status ?? 1);

await mkdir("native/clone-macos/bin", { recursive: true });
const clone = spawnSync("xcrun", [
  "swiftc", "-swift-version", "5", "-O", "native/clone-macos/Clone.swift",
  "-o", "native/clone-macos/bin/nami-clone",
], { stdio: "inherit" });
process.exit(clone.status ?? 1);
