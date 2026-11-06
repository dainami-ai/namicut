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
  ],
  { stdio: "inherit" },
);
process.exit(r.status ?? 1);
