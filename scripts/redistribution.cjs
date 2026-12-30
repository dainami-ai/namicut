// Both desktop builders run this before copying resources. Uses the installed packages and pinned Electron distribution.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

// These published packages omit a top-level licence file. Keep the exceptions version-specific.
function separateTerms(name, version, dir) {
  switch (name + "@" + version) {
    case "onnxruntime-node@1.31.1":
    case "onnxruntime-common@1.31.1":
      return "See ONNX-Runtime-MIT.txt and ONNX-Runtime-ThirdPartyNotices.txt.";
    case "lazy-val@1.0.5":
      return "See lazy-val-MIT.txt.";
    case "puppeteer@25.13.0":
    case "puppeteer-core@25.13.0":
    case "puppeteer-core@25.18.1":
      return "Copyright 2017 Google Inc. Apache License 2.0 (see LICENSE).";
    case "@puppeteer/browsers@3.2.4":
    case "@puppeteer/browsers@3.2.7":
      return "Copyright 2023 Google Inc. Apache License 2.0 (see LICENSE).";
  }
  if (name.startsWith("@esbuild/")) {
    const wrapper = dir.slice(0, -name.length) + "esbuild";
    if (JSON.parse(read(wrapper + "/package.json")).version === version) return read(wrapper + "/LICENSE.md");
  }
  if (name.startsWith("@img/sharp-libvips-") && version === "1.3.4") return "See libvips-notices.md, LGPL-3.0.txt and GPL-3.0.txt.";
  throw Error("Review missing licence for " + name + "@" + version);
}

function stageNotices(out) {
  fs.mkdirSync(out, { recursive: true });
  const copy = (file, target = path.basename(file)) => fs.copyFileSync(path.join(root, file), path.join(out, target));
  for (const file of ["LICENSE", "NOTICE", "TRADEMARK.md", "assets/wallpapers/PROVENANCE.json"]) copy(file);
  copy("assets/agents/LICENSES.txt", "agent-icons.txt");
  copy("node_modules/electron/LICENSE", "Electron.txt");
  for (const file of ["SOURCES.md", "GPL-3.0.txt", "LGPL-3.0.txt", "libvips-notices.md", "lazy-val-MIT.txt",
    "libffi-MIT.txt", "ONNX-Runtime-MIT.txt"]) copy("licenses/" + file);
  // Reassemble the upstream file from reviewable sections, including on CRLF checkouts.
  const onnx = [1, 2, 3, 4].map(n => read("licenses/onnx-notices/" + n + ".txt")).join("").replace(/\r\n/g, "\n");
  fs.writeFileSync(path.join(out, "ONNX-Runtime-ThirdPartyNotices.txt"), onnx);

  const lock = JSON.parse(read("package-lock.json"));
  const entries = new Map();
  for (const [dir, pkg] of Object.entries(lock.packages)) {
    if (!dir || pkg.dev) continue;
    const location = path.join(root, dir);
    if (pkg.optional && !fs.existsSync(location)) continue;
    const { name, version } = JSON.parse(read(dir + "/package.json"));
    if (version !== pkg.version || !dir.endsWith("node_modules/" + name)) throw Error("Unexpected dependency at " + dir);
    const id = name + "@" + version;
    if (entries.has(id)) continue;
    const texts = fs.readdirSync(location, { withFileTypes: true })
      .filter(f => f.isFile() && /^(licen[cs]e|notice|copying|copyright|third[-_ ]?party)/i.test(f.name))
      .map(f => read(dir + "/" + f.name).trim()).filter(Boolean);
    if (name.startsWith("@img/sharp-") && fs.existsSync(path.join(location, "versions.json"))) {
      if (JSON.parse(read(dir + "/versions.json")).vips !== "8.18.7") throw Error("Review libvips sources for " + id);
      copy(dir + "/versions.json", "libvips-versions.json");
      copy(dir + "/README.md", "libvips-package.md");
    }
    entries.set(id, texts.length ? texts.join("\n\n") : separateTerms(name, version, dir));
  }
  const notices = [...entries.keys()].sort().map(id => "=== " + id + " ===\n" + entries.get(id));
  fs.writeFileSync(path.join(out, "npm.txt"), notices.join("\n\n") + "\n");
}

exports.stageNotices = stageNotices;
exports.beforePack = ({ electronPlatformName }) => {
  const out = path.join(root, "dist/redistribution");
  stageNotices(out);
  if (electronPlatformName === "darwin") {
    // electron-builder removes Chromium's notice from the top of the Mac bundle.
    require("electron");
    fs.copyFileSync(path.join(root, "node_modules/electron/dist/LICENSES.chromium.html"), path.join(out, "LICENSES.chromium.html"));
  }
};
