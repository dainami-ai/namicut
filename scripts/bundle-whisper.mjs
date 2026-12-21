import {
  mkdir,
  copyFile,
  readFile,
  readdir,
  realpath,
  chmod,
  writeFile,
} from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
const out = path.resolve("native/transcription/bin");
await mkdir(out, { recursive: true });
const roots = [
  "/opt/homebrew/opt/whisper-cpp",
  "/opt/homebrew/opt/ggml",
  "/opt/homebrew/opt/libomp",
];
const inputs = [["/opt/homebrew/bin/whisper-cli", "whisper-cli"],
  ["/opt/homebrew/bin/whisper-vad-speech-segments", "whisper-vad-speech-segments"]];
for (const root of roots)
  for (const sub of ["lib", "libexec"]) {
    let files = [];
    try {
      files = await readdir(path.join(root, sub));
    } catch {}
    for (const name of files)
      if (/\.(dylib|so)$/.test(name))
        inputs.push([path.join(root, sub, name), name]);
  }
for (const [from, name] of inputs) {
  await copyFile(await realpath(from), path.join(out, name));
  await chmod(path.join(out, name), 0o755);
}
execFileSync("clang++", ["-std=c++17", "-O2", "native/transcription/review-speech.cpp",
  ...roots.flatMap(root => ["-I" + root + "/include", "-L" + root + "/lib"]),
  "-lwhisper", "-lggml", "-o", path.join(out, "review-speech")]);
inputs.push(["", "review-speech"]);
for (const [, name] of inputs) {
  const file = path.join(out, name);
  const deps = execFileSync("otool", ["-L", file], { encoding: "utf8" })
    .split("\n")
    .slice(1)
    .map((s) => s.trim().split(" ")[0])
    .filter(Boolean);
  for (const dep of deps)
    if (dep.startsWith("/opt/homebrew") || dep.startsWith("@rpath/")) {
      const base = path.basename(dep);
      if (inputs.some((v) => v[1] === base))
        execFileSync("install_name_tool", [
          "-change",
          dep,
          "@loader_path/" + base,
          file,
        ]);
    }
  execFileSync("codesign", ["--force", "--sign", "-", file], { stdio: "pipe" });
}
let notices = "NamiCut bundled transcription runtime\n";
for (const root of roots)
  notices +=
    "\n" +
    path.basename(root) +
    "\n" +
    (await readFile(
      path.join(root, root.endsWith("libomp") ? "LICENSE.TXT" : "LICENSE"),
      "utf8",
    ));
await writeFile(path.join(out, "LICENSES.txt"), notices);
const model = await readFile("native/transcription/models/ggml-silero-v6.2.0.bin");
const { createHash } = await import("node:crypto");
if (createHash("sha256").update(model).digest("hex") !== "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987")
  throw new Error("Silero model verification failed");
await writeFile(path.join(out,"ggml-silero-v6.2.0.bin"),model);
await copyFile("native/transcription/models/LICENSE","native/transcription/bin/SILERO-LICENSE.txt");
console.log("Bundled whisper.cpp runtime and local backend libraries");
