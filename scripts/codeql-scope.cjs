// Only ordinary files outside the native build can use the shorter PR matrix.
const { execFileSync, spawnSync } = require("node:child_process");
const metadata = require.resolve("./release-metadata.cjs");
const linux = ["actions", "c-cpp", "csharp", "javascript-typescript", "python"];
const safe = /^(?:(?:apps\/desktop|packages)\/[\w./-]+\.(?:ts|tsx|css)|tests\/[\w./-]+\.test\.ts|scripts\/test-(?:desktop|windows-update)\.cjs|README\.md|docs\/[\w-]+\.md)$/;

function unrelated(raw) {
  const fields = raw.split("\0");
  if (fields.pop() !== "" || !fields.length || fields.length % 2) return false;
  return fields.every((field, index) => index % 2
    ? safe.test(field)
    : /^:(?:100644|000000) (?:100644|000000) [a-f0-9]+ [a-f0-9]+ [AMD]$/.test(field));
}

function languages(event, base, head) {
  if (event === "pull_request" && [base, head].every(sha => /^[a-f0-9]{40}$/.test(sha))) {
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
    try {
      // Both parents must match the event and the proposed merge must match the scanned head.
      if (git("rev-parse", "HEAD^1", "HEAD^2") === base + "\n" + head + "\n" &&
          git("rev-parse", "HEAD^{tree}") === git("rev-parse", head + "^{tree}") &&
          (unrelated(git("diff", "--raw", "--no-renames", "-z", base, "HEAD", "--")) ||
           spawnSync(process.execPath, [metadata, base]).status === 0)) {
        return linux;
      }
    } catch {
      // Missing history, large diffs or malformed metadata need the complete suite.
    }
  }
  return [...linux, "swift"];
}

if (require.main === module) {
  console.log(JSON.stringify(languages(process.env.GITHUB_EVENT_NAME, process.env.BASE, process.env.PR_HEAD)));
}
module.exports = { unrelated, languages };
