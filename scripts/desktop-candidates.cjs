// Run on each native host, then compare the two private candidate folders. Never publishes.
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { version } = require("../package.json");

function names(os, version) {
  const mac = os === "mac";
  const file = mac ? `NamiCut-${version}-arm64-mac.zip` : `NamiCut-${version}-windows-x64-setup.exe`;
  return [file, file + ".blockmap", mac ? "latest-mac.yml" : "latest.yml"];
}

async function digest(file) {
  const hash = createHash("sha512");
  let size = 0;
  for await (const chunk of fs.createReadStream(file)) {
    size += chunk.length;
    hash.update(chunk);
  }
  if (!size) throw Error("Empty file " + path.basename(file));
  return {size, sha512: hash.digest("base64")};
}

async function receipt(dir, os, source) {
  const [file, map, manifest] = names(os, source.version);
  const binary = await digest(path.join(dir, file));
  const blockmap = await digest(path.join(dir, map));
  const update = {
    version: source.version, files: [{url: file, ...binary}], path: file,
    sha512: binary.sha512, releaseDate: new Date().toISOString(),
  };
  // Existing Mac metadata belongs to the Mac release process.
  if (os === "windows") fs.writeFileSync(path.join(dir, manifest), JSON.stringify(update, null, 2));
  const metadata = fs.readFileSync(path.join(dir, manifest), "utf8");
  if (os === "mac") {
    const lines = metadata.split(/\r?\n/).map(s => s.trim().replace(/^- /, ""));
    for (const field of ["version: " + source.version, "url: " + file, "sha512: " + binary.sha512, "size: " + binary.size])
      if (!lines.includes(field)) throw Error("Mac update metadata does not match " + file);
  }
  const files = {[file]: binary, [map]: blockmap, [manifest]: await digest(path.join(dir, manifest))};
  fs.writeFileSync(path.join(dir, os + "-candidate.json"), JSON.stringify({...source, os, files}, null, 2));
}

async function verify(root, source) {
  for (const os of ["mac", "windows"]) {
    const dir = path.join(root, os);
    const record = JSON.parse(fs.readFileSync(path.join(dir, os + "-candidate.json"), "utf8"));
    if (record.os !== os || record.version !== source.version || record.commit !== source.commit ||
        record.accounts !== source.accounts) throw Error("Mismatched " + os + " candidate");
    for (const file of names(os, source.version)) {
      const expected = record.files[file];
      const actual = await digest(path.join(dir, file));
      if (actual.size !== expected.size || actual.sha512 !== expected.sha512)
        throw Error("Changed artifact " + file);
    }
  }
}

async function main() {
  const git = (...args) => execFileSync("git", args, {encoding: "utf8"}).trim();
  const source = {version, commit: git("rev-parse", "HEAD"), accounts: process.env.NAMI_ACCOUNTS === "1"};
  const [mode, root] = process.argv.slice(2);
  if (git("status", "--porcelain")) throw Error("Use a clean checkout.");
  if (mode === "verify" && root) {
    await verify(root, source);
    console.log("Both artifact sets match", source, "Verify signatures and upgrades separately.");
    return;
  }
  if (mode !== "build" || root !== "--signed" || git("branch", "--show-current") !== "main" ||
      source.commit !== git("rev-parse", "origin/main")) throw Error("Signed builds require build --signed on clean, integrated main.");
  const npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, "run", ...args], {stdio: "inherit"});
  if (process.platform === "darwin" && process.arch === "arm64") {
    npm("pack:signed", "--", "--notarize");
    await receipt("release", "mac", source);
  } else if (process.platform === "win32" && process.arch === "x64") {
    const config = require("./windows-signed.cjs")(process.env.NAMI_WINDOWS_FEED, process.env.NAMI_WINDOWS_PUBLISHER);
    const {build, Platform, Arch} = require("electron-builder");
    npm("stage:windows");
    process.env.NAMI_SIGNED_WINDOWS = "1";
    npm("build");
    await build({config, targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64), publish: "never"});
    await receipt(config.directories.output, "windows", source);
  } else throw Error("Use an Apple Silicon Mac or x64 Windows host.");
}

module.exports = {receipt, verify, names};
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
