// Manual recovery from a recording folder. Never overwrite a take or its original segments.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function recover(folder, ffmpeg) {
  const files = fs.readdirSync(folder, { withFileTypes: true })
    .filter(f => f.isFile() && /^(screen|camera|microphone|system)-[0-9]+\.webm$/.test(f.name));
  if (!files.length) throw Error("No Windows recording segments in this folder");
  const output = fs.mkdtempSync(path.join(folder, "recovered-"));
  const recovered = [], failed = [];
  for (const { name } of files) {
    const audio = /^(microphone|system)-/.test(name);
    const file = path.join(output, name.replace(/\.webm$/, audio ? ".m4a" : ".mov"));
    try {
      execFileSync(ffmpeg, ["-nostdin", "-v", "error", "-n", "-protocol_whitelist", "file",
        "-f", "matroska", "-i", path.join(folder, name), "-abort_on", "empty_output",
        ...(audio ? ["-vn", "-c:a", "aac"] : ["-an", "-c:v", "libx264", "-pix_fmt", "yuv420p"]), file]);
      recovered.push(file);
    } catch { failed.push(name); }
  }
  return { output, recovered, failed };
}
module.exports = { recover };
if (require.main === module) {
  if (process.argv.length !== 3) throw Error("Pass the path to one recording folder");
  const staged = path.resolve(__dirname, "../native/windows-x64/media-tools/ffmpeg.exe");
  const result = recover(path.resolve(process.argv[2]), process.env.NAMI_FFMPEG ||
    (process.platform === "win32" && fs.existsSync(staged) ? staged : "ffmpeg"));
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length) process.exitCode = 1;
}
