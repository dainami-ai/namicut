// Stage only verified x64 inputs in a generated directory. No signing or publishing.
import { execFileSync } from "node:child_process";
import { copyRuntime } from "./windows-runtime.cjs";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { replaceWindowsTools } from "./replace-windows-tools.cjs";

if (process.platform !== "win32" || process.arch !== "x64")
  throw Error("Run Windows resource preparation on Windows x64.");

const root = fileURLToPath(new URL("../native/", import.meta.url));
const temp = await mkdtemp(path.join(root, ".windows-"));
const output = path.join(temp, "resources");
const target = path.join(root, "windows-x64");

async function verify(file, sha) {
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) hash.update(part);
  if (hash.digest("hex") !== sha) throw Error("Checksum mismatch for " + path.basename(file));
}
async function download(url, file, sha) {
  let response;
  // The download sites sometimes answer "busy" (5xx) for a moment.
  for (let tries = 1; ; tries++) {
    response = await fetch(url, { signal: AbortSignal.timeout(180000) });
    if (response.status < 500 || tries === 4) break;
    await response.body?.cancel();
    await new Promise(done => setTimeout(done, tries * 3000));
  }
  if (!response.ok || !response.body) throw Error(`Download failed for ${url} (${response.status})`);
  await pipeline(response.body, createWriteStream(file, { flags: "wx" }));
  await verify(file, sha);
}
async function extract(name, url, sha, folder) {
  const zip = path.join(temp, name + ".zip");
  await download(url, zip, sha);
  await mkdir(folder, { recursive: true });
  execFileSync(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-xf", zip, "-C", folder]);
}

try {
  const tools = path.join(output, "media-tools");
  await mkdir(tools, { recursive: true });
  await extract("ffmpeg", "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
    "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd", temp);
  for (const file of ["bin/ffmpeg.exe", "bin/ffprobe.exe", "LICENSE", "README.txt"])
    await copyFile(path.join(temp, "ffmpeg-9.1-essentials_build", file), path.join(tools, path.basename(file)));

  const speech = path.join(output, "transcription");
  await mkdir(speech);
  await extract("whisper", "https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.6/whisper-bin-x64.zip",
    "b07ea0b1b4115a38e1a7b07debf581f0b77d999925f8acb8f39d322b0ba0a822", temp);
  for (const file of ["whisper-cli.exe", "whisper-vad-speech-segments.exe",
    "ggml.dll", "ggml-base.dll", "ggml-cpu.dll", "whisper.dll"])
    await copyFile(path.join(temp, "Release", file), path.join(speech, file));
  await download("https://raw.githubusercontent.com/ggml-org/whisper.cpp/23ee03506a91ac3d3f0071b40e66a430eebdfa1d/LICENSE",
    path.join(speech, "WHISPER-LICENSE.txt"), "94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d");
  const models = path.join(root, "transcription", "models");
  const vad = "ggml-silero-v6.2.0.bin";
  await verify(path.join(models, vad), "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987");
  await copyFile(path.join(models, vad), path.join(speech, vad));
  await copyFile(path.join(models, "LICENSE"), path.join(speech, "SILERO-LICENSE.txt"));

  // A new PC may not have Microsoft's C++ files. Speech and cut-outs each need them in their own folder.
  await copyRuntime(speech);
  await copyRuntime(path.join(output, "cpp-runtime"));

  // Match the managed chrome-headless-shell revision in @hyperframes/engine.
  const browser = path.join(output, "export-browser");
  await extract("browser", "https://storage.googleapis.com/chrome-for-testing-public/158.0.8127.36/win64/chrome-headless-shell-win64.zip",
    "9655950dfeddf565561cd64cfe8ee716ccd6482fa3798503b632219efc65a71e", browser);
  const executable = "chrome-headless-shell-win64/chrome-headless-shell.exe";
  await writeFile(path.join(browser, "browser.json"), JSON.stringify({ executable }));
  for (const tool of ["ffmpeg", "ffprobe"])
    execFileSync(path.join(tools, tool + ".exe"), ["-version"]);
  execFileSync(path.join(browser, executable), ["--version"], { timeout: 20000 });
  await replaceWindowsTools(output, target);
  console.log("Verified Windows media, speech and export resources");
} finally {
  await rm(temp, { recursive: true, force: true });
}
