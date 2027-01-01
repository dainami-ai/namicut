import { resolveHeadlessShellPath } from "@hyperframes/engine";
import { headlessShellDigest, PINNED_SHELL_DIGESTS } from "@hyperframes/engine/chrome-host-ceiling";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Match the Mac arm64 capture engine. Never package a system browser or a different build.
const version = "158.0.8127.36";
const folder = "chrome-headless-shell-mac-arm64";
const archive = "c24d40a3786322ff3a5e3ac6eed162226cbaf07ebe468715407827226b0f8897";
const macArm64 = "564ba9876826b3a3ce71f862a37c85ee7938191975afad9f427918db6b073e13";
const manifest = JSON.stringify({ executable: folder + "/chrome-headless-shell" });
function valid(root) {
  return existsSync(path.join(root, "chrome-headless-shell")) &&
    PINNED_SHELL_DIGESTS[version]?.includes(macArm64) && headlessShellDigest(root) === macArm64;
}

export async function bundle(output, locate = resolveHeadlessShellPath, download = fetch) {
  const existing = path.join(output, folder);
  const file = path.join(output, "browser.json");
  if (lstatSync(output, { throwIfNoEntry: false })?.isDirectory() &&
      lstatSync(file, { throwIfNoEntry: false })?.isFile() && readFileSync(file, "utf8") === manifest &&
      valid(existing)) return "reused";
  const stage = await mkdtemp(path.join(path.dirname(output), ".browser-"));
  const dest = path.join(stage, folder);
  try {
    const binary = locate();
    if (binary && path.basename(path.dirname(binary)) === folder && valid(path.dirname(binary))) {
      await cp(path.dirname(binary), dest, { recursive: true });
    } else {
      const response = await download(
        `https://storage.googleapis.com/chrome-for-testing-public/${version}/mac-arm64/${folder}.zip`,
        { signal: AbortSignal.timeout(180000), redirect: "error" });
      if (!response.ok) throw Error("Export browser download failed: " + response.status);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== archive)
        throw Error("Unexpected export browser archive");
      const zip = path.join(stage, "download.zip");
      await writeFile(zip, bytes, { flag: "wx" });
      execFileSync("/usr/bin/ditto", ["-x", "-k", zip, stage]);
      await rm(zip);
    }
    if (!valid(dest)) throw Error("Export browser failed the engine's integrity check");
    await writeFile(path.join(stage, "browser.json"), manifest);
    await rm(output, { recursive: true, force: true });
    await rename(stage, output);
    return "restored";
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log("Export browser", await bundle("native/export-browser"), version);
