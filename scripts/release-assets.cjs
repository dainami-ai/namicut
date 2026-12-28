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

module.exports = { cleanRevision, checkMacBuild, checkFeed, checkBundle, checkAsset };
if (require.main === module) checkBundle(process.argv[2], process.env.WINDOWS_PUBLISHER_NAME || "");
