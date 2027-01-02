// Uploads the signed update files for the current version to a GitHub release, through the GitHub CLI.
// Run only after the version is approved:  npm run release            (shows what it would do)
//                                          npm run release -- --yes   (creates the release and uploads)
// Mac and Windows go out together. The Windows files come from the signed build GitHub made and tested from this
// same commit. Add --mac-only to leave Windows out; Windows apps then simply find no update in that release.
// Release notes come from the matching CHANGELOG.md entry: the GitHub release body and title, and the short
// notes NamiCut shows in Settings → Version (written into latest-mac.yml and latest.yml).
// Never overwrites existing assets and never creates pre-releases (the app only installs full releases).
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { changelogEntry } = require("./changelog.cjs");
const { cleanRevision, verifyMacArchive, checkFeed, checkAsset } = require("./release-assets.cjs");
const { deliver, github } = require("./release-draft.cjs");
const { windowsFiles, hashFiles, findArtifact } = require("./release-windows.cjs");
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

const changelog = fs.existsSync(path.join(root, "CHANGELOG.md")) ? fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8") : "";
const entry = changelogEntry(changelog, version);
if (!entry) fail(`CHANGELOG.md has no entry for ${version}. Add it in the version commit first.`);
const { title, body } = entry;
if (!title || !body) fail(`the CHANGELOG.md entry for ${version} needs a title and a list of changes.`);

let head;
try {
  head = cleanRevision();
  verifyMacArchive(files[0], version, head);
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
const gh = (list, options) => run("gh", list, { maxBuffer: 16 * 1024 * 1024, ...options });
const windowsDir = path.join(release, "windows-signed");
let windows = null;
if (!macOnly) try {
  windows = windowsFiles({
    gh, repo, head, version, dir: windowsDir, publish: yes,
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
console.log(`Release:    ${tag} (tag on ${head.slice(0, 7)})`);
console.log(`Title:      NamiCut ${version} — ${title}`);
console.log(`Files:      ${files.map((f) => path.basename(f)).join(", ")}`);
console.log(`Windows:    ${windows ? `signed build ${windows.run}, tested from this commit` : "not included (--mac-only)"}`);
if (windows) console.log(`Windows archive: ${windows.digest}`);
console.log(`Notes:\n${body}`);
// Attach the approved notes to scratch copies only. Keep the original feeds immutable.
const feeds = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-feeds-"));
process.once("exit", () => fs.rmSync(feeds, { recursive: true, force: true }));
try {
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
// Verify final feeds, including the release notes, before binding the preview.
try {
  const hashes = hashFiles(files);
  const assets = files.map((file, i) => ({
    name: path.basename(file), size: fs.statSync(file).size, digest: hashes[i],
  }));
  const plan = { repo, owner: 167511299, visibility: target.visibility, tag, head,
    title: `NamiCut ${version} — ${title}`, body, windows: windows?.artifact, assets };
  function recheck(final) {
    const live = api(`repos/${repo}`);
    if (cleanRevision() !== head || live.id !== target.id || live.full_name !== repo ||
        live.visibility !== target.visibility || api("user").id !== plan.owner ||
        api(`repos/${repo}/branches/main`).commit.sha !== head)
      throw Error("Release target changed");
    if (final && windows && JSON.stringify(findArtifact(gh, repo, head)) !== JSON.stringify(windows.artifact))
      throw Error("Windows build changed");
    if (final && hashFiles(files).some((hash, i) => hash !== hashes[i])) throw Error("Release files changed");
    const checks = api(`repos/${repo}/commits/${head}/check-runs?per_page=100`);
    const required = ["CodeQL scope", ...["actions", "c-cpp", "csharp", "javascript-typescript", "python", "swift"]
      .map(lang => "Analyze (" + lang + ")")];
    if (checks.total_count !== checks.check_runs.length || !required.every(name => {
      const rows = checks.check_runs.filter(row => row.name === name);
      return rows.length === 1 && rows[0].head_sha === head && rows[0].app?.id === 15368 &&
        rows[0].status === "completed" && rows[0].conclusion === "success";
    })) throw Error("Main security checks missing or unsuccessful");
  }
  const outcome = deliver({ plan, files, receipt: path.join(release, `preview-${tag}.json`),
    publish: yes, remote: github(gh, repo, tag), recheck });
  console.log(outcome === "preview" ? "Dry run. Nothing uploaded. Add -- --yes to publish." :
    `Release ${tag} ${outcome} on ${repo}. Verify public downloads and update feeds.`);
} catch (error) { fail(error.message); }
