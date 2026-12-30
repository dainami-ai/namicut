import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { parseHTML } from "linkedom";
import { plainNotes } from "../apps/desktop/updates";
import { frameDocument, template } from "../packages/motion";

test("update notes preserve comparisons and decode entities only once", () => {
  assert.equal(plainNotes("2 < 3 and 4 > 1"), "2 < 3 and 4 > 1");
  assert.equal(plainNotes("<p>R&amp;D &amp;lt; beta</p><p>東京&nbsp;edit</p>"), "R&D &lt; beta · 東京 edit");
  assert.equal(plainNotes([{ note: "1. [Open](https://example.org)" }, { note: "2. Save<br>Done" }]), "Open · Save · Done");
  assert.equal(plainNotes("A<!-- draft -->B<style>ignored</style>"), "AB");
});

test("motion frame data preserves punctuation without adding markup to the player", () => {
  const m = template("clear-title");
  const title = 'Title <one> & "two" – 東京';
  m.parameters = { title };
  m.package = {
    id: "pkg", entry: "cards <demo>/index.html", originalEntry: "/index.html", originalRoot: "/",
    variables: [], scripts: {}, targetId: title, files: [{ path: "assets/cover.png", bytes: 1, hash: "h" }],
  };
  const { document } = parseHTML(frameDocument(m));
  const bootstrap = document.querySelector("script")!.textContent!;
  assert.ok(bootstrap.includes("entryFolder"));
  assert.ok(!bootstrap.includes("<one>") && !bootstrap.includes("<demo>"));
  assert.ok(bootstrap.includes("東京"));
});

test("account selection errors omit identifiers and never send a post", () => {
  for (const accounts of [[], [{ id: "sample-account", platform: "sample-network" }]]) {
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      globalThis.fetch = async (url, options) => {
        if (options.method !== "GET" || !url.endsWith("/users/me/accounts")) process.exit(3);
        return Response.json({ items: ${JSON.stringify(accounts)} });
      };
      await import("./scripts/contract/blotato.mjs");
    `], {
      env: { BLOTATO_API_KEY: "fixture", BLOTATO_TEST_ACCOUNT_ID: "sample-account", BLOTATO_BASE_URL: "https://example.invalid" },
      encoding: "utf8", timeout: 10000,
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /account/i);
    assert.doesNotMatch(result.stdout + result.stderr, /sample-account|sample-network|fixture/);
  }
});
