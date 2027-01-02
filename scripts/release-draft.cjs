// A preview never writes to GitHub. Only resume a draft whose ID was recorded
// locally for this exact manifest. Server state wins after an uncertain write.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function inspectAssets(rows, expected) {
  const seen = new Set();
  for (const row of rows) {
    const file = expected.find(f => f.name === row.name);
    if (!file || seen.has(row.name) || row.state !== "uploaded" ||
        row.size !== file.size || row.digest !== file.digest)
      throw Error("Unexpected, partial or conflicting release asset. Inspect the draft.");
    seen.add(row.name);
  }
  return seen;
}

function deliver({ plan, files, receipt, publish, remote, recheck }) {
  const { tag, head, title, body, assets, owner } = plan;
  const saved = fs.lstatSync(receipt, { throwIfNoEntry: false });
  if (saved && !saved.isFile()) throw Error("Unsafe release receipt");
  const prior = saved && JSON.parse(fs.readFileSync(receipt, "utf8"));
  const matched = prior && JSON.stringify(prior.plan) === JSON.stringify(plan);
  if (!matched && (publish || prior?.id)) throw Error("Missing or changed release preview");
  let id = prior?.id;
  function save() {
    const tmp = receipt + "." + randomUUID();
    fs.writeFileSync(tmp, JSON.stringify({ plan, id }), { flag: "wx", mode: 0o600 });
    fs.renameSync(tmp, receipt);
  }
  function read() {
    const row = remote.get(id);
    if (row.id !== id || row.author?.id !== owner || row.tag_name !== tag ||
        row.target_commitish !== head || row.prerelease !== false || typeof row.draft !== "boolean" ||
        row.name !== title || row.body?.replaceAll("\r\n", "\n") !== body)
      throw Error("Release identity or notes changed");
    const seen = inspectAssets(row.assets, assets);
    if (!row.draft && (seen.size !== assets.length || remote.tag() !== head))
      throw Error("Published release does not match the preview");
    return { seen, live: !row.draft };
  }

  const existing = remote.list();
  if (id !== undefined) {
    if (!Number.isSafeInteger(id) || id <= 0 || existing.length !== 1 || existing[0] !== id)
      throw Error("Saved release no longer matches GitHub");
    if (read().live) return "verified";
  } else if (existing.length) {
    throw Error("Unknown draft or release. Inspect before proceeding.");
  }
  if (remote.tag() !== null) throw Error("Tag already exists. Inspect its origin before proceeding.");
  if (!publish) {
    save();
    return "preview";
  }

  recheck(false);
  if (!id) {
    id = remote.create({ tag_name: tag, target_commitish: head, name: title, body, draft: true, prerelease: false });
    if (!Number.isSafeInteger(id) || id <= 0) throw Error("Cannot confirm draft ID. Inspect GitHub.");
    save();
  }
  let state = read();
  for (const [i, file] of assets.entries()) {
    if (state.seen.has(file.name)) continue;
    for (let attempt = 0; attempt < 2; attempt++) {
      const retryable = remote.upload(id, files[i]);
      state = read();
      if (state.seen.has(file.name) || !retryable) break;
    }
    if (!state.seen.has(file.name)) throw Error("Upload incomplete for " + file.name + ". Resume the same draft.");
  }
  if (state.live) return "verified";
  recheck(true);
  const final = read();
  if (final.live) return "verified";
  if (final.seen.size !== assets.length || remote.tag() !== null)
    throw Error("Draft or tag changed before publication");
  remote.publish(id);
  if (!read().live) throw Error("Still a draft. Resume after checking GitHub.");
  return "published";
}

function github(gh, repo, tag) {
  const base = "repos/" + repo;
  const releases = base + "/releases";
  function get(endpoint, ...options) {
    const result = gh(["api", endpoint, ...options]);
    if (result.status !== 0) throw Error("Cannot confirm GitHub release state");
    return JSON.parse(result.stdout);
  }
  return {
    list: () => get(releases + "?per_page=100", "--paginate", "--slurp").flat()
      .filter(row => row.tag_name === tag).map(row => row.id),
    get: id => get(releases + "/" + id),
    tag() {
      const refs = get(base + "/git/matching-refs/tags/" + tag).filter(row => row.ref === "refs/tags/" + tag);
      if (!refs.length) return null;
      if (refs.length !== 1 || refs[0].object?.type !== "commit") throw Error("Unexpected tag reference");
      return refs[0].object.sha;
    },
    create(data) {
      const result = gh(["api", releases, "-X", "POST", "--input", "-"], { input: JSON.stringify(data) });
      if (result.status !== 0) throw Error("Unconfirmed draft creation. Inspect GitHub before retrying.");
      return JSON.parse(result.stdout).id;
    },
    upload(id, file) {
      // A tag can be reassigned between verification and upload. Address only the
      // verified release on GitHub's fixed upload host, including on retries.
      const name = path.basename(file);
      const url = `https://uploads.github.com/${releases}/${id}/assets?name=${encodeURIComponent(name)}`;
      console.log("Uploading", name);
      const result = gh(["api", url, "-X", "POST", "-H", "Content-Type: application/octet-stream", "--input", file]);
      return result.status !== 0 && /HTTP 5\d\d|timeout|ECONNRESET|unexpected EOF/i.test(result.stderr);
    },
    publish(id) {
      // Always read the draft back, including when the PATCH response is lost.
      gh(["api", releases + "/" + id, "-X", "PATCH", "-F", "draft=false", "-f", "make_latest=true"]);
    },
  };
}

module.exports = { deliver, github, inspectAssets };
