// One CHANGELOG.md entry: "## <version> — <date> — <title>", then the body up to the next entry.
// The self-link line is not part of the notes. Items are the numbered changes, without the closing full stop.
function changelogEntry(text, version) {
  const entry = text.split(/^## /m).slice(1).find((e) => e.startsWith(`${version} `));
  if (!entry) return null;
  const [heading, ...lines] = entry.split(/\r?\n/);
  return {
    title: heading.split(" — ").slice(2).join(" — ").trim(),
    body: lines.filter((l) => !/^\[Full release on GitHub\]/.test(l.trim())).join("\n").trim(),
    items: lines.flatMap((l) => l.match(/^\d+\. (.+)$/)?.[1].trim().replace(/\.$/, "") ?? []),
  };
}
module.exports = { changelogEntry };
