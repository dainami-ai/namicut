import { resolveHeadlessShellPath } from "@hyperframes/engine";
import { cp, rm, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
// Ship the same headless shell used by the capture engine in development.
// A full Chrome app has different compositor scheduling and is not interchangeable.
const executable = resolveHeadlessShellPath();
if (!executable)
  throw new Error(
    "Install the pinned HyperFrames capture browser before packaging",
  );
await stat(executable);
const root = path.dirname(executable),
  folder = path.basename(root);
await rm("native/export-browser", { recursive: true, force: true });
await mkdir("native/export-browser", { recursive: true });
await cp(root, path.join("native/export-browser", folder), {
  recursive: true,
  dereference: true,
});
await writeFile(
  "native/export-browser/browser.json",
  JSON.stringify({ executable: folder + "/" + path.basename(executable) }),
);
console.log("Bundled export browser:", folder);
