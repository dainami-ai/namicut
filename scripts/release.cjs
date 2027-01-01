// Uploads the signed update files for the current version to a GitHub release, through the GitHub CLI.
// Run only after the version is approved:  npm run release            (shows what it would do)
//                                          npm run release -- --yes   (creates the release and uploads)
// Mac and Windows go out together. The Windows files come from the signed build GitHub made and tested from this
// same commit. Add --mac-only to leave Windows out; Windows apps then simply find no update in that release.
// Release notes come from the matching CHANGELOG.md entry: the GitHub release body and title, and the short
// notes NamiCut shows in Settings → Version (written into latest-mac.yml and latest.yml).
// Never overwrites existing assets and never creates pre-releases (the app only installs full releases).
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { cleanRevision, checkMacBuild, checkFeed, checkBundle, checkAsset } = require("./release-assets.cjs");
const { windowsFiles, hashFiles } = require("./release-windows.cjs");
const yaml = require("node:module").createRequire(require.resolve("electron-updater"))("js-yaml");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const feed = [].concat(pkg.build?.publish ?? []).find((p) => p.provider === "github");
const args = process.argv.slice(2);
const yes = args.includes("--yes");
const macOnly = args.includes("--mac-only");
const unknown = args.filter((a) => !["--yes", "--mac-only"].includes(a));

function fail(message) {
  console.error(`Release stopped: ${message}`);
  process.exit(1);
}
const run = (cmd, list, options = {}) => spawnSync(cmd, list, { encoding: "utf8", ...options });

if (unknown.length) fail(`unknown option ${unknown.join(" ")}.`);
try { checkFeed(feed); } catch (error) { fail(error.message); }
const repo = `${feed.owner}/${feed.repo}`;
const version = pkg.version;
if (!/^\d+\.\d+\.\d+$/.test(version) || version === "99.0.0") fail("expected a stable release version, never the test build.");
const tag = `v${version}`;
const release = path.join(root, "release");
const zip = `NamiCut-${version}-arm64-mac.zip`;
const files = [zip, `${zip}.blockmap`, "latest-mac.yml"].map((name) => path.join(release, name));

for (const file of files) if (!fs.existsSync(file)) fail(`missing ${path.relative(root, file)}. Run npm run pack:signed -- --notarize first.`);
let macHashes;
try {
  macHashes = hashFiles(files);
  checkAsset(files[2], files[0], version);
} catch (error) { fail(error.message); }

// "## <version> — <date> — <title>" then the body up to the next entry; the self-link line is not part of the notes.
const changelog = fs.existsSync(path.join(root, "CHANGELOG.md")) ? fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8") : "";
const entry = changelog.split(/^## /m).slice(1).find((e) => e.startsWith(`${version} `));
if (!entry) fail(`CHANGELOG.md has no entry for ${version}. Add it in the version commit first.`);
const title = entry.split("\n")[0].split(" — ").slice(2).join(" — ").trim();
const body = entry.split("\n").slice(1).filter((l) => !/^\[Full release on GitHub\]/.test(l.trim())).join("\n").trim();
if (!title || !body) fail(`the CHANGELOG.md entry for ${version} needs a title and a list of changes.`);

// Check the app inside the actual download. A valid app beside an old ZIP is insufficient.
function verifyMacArchive(head) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-release-"));
  try {
    execFileSync("/usr/bin/ditto", ["-x", "-k", files[0], scratch]);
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
let head;
try {
  head = cleanRevision();
  verifyMacArchive(head);
} catch (error) { fail(error.message); }

// Publisher authentication and repository visibility are independent of app authentication.
function api(endpoint) {
  const result = run("gh", ["api", endpoint]);
  if (result.status !== 0) fail(`cannot verify ${endpoint} with the GitHub CLI.`);
  return JSON.parse(result.stdout);
}
if (api("user").id !== 167511299) fail("release requires the owner’s GitHub CLI session.");
const target = api(`repos/${repo}`);
if (target.id !== 1488683800 || target.full_name !== repo || !["private", "public"].includes(target.visibility))
  fail("unexpected GitHub repository or visibility.");
if (api(`repos/${repo}/branches/main`).commit.sha !== head) fail("release requires the current main commit.");
if (api(`repos/${repo}/git/matching-refs/tags/${tag}`).some(ref => ref.ref === `refs/tags/${tag}`))
  fail(`${tag} already exists. Versions are never re-used.`);
if (run("gh", ["release", "view", tag, "--repo", repo]).status === 0) fail(`${tag} already has a release or draft.`);
const windowsDir = path.join(release, "windows-signed");
let windows = null;
if (!macOnly) try {
  windows = windowsFiles({
    gh: (list, options) => run("gh", list, options), repo, head, version, dir: windowsDir, publish: yes,
    preview: { title, body, macHashes, visibility: target.visibility },
  });
  process.once("exit", () => fs.rmSync(windows.dir, { recursive: true, force: true }));
  files.push(...windows.files);
} catch (error) {
  fail(error.message);
}
console.log(`Repository: ${repo} (${target.visibility})`);
console.log(target.visibility === "private"
  ? "Anonymous updates are unavailable until the repository and this full release are public."
  : "Public updates use GitHub without a login.");
console.log(`Release:    ${tag} (new, tag on ${head.slice(0, 7)})`);
console.log(`Title:      NamiCut ${version} — ${title}`);
console.log(`Files:      ${files.map((f) => path.basename(f)).join(", ")}`);
console.log(`Windows:    ${windows ? `signed build ${windows.run}, tested from this commit` : "not included (--mac-only)"}`);
if (windows) console.log(`Windows archive: ${windows.digest}`);
console.log(`Notes:\n${body}`);
if (!yes) {
  console.log("Dry run. Nothing uploaded. Add -- --yes to publish.");
  process.exit(0);
}
// Attach the approved notes to scratch copies only. Keep the original feeds immutable.
const feeds = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-feeds-"));
process.once("exit", () => fs.rmSync(feeds, { recursive: true, force: true }));
try {
  if (cleanRevision() !== head || api(`repos/${repo}/branches/main`).commit.sha !== head)
    fail("main moved during release verification.");
  const expected = macHashes.concat(windows?.hashes ?? []);
  if (hashFiles(files).some((hash, i) => hash !== expected[i])) fail("release files changed during verification.");
  for (const [i, file] of files.entries()) {
    if (!file.endsWith(".yml")) continue;
    const feedFile = fs.readFileSync(file, "utf8");
    const content = /^releaseNotes:/m.test(feedFile) ? feedFile :
      feedFile.trimEnd() + "\nreleaseNotes: |\n" + body.split("\n").map((l) => "  " + l).join("\n") + "\n";
    if (yaml.load(content).releaseNotes?.trim() !== body) fail("in-app notes differ from the approved release.");
    files[i] = path.join(feeds, path.basename(file));
    fs.writeFileSync(files[i], content, { flag: "wx" });
  }
} catch (error) { fail(error.message); }
const notes = ["--notes", body];
const result = run("gh", ["release", "create", tag, ...files, "--repo", repo, "--title", `NamiCut ${version} — ${title}`, "--target", head, ...notes], { stdio: "inherit" });
if (result.status !== 0) fail("gh could not upload the release.");
console.log(`Published ${tag} to ${repo} (${target.visibility}). Verify both included feeds before announcing availability.`);
