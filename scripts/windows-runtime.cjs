// Microsoft's C++ files, from the Visual Studio folder made for shipping them beside an app.
const { execFileSync } = require("node:child_process");
const { copyFileSync, mkdirSync, readdirSync } = require("node:fs");
const path = require("node:path");
const NEEDED = ["msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll"];

function findRuntime() {
  const vswhere = path.join(process.env["ProgramFiles(x86)"], "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const studio = execFileSync(vswhere, ["-latest", "-products", "*", "-property", "installationPath"], { encoding: "utf8" }).trim();
  if (!studio) throw Error("Install the Visual Studio C++ build tools first");
  const redist = path.join(studio, "VC", "Redist", "MSVC");
  const found = new Map();
  for (const version of readdirSync(redist).filter((v) => /^\d+\.\d+/.test(v))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
    const x64 = path.join(redist, version, "x64");
    let folders = [];
    try { folders = readdirSync(x64).filter((f) => /^Microsoft\.VC\d+\.(CRT|OpenMP)$/.test(f)); } catch {}
    for (const folder of folders)
      for (const file of readdirSync(path.join(x64, folder)))
        if (NEEDED.includes(file.toLowerCase()) && !found.has(file.toLowerCase())) found.set(file.toLowerCase(), path.join(x64, folder, file));
    if (NEEDED.every((n) => found.has(n))) return found;
  }
  throw Error("Missing Microsoft C++ files: " + NEEDED.filter((n) => !found.has(n)).join(", "));
}
function copyRuntime(folder) {
  mkdirSync(folder, { recursive: true });
  for (const [name, file] of findRuntime()) copyFileSync(file, path.join(folder, name));
}
module.exports = { NEEDED, copyRuntime };
