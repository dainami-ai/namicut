// Uploads the signed update files for the current version to a GitHub release, through the GitHub CLI.
// Run only after the version is approved:  npm run release            (shows what it would do)
//                                          npm run release -- --yes   (creates the release and uploads)
// Mac and Windows go out together. The Windows files come from the signed build GitHub made and tested from this
// same commit. Add --mac-only to leave Windows out; Windows apps then simply find no update in that release.
// Release notes come from the matching CHANGELOG.md entry: the GitHub release body and title, and the short
// notes NamiCut shows in Settings → Version (written into latest-mac.yml and latest.yml, which the private feed reads).
// Never overwrites existing assets and never creates pre-releases (the app only installs full releases).
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { windowsFiles } = require("./release-windows.cjs");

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
if (!feed) fail("package.json build.publish has no GitHub feed.");
const repo = `${feed.owner}/${feed.repo}`;
const version = pkg.version;
const tag = `v${version}`;
const release = path.join(root, "release");
const zip = `NamiCut-${version}-arm64-mac.zip`;
const files = [zip, `${zip}.blockmap`, "latest-mac.yml"].map((name) => path.join(release, name));

for (const file of files) if (!fs.existsSync(file)) fail(`missing ${path.relative(root, file)}. Run npm run pack:signed -- --notarize first.`);
const yml = fs.readFileSync(path.join(release, "latest-mac.yml"), "utf8");
if (!new RegExp(`^version: ${version.replace(/\./g, "\\.")}$`, "m").test(yml)) fail(`latest-mac.yml is not for version ${version}. Pack again.`);
if (!yml.includes(`url: ${zip}`)) fail(`latest-mac.yml does not point at ${zip}. Pack again.`);

// "## <version> — <date> — <title>" then the body up to the next entry; the self-link line is not part of the notes.
const changelog = fs.existsSync(path.join(root, "CHANGELOG.md")) ? fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8") : "";
const entry = changelog.split(/^## /m).slice(1).find((e) => e.startsWith(`${version} `));
if (!entry) fail(`CHANGELOG.md has no entry for ${version}. Add it in the version commit first.`);
const title = entry.split("\n")[0].split(" — ").slice(2).join(" — ").trim();
const body = entry.split("\n").slice(1).filter((l) => !/^\[Full release on GitHub\]/.test(l.trim())).join("\n").trim();
if (!title || !body) fail(`the CHANGELOG.md entry for ${version} needs a title and a list of changes.`);

// The app swaps itself only for a build signed like it; Gatekeeper also wants it notarized.
const app = path.join(release, "mac-arm64", "NamiCut.app");
const plist = path.join(app, "Contents", "Info.plist");
if (!fs.existsSync(plist)) fail("release/mac-arm64/NamiCut.app is missing. Pack again.");
const built = execFileSync("/usr/bin/defaults", ["read", plist, "CFBundleShortVersionString"], { encoding: "utf8" }).trim();
if (built !== version) fail(`the packed app is ${built}, package.json says ${version}.`);
if (run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]).status !== 0) fail("the packed app's signature does not verify.");
if (run("/usr/bin/xcrun", ["stapler", "validate", app]).status !== 0) fail("the packed app is not notarized (no stapled ticket). Use npm run pack:signed -- --notarize.");

const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
if (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()) fail("the checkout has uncommitted changes.");
if (run("gh", ["auth", "status"]).status !== 0) fail("the GitHub CLI is not signed in (gh auth login).");
const existing = run("gh", ["release", "view", tag, "--repo", repo, "--json", "assets,isDraft,isPrerelease"]);
const assets = existing.status === 0 ? JSON.parse(existing.stdout).assets.map((a) => a.name) : [];
const refuseClash = () => {
  const clash = files.map((f) => path.basename(f)).filter((name) => assets.includes(name));
  if (clash.length) fail(`${tag} already has ${clash.join(", ")}. Versions are never re-used; bump the version instead.`);
};
refuseClash();
const windowsDir = path.join(release, "windows-signed");
let windows = null;
if (!macOnly) try {
  windows = windowsFiles({ gh: (list) => run("gh", list), repo, head, version, dir: windowsDir });
  process.once("exit", () => fs.rmSync(windows.dir, { recursive: true, force: true }));
  files.push(...windows.files);
} catch (error) {
  fail(`${error.message}. To release only the Mac app, add --mac-only.`);
}
refuseClash();

console.log(`Repository: ${repo}${feed.private ? " (private)" : ""}`);
console.log(`Release:    ${tag} ${existing.status === 0 ? "(exists, assets will be added)" : `(new, tag on ${head.slice(0, 7)})`}`);
console.log(`Title:      NamiCut ${version} — ${title}`);
console.log(`Files:      ${files.map((f) => path.basename(f)).join(", ")}`);
console.log(`Windows:    ${windows ? `signed build ${windows.run}, tested from this commit` : "not included (--mac-only)"}`);
console.log(`Notes:\n${body}`);
if (!yes) {
  console.log("Dry run. Nothing uploaded. Add -- --yes to publish.");
  process.exit(0);
}
// In-app notes: the same entry, kept in latest-mac.yml and latest.yml (not part of any checksum).
for (const file of files.filter((f) => f.endsWith(".yml"))) {
  const feedFile = fs.readFileSync(file, "utf8");
  if (!/^releaseNotes:/m.test(feedFile))
    fs.writeFileSync(file, feedFile.trimEnd() + "\nreleaseNotes: |\n" + body.split("\n").map((l) => "  " + l).join("\n") + "\n");
}
const notes = ["--notes", body];
const result =
  existing.status === 0
    ? run("gh", ["release", "upload", tag, ...files, "--repo", repo], { stdio: "inherit" })
    : run("gh", ["release", "create", tag, ...files, "--repo", repo, "--title", `NamiCut ${version} — ${title}`, "--target", head, ...notes], { stdio: "inherit" });
if (result.status !== 0) fail("gh could not upload the release.");
console.log(`Published ${tag} to ${repo}. NamiCut apps will find it on their next check.`);
