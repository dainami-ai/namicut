// Use the same YAML parser as the locked updater, including its handling of duplicate keys.
const { createRequire } = require("node:module");
const yaml = createRequire(require.resolve("electron-updater"))("js-yaml");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function cleanRevision() {
  const git = (...args) => require("node:child_process").execFileSync("git", args, { cwd: path.join(__dirname, ".."), encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  if (!/^[a-f0-9]{40}$/.test(head)) throw Error("Expected a full Git commit.");
  if (git("status", "--porcelain")) throw Error("The checkout has uncommitted changes.");
  return head;
}

function checkMacBuild(read, version, head) {
  const built = read("CFBundleShortVersionString");
  if (built !== version) throw Error(`the archived app is ${built}, package.json says ${version}.`);
  if (read("NamiCutBuildCommit") !== head)
    throw Error("The archived Mac app must be rebuilt from the release commit.");
}

function checkFeed(feed) {
  if (feed?.provider !== "github" || feed.owner !== "dainami-ai" || feed.repo !== "namicut" ||
      feed.releaseType !== "release" || feed.private || "token" in feed || feed.host || feed.protocol || feed.channel)
    throw Error("Expected the anonymous dainami-ai/namicut GitHub release feed");
}

function checkBundle(file, publisher) {
  const config = yaml.load(fs.readFileSync(file, "utf8"));
  checkFeed(config);
  if (publisher !== undefined) {
    const names = [].concat(config.publisherName ?? []);
    if (!publisher || names.length !== 1 || names[0] !== publisher)
      throw Error("The packaged Windows updater must require the expected publisher");
  }
}

function checkAsset(metadata, file, version) {
  const name = path.basename(file), channel = path.basename(metadata);
  const data = yaml.load(fs.readFileSync(metadata, "utf8"));
  if (data.version !== version) throw Error(`${channel} is for version ${data.version}, not ${version}`);
  if (data.path !== name || !Array.isArray(data.files) || data.files.length !== 1 || data.files[0].url !== name || data.packages)
    throw Error(`${channel} does not point at ${name}`);
  const bytes = fs.readFileSync(file);
  const sha512 = createHash("sha512").update(bytes).digest("base64");
  if (data.sha512 !== sha512 || data.files[0].sha512 !== sha512 || data.files[0].size !== bytes.length)
    throw Error(`${name} does not match ${channel}`);
  if (!fs.statSync(file + ".blockmap").size) throw Error(`Empty blockmap for ${name}`);
  return bytes;
}

// Check the app inside the actual download. A valid app beside an old ZIP is insufficient.
function verifyMacArchive(zip, version, head) {
  const { execFileSync, spawnSync } = require("node:child_process");
  const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8" });
  const os = require("node:os");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-release-"));
  try {
    execFileSync("/usr/bin/ditto", ["-x", "-k", zip, scratch]);
    const app = path.join(scratch, "NamiCut.app");
    const plist = path.join(app, "Contents", "Info.plist");
    checkMacBuild(key => {
      const value = run("/usr/bin/defaults", ["read", plist, key]);
      return value.status === 0 ? value.stdout.trim() : null;
    }, version, head);
    if (run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]).status !== 0) throw Error("the archived app's signature does not verify.");
    const identity = run("/usr/bin/codesign", ["-dv", "--verbose=2", app]);
    if (identity.status !== 0 || !/^Identifier=ai\.nami\.editor$/m.test(identity.stderr) ||
        !/^TeamIdentifier=ZACFGA7QG6$/m.test(identity.stderr) || !/^Authority=Developer ID Application:/m.test(identity.stderr) ||
        !identity.stderr.includes("(runtime)")) throw Error("unexpected Mac app identity, signing team or hardened runtime.");
    if (run("/usr/bin/xcrun", ["stapler", "validate", app]).status !== 0) throw Error("the archived app has no valid notarization ticket.");
    checkBundle(path.join(app, "Contents", "Resources", "app-update.yml"));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
module.exports = { verifyMacArchive, cleanRevision, checkMacBuild, checkFeed, checkBundle, checkAsset };
if (require.main === module) checkBundle(process.argv[2], process.env.WINDOWS_PUBLISHER_NAME || "");
