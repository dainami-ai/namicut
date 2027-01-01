// Only a stable version bump and a new changelog entry can omit unsigned packaging.
// Compare committed bytes so checkout line endings and duplicate JSON keys can't hide other edits.
const { execFileSync } = require("node:child_process");
const files = ["CHANGELOG.md", "package-lock.json", "package.json"];
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;

function metadataOnly(before, after) {
  const pkg = JSON.parse(before["package.json"]);
  const lock = JSON.parse(before["package-lock.json"]);
  const old = pkg.version;
  const next = JSON.parse(after["package.json"]).version;
  if (![old, next].every(v => typeof v === "string" && stable.test(v)) || next === "99.0.0") return false;
  if (lock.version !== old || lock.packages[""].version !== old) return false;
  const delta = next.split(".").map((n, i) => Number(n) - Number(old.split(".")[i]));
  if (!(delta.find(n => n !== 0) > 0)) return false;
  pkg.version = lock.version = lock.packages[""].version = next;
  if (after["package.json"] !== JSON.stringify(pkg, null, 2) + "\n" ||
      after["package-lock.json"] !== JSON.stringify(lock, null, 2) + "\n") return false;

  const notes = after["CHANGELOG.md"].split(/^## /m);
  const entry = notes.splice(1, 1)[0] || "";
  return notes.join("## ") === before["CHANGELOG.md"] && entry.startsWith(next + " — ") &&
    /^\d{4}-\d{2}-\d{2} — \S.+\n\n1\. \S/.test(entry.slice(next.length + 3));
}

function check(base) {
  if (!/^[0-9a-f]{40}$/.test(base)) return false;
  const git = (...args) => execFileSync("git", args, {encoding: "utf8", maxBuffer: 4 * 1024 * 1024});
  const changes = git("diff", "--raw", "-z", "--no-renames", base, "HEAD", "--").split("\0");
  if (changes.length !== 7 || !files.every((file, i) => changes[2*i+1] === file &&
      /^:100644 100644 [a-f0-9]+ [a-f0-9]+ M$/.test(changes[2*i]))) return false;
  const read = ref => Object.fromEntries(files.map(file => [file, git("show", ref + ":" + file)]));
  return metadataOnly(read(base), read("HEAD"));
}

// Check a planned release on the feature branch. This never grants a packaging exception.
function plannedRelease(version, pkg, lock, notes) {
  if (!stable.test(version) || version === "99.0.0" || pkg.version !== version ||
      lock.version !== version || lock.packages?.[""]?.version !== version)
    throw Error("Expected matching stable versions in both manifests");
  notes = notes.replaceAll("\r\n", "\n");
  const entry = require("./changelog.cjs").changelogEntry(notes, version);
  const sections = notes.split(/^## /m).slice(1);
  if (!entry?.title || !entry.items.length || !sections[0].startsWith(version + " — ") ||
      sections.filter(section => section.startsWith(version + " ")).length !== 1 ||
      !sections[0].trimEnd().endsWith("[Full release on GitHub](https://github.com/dainami-ai/namicut/releases/tag/v" + version + ")"))
    throw Error("Expected one current changelog entry with numbered changes and a release link");
  return entry.title;
}

if (require.main === module && process.argv[2] === "--plan") {
  const version = process.argv[3];
  const root = require("node:path").join(__dirname, "..");
  const notes = require("node:fs").readFileSync(require("node:path").join(root, "CHANGELOG.md"), "utf8");
  console.log("Planned release", version, plannedRelease(version, require("../package.json"), require("../package-lock.json"), notes));
} else if (require.main === module) {
  try { if (!check(process.argv[2])) process.exitCode = 1; }
  catch { process.exitCode = 1; } // Ambiguous input takes the normal packaging path.
}
module.exports = { metadataOnly, plannedRelease };
