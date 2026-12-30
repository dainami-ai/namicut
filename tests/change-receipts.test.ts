import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, validate, type Asset, type Command, type Project } from "../packages/project-core/index";
import { ChangedError, touches, type TouchKind } from "../packages/project-core/change-touch";
import { changeLogFile, changeValuesFile, readChanges, recordChange } from "../packages/project-core/change-log";
import { ProjectStore, type ChangeMeta, type SessionChange } from "../packages/project-core/store";
import { RequestResults } from "../apps/desktop/agent-sessions";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
const agent = (client: string, sessionId: string, label = client, summary?: string): ChangeMeta => ({
  author: { kind: "agent", client, sessionId, label },
  ...(summary ? { summary } : {}),
});

/** 60 s screen + mic take, cut into 12 five-second pieces, with words, captions and two zooms. */
function fixture(): Command[] {
  const screen: Asset = { id: "screen", name: "screen.mov", path: "media/screen.mov", kind: "video", duration: ticks(60), hasAudio: false, takeId: "t1", width: 1920, height: 1080 };
  const mic: Asset = { ...screen, id: "mic", name: "mic.m4a", path: "media/mic.m4a", kind: "audio", hasAudio: true, width: undefined, height: undefined };
  const words = Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, assetId: "mic", text: `word${i}`, start: ticks(i * 2), end: ticks(i * 2 + 1) }));
  return [
    { type: "import", takeId: "t1", assets: [screen, mic] },
    { type: "transcript", assetId: "mic", words },
    { type: "captions", assetId: "mic", wordsPerCaption: 3 },
    { type: "zoomAdd", zoom: { id: "z1", assetId: "screen", start: ticks(3), end: ticks(6), level: 2, focus: { kind: "cursor" }, animation: "smooth" } },
    { type: "zoomAdd", zoom: { id: "z2", assetId: "screen", start: ticks(33), end: ticks(36), level: 2, focus: { kind: "cursor" }, animation: "smooth" } },
  ];
}
function built() {
  let p = createProject("Receipts");
  for (const c of fixture()) p = edit(p, c);
  for (let s = 5; s < 60; s += 5) {
    const c = p.clips.find((c) => c.assetId === "screen" && c.start < ticks(s) && c.start + c.duration > ticks(s))!;
    p = edit(p, { type: "split", id: c.id, at: ticks(s) });
  }
  return p;
}
const screenClips = (p: Project) => p.clips.filter((c) => c.assetId === "screen").sort((a, b) => a.start - b.start);
const kinds = (p: Project, c: Command) => [...new Set(touches(p, edit(p, c)).objects.map((o) => o.kind))].sort();

test("touches name the objects each kind of command changed, with ripple only for cuts and inserts", () => {
  const p = built();
  const [a] = screenClips(p);
  const caption = p.captions![4];
  // Property edit: one clip, no ripple, seconds of that clip.
  let t = touches(p, edit(p, { type: "patch", id: a.id, value: { rect: { x: 0.1, y: 0, width: 0.5, height: 0.5 } } }));
  assert.deepEqual(t.objects, [{ kind: "clip", id: a.id }]);
  assert.deepEqual(t.range, { start: a.start, end: a.start + a.duration });
  assert.equal(t.ripple, undefined);
  assert.equal(t.wholeVideo, false);
  // Moving one clip on its own is a real change to it, not a ripple.
  t = touches(p, edit(p, { type: "patch", id: a.id, value: { start: ticks(70) } }));
  assert.equal(t.ripple, undefined);
  assert.ok(t.objects.some((o) => o.id === a.id));
  // A ripple cut: the cut clips are touched, later clips only slid; the ripple starts at the cut.
  t = touches(p, edit(p, { type: "cutRange", start: ticks(12), end: ticks(13), ripple: true }));
  assert.deepEqual(t.ripple, { at: ticks(12), delta: -ticks(1) });
  const late = screenClips(p).at(-1)!;
  assert.ok(!t.objects.some((o) => o.id === late.id), "clips that only slid are not touched");
  assert.ok(t.objects.some((o) => o.kind === "removedMedia"), "the cut keeps a restorable record");
  // Splits, captions, words, zooms, layouts, comments, settings.
  assert.ok(kinds(p, { type: "split", id: a.id, at: ticks(2) }).includes("clip"));
  assert.deepEqual(kinds(p, { type: "caption", id: caption.id, value: { text: "New text" } }), ["caption"]);
  assert.deepEqual(kinds(p, { type: "removeCaption", id: caption.id }), ["caption"]);
  assert.ok(kinds(p, { type: "wordText", id: "w3", text: "fixed" }).includes("word"));
  assert.deepEqual(kinds(p, { type: "zoomUpdate", id: "z1", value: { level: 3 } }), ["zoom"]);
  assert.equal(touches(p, edit(p, { type: "zoomUpdate", id: "z1", value: { level: 3 } })).range, undefined, "zooms are in source time");
  assert.deepEqual(kinds(p, { type: "layoutAdd", layout: { start: ticks(20), duration: ticks(5), kind: "screen" } as any }), ["layout"]);
  assert.deepEqual(kinds(p, { type: "comment", comment: { text: "hi", time: ticks(4) } }), ["comment"]);
  t = touches(p, edit(p, { type: "canvas", value: { width: 1080, height: 1920 } }));
  assert.deepEqual(t.objects, [{ kind: "setting", id: "canvas" }]);
  assert.equal(t.wholeVideo, true);
  assert.equal(touches(p, edit(p, { type: "zoomStyle", value: { defaultLevel: 3 } })).wholeVideo, true);
  assert.equal(touches(p, edit(p, { type: "layoutStyle", value: { padding: 0.1 } })).wholeVideo, true);
  t = touches(p, edit(p, { type: "rename", name: "Other" }));
  assert.deepEqual(t.objects, [{ kind: "setting", id: "name" }]);
  assert.equal(t.wholeVideo, false, "a new name is not a whole-video look change");
  // Speed shortens the clip in place (a gap follows; its captions retime): nothing after it slides.
  t = touches(p, edit(p, { type: "speed", id: a.id, speed: 2 }));
  assert.ok(t.objects.some((o) => o.id === a.id));
  assert.equal(t.range?.end, a.start + a.duration);
  assert.equal(t.ripple, undefined);
  // Insert pushes later clips right from the insert point.
  const insert = edit(p, { type: "insert", assetId: "screen", start: ticks(30) });
  t = touches(p, insert);
  if (t.ripple) assert.equal(t.ripple.at, ticks(30));
  assert.ok(t.objects.some((o) => o.kind === "clip"));
  // Unchanged project, nothing touched.
  assert.deepEqual(touches(p, structuredClone(p)), { objects: [], wholeVideo: false });
});

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-receipts-"));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const changes: SessionChange[] = [];
  store.onSessionChange = (s, change) => {
    if (!change) return;
    changes.push(change);
    void s.exclusive(() => recordChange(s.directory, change));
  };
  const project = (await store.create("Receipts"))!;
  let rev = project.revision;
  for (const c of fixture()) rev = (await store.commit(c, rev)).revision;
  let p = store.project!;
  for (let s = 5; s < 60; s += 5) {
    const c = p.clips.find((c) => c.assetId === "screen" && c.start < ticks(s) && c.start + c.duration > ticks(s))!;
    p = await store.commit({ type: "split", id: c.id, at: ticks(s) }, p.revision);
  }
  const view = (meta: ChangeMeta) => store.view(project.id, meta);
  return { root, store, id: project.id, changes, view, settle: () => store.session!.exclusive(async () => {}) };
}

test("two agents on different clips both land; same clip is refused with who/what and changeIds", async () => {
  const w = await workspace();
  try {
    const claude = w.view(agent("Claude Code", "s1", "Claude Code", "Moved the intro clip"));
    const codex = w.view(agent("Codex", "s2", "Codex", "Framed clip two"));
    const read = w.store.project!;
    const [a, b] = screenClips(read);
    // Both read the same revision, then write at the same time.
    const [r1, r2] = await Promise.all([
      claude.commit({ type: "patch", id: a.id, value: { rect: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } } }, read.revision),
      codex.commit({ type: "patch", id: b.id, value: { rect: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 } } }, read.revision),
    ]);
    assert.equal(r2.revision, read.revision + 2, "the out-of-date write landed on top");
    assert.deepEqual(w.store.project!.clips.find((c) => c.id === a.id)!.rect, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
    assert.deepEqual(w.store.project!.clips.find((c) => c.id === b.id)!.rect, { x: 0.2, y: 0.2, width: 0.6, height: 0.6 });
    assert.ok(r1.revision);
    const claudeReceipt = w.store.session!.receipts.at(-2)!;
    assert.equal(claudeReceipt.owner.kind, "agent");
    // Same clip from an old read: refused, says who and what, nothing changes.
    const before = w.store.project!.revision;
    await assert.rejects(
      codex.commit({ type: "patch", id: a.id, value: { volume: 0.5 } }, read.revision),
      (e: any) => {
        assert.ok(e instanceof ChangedError);
        assert.equal(e.code, "changed");
        assert.match(e.message, /Claude Code changed the same clip .*"Moved the intro clip" \(c_[a-f0-9]+\)\. Read again/);
        assert.deepEqual(e.changes.map((c: any) => c.changeId), [claudeReceipt.id]);
        assert.equal(e.changes[0].who, "Claude Code");
        return true;
      },
    );
    assert.equal(w.store.project!.revision, before);
    // Read again → it goes through.
    await codex.commit({ type: "patch", id: a.id, value: { volume: 0.5 } }, w.store.project!.revision);
    // Too old to check (older than the kept receipts): plain "read again".
    w.store.session!.receipts.splice(0, w.store.session!.receipts.length - 1);
    await assert.rejects(codex.commit({ type: "patch", id: b.id, value: { volume: 0.4 } }, read.revision), /Project changed: expected revision/);
  } finally {
    await w.settle().catch(() => {});
    await rm(w.root, { recursive: true, force: true });
  }
});

test("a ripple cut before another agent's timed edit refuses it; source-time and earlier edits still land", async () => {
  const w = await workspace();
  try {
    const claude = w.view(agent("Claude Code", "s1", "Claude Code", "Cut a pause"));
    const codex = w.view(agent("Codex", "s2"));
    const read = w.store.project!;
    const later = read.captions!.find((c) => c.start >= ticks(30))!;
    const early = read.captions!.find((c) => c.start + c.duration <= ticks(9))!;
    await claude.commit({ type: "cutRange", start: ticks(10), end: ticks(11), ripple: true }, read.revision);
    await assert.rejects(
      codex.commit({ type: "caption", id: later.id, value: { text: "Late fix" } }, read.revision),
      /Claude Code moved the timeline at 0:10\.0 \(-1\.0 s\), before the seconds you edit/,
    );
    // Before the cut point: unaffected by the ripple.
    await codex.commit({ type: "caption", id: early.id, value: { text: "Early fix" } }, read.revision);
    // Zooms are pinned to source time, so a ripple never invalidates them.
    await codex.commit({ type: "zoomUpdate", id: "z2", value: { level: 3 } }, read.revision);
    assert.equal(w.store.project!.zooms!.find((z) => z.id === "z2")!.level, 3);
  } finally {
    await w.settle().catch(() => {});
    await rm(w.root, { recursive: true, force: true });
  }
});

test("the user's own edits are not refused by unrelated agent edits", async () => {
  const w = await workspace();
  try {
    const codex = w.view(agent("Codex", "s2", "Codex", "Zoomed in"));
    const read = w.store.project!;
    await codex.commit({ type: "zoomUpdate", id: "z1", value: { level: 2.5 } }, read.revision);
    // The app's renderer still holds the old revision and edits a caption.
    const caption = read.captions![2];
    await w.store.commit({ type: "caption", id: caption.id, value: { text: "Mine" } }, read.revision);
    assert.equal(w.store.project!.captions!.find((c) => c.id === caption.id)!.text, "Mine");
    assert.equal(w.store.session!.receipts.at(-1)!.owner.kind, "user");
    // The same zoom from the old read is refused for the user too, naming the agent.
    await assert.rejects(w.store.commit({ type: "zoomUpdate", id: "z1", value: { level: 4 } }, read.revision), /Codex changed the same zoom/);
  } finally {
    await w.settle().catch(() => {});
    await rm(w.root, { recursive: true, force: true });
  }
});

test("receipts are saved with before/after, survive reopen and still check out-of-date writes", async () => {
  const w = await workspace();
  try {
    const codex = w.view({ ...agent("Codex", "s2", "Codex 2", "Retitled caption"), callId: "call-1" });
    const read = w.store.project!;
    const caption = read.captions![1];
    await codex.commit({ type: "caption", id: caption.id, value: { text: "Saved" } }, read.revision);
    const receipt = w.store.session!.receipts.at(-1)!;
    assert.deepEqual(w.store.session!.changesFor("call-1"), [receipt.id]);
    assert.deepEqual(receipt.owner, { kind: "agent", client: "Codex", sessionId: "s2", label: "Codex 2" });
    await w.settle();
    const entries = await readChanges(w.store.directory);
    const last = entries.at(-1)!;
    assert.equal(last.id, receipt.id);
    assert.equal(last.summary, "Retitled caption");
    assert.deepEqual(last.author, { kind: "agent", client: "Codex" }, "older builds still read author/summary");
    assert.deepEqual(last.touches!.objects, [{ kind: "caption", id: caption.id }]);
    const values = JSON.parse(await readFile(changeValuesFile(w.store.directory, receipt.id), "utf8"));
    assert.equal(values.before.caption[caption.id].text, caption.text);
    assert.equal(values.after.caption[caption.id].text, "Saved");
    // Reopen in a fresh app: receipts come back from the change list.
    const again = new ProjectStore();
    await again.setWorkspace(w.root);
    await again.open(w.id);
    assert.equal(again.session!.receipts.at(-1)!.id, receipt.id);
    const other = read.captions![5];
    await again.commit({ type: "caption", id: other.id, value: { text: "After reopen" } }, read.revision);
    await assert.rejects(again.commit({ type: "caption", id: caption.id, value: { text: "Clash" } }, read.revision), /Codex 2 changed the same caption/);
    // The list stays at 500 entries; dropped entries lose their before/after file.
    await w.settle();
    const first = (await readChanges(w.store.directory)).find((e) => e.id)!;
    assert.ok((await stat(changeValuesFile(w.store.directory, first.id!))).size > 0);
    const filler = Array.from({ length: 497 - (await readChanges(w.store.directory)).length }, (_, i) => ({ ...last, revision: 1000 + i, id: undefined }));
    await writeFile(changeLogFile(w.store.directory), JSON.stringify([...(await readChanges(w.store.directory)), ...filler]));
    for (let i = 0; i < 5; i++)
      await recordChange(w.store.directory, { kind: "commit", command: "patch", revision: 2000 + i, receipt: { ...receipt, id: `c_${(2000 + i).toString(16).padStart(10, "0")}` }, values: { before: {}, after: {} } });
    const bounded = await readChanges(w.store.directory);
    assert.equal(bounded.length, 500);
    assert.ok(!bounded.some((e) => e.id === first.id));
    await assert.rejects(stat(changeValuesFile(w.store.directory, first.id!)));
  } finally {
    await w.settle().catch(() => {});
    await rm(w.root, { recursive: true, force: true });
  }
});

test("the same requestId gives one result; a failed write is not remembered", async () => {
  let now = 0;
  const requests = new RequestResults(() => now);
  let edits = 0;
  const write = async () => ({ changeId: `c_${++edits}` });
  const first = await (requests.lookupRetry("p\nr1") ?? requests.remember("p\nr1", write()));
  const second = await (requests.lookupRetry("p\nr1") ?? requests.remember("p\nr1", write()));
  assert.equal(edits, 1);
  assert.deepEqual(second, { ...first, repeatedRequest: true });
  // In flight: the retry waits for the first write instead of editing twice.
  let release!: () => void;
  const slow = requests.remember("p\nr2", new Promise<any>((r) => (release = () => r({ changeId: "c_slow" }))));
  const retry = requests.lookupRetry("p\nr2")!;
  release();
  assert.equal((await retry).changeId, "c_slow");
  await slow;
  const failed = requests.remember("p\nr3", Promise.reject(new Error("refused")));
  await assert.rejects(failed);
  assert.equal(requests.lookupRetry("p\nr3"), undefined);
  now += 11 * 60_000;
  assert.equal(requests.lookupRetry("p\nr1"), undefined, "kept for 10 minutes");
});

test("6 sessions x 50 random parallel edits: the project stays valid and no committed change is lost", async () => {
  const w = await workspace();
  try {
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    const sessions = Array.from({ length: 6 }, (_, i) => w.view(agent(i % 2 ? "Codex" : "Claude Code", `s${i}`)));
    let landed = 0, refused = 0;
    const run = async (i: number) => {
      const view = sessions[i];
      let read = w.store.project!;
      for (let n = 0; n < 50; n++) {
        // Re-read sometimes; otherwise write on an older revision on purpose.
        if (rand(3) === 0) read = w.store.project!;
        const clips = screenClips(read), captions = read.captions!;
        const pick = rand(10);
        const c: Command =
          pick < 3 ? { type: "patch", id: clips[rand(clips.length)].id, value: { volume: rand(100) / 100 } }
          : pick < 6 ? { type: "caption", id: captions[rand(captions.length)].id, value: { text: `s${i} n${n}` } }
          : pick < 8 ? { type: "zoomUpdate", id: rand(2) ? "z1" : "z2", value: { level: 1.5 + rand(20) / 10 } }
          : pick < 9 ? { type: "wordText", id: `w${rand(30)}`, text: `s${i}-${n}` }
          : { type: "cutRange", start: ticks(40 + rand(10)), end: ticks(40 + rand(10)) + 100_000, ripple: true };
        try {
          await view.commit(c, read.revision);
          landed++;
        } catch (e: any) {
          if (!(e instanceof ChangedError) && !/Project changed|not found|Nothing|outside|after the end|empty|range/i.test(e.message)) throw e;
          refused++;
        }
        if (rand(4) === 0) await new Promise((r) => setTimeout(r, 0));
      }
    };
    await Promise.all(sessions.map((_, i) => run(i)));
    await w.settle();
    const final = w.store.project!;
    validate(final);
    assert.ok(landed > 50, `many out-of-date writes landed (${landed})`);
    assert.ok(refused > 0, `clashes were refused (${refused})`);
    // Every committed change's objects end as it left them, unless a later change touched them.
    const commits = w.changes.filter((c) => c.kind === "commit" && c.receipt && c.values);
    const lastTouch = new Map<string, number>();
    for (const c of commits) for (const o of c.receipt!.touches.objects) lastTouch.set(`${o.kind}:${o.id}`, c.revision);
    const field: Partial<Record<TouchKind, keyof Project>> = { clip: "clips", caption: "captions", zoom: "zooms", word: "transcript" };
    let checked = 0;
    for (const c of commits) {
      for (const o of c.receipt!.touches.objects) {
        if (lastTouch.get(`${o.kind}:${o.id}`) !== c.revision || !field[o.kind]) continue;
        const now = ((final[field[o.kind]!] as any[]) || []).find((x) => x.id === o.id) ?? null;
        const expected = c.values!.after[o.kind]?.[o.id] ?? null;
        // Timed items may have slid with a later ripple; compare everything else.
        const strip = (x: any) => (x ? { ...x, start: 0 } : x);
        assert.deepEqual(strip(now), strip(expected), `${o.kind} ${o.id} from ${c.receipt!.id} was lost`);
        checked++;
      }
    }
    assert.ok(checked > 20, `checked ${checked} objects`);
    console.log(`  6x50 race: ${landed} landed, ${refused} refused, ${checked} objects checked`);
  } finally {
    await w.settle().catch(() => {});
    await rm(w.root, { recursive: true, force: true });
  }
});

test("interrupted redo recovers once, without acknowledging uncommitted or mismatched edits", async () => {
  const fs = await import("node:fs/promises");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "redo-"));
  try {
    const store = new ProjectStore();
    let warnings = 0;
    store.enableHistory(() => warnings++);
    await store.setWorkspace(root);
    const first = (await store.create("First"))!;
    const next = await store.commit({ type: "rename", name: "Second" }, first.revision);
    const undone = await store.history("undo", next.revision);
    const beforeRedo = changeLogFile(store.directory);
    // Fail after the manifest rename, before updating the history.
    await fs.rename(beforeRedo, beforeRedo + ".old");
    await fs.mkdir(beforeRedo);
    const redo = await store.history("redo", undone.revision);
    assert.equal(warnings, 1);
    await assert.rejects(store.history("undo", redo.revision), /pending history/);
    // Redo renamed the project directory along with the video.
    assert.equal(path.basename(store.directory), "Second");
    const log = changeLogFile(store.directory);
    const pending = path.join(path.dirname(log), "pending-change.json");
    const manifest = path.join(store.directory, "project.nami.json");
    await fs.rmdir(log);
    await fs.rename(log + ".old", log);
    const saved = await fs.readFile(pending);
    const reopen = async () => {
      const fresh = new ProjectStore();
      fresh.enableHistory(e => { throw e; });
      await fresh.setWorkspace(root);
      await fresh.open(first.id);
      return fresh;
    };
    await fs.writeFile(manifest, JSON.stringify(undone));
    assert.equal((await reopen()).project!.name, "First");
    assert.equal((await readChanges(store.directory))[0].undone, true);
    await fs.writeFile(manifest, JSON.stringify({ ...redo, name: "Unrelated" }));
    await assert.rejects(reopen(), /does not match/);
    await fs.writeFile(manifest, JSON.stringify(redo));
    assert.equal((await reopen()).project!.name, "Second");
    await fs.writeFile(pending, saved);
    await reopen();
    const entries = await readChanges(store.directory);
    assert.equal(entries.length, 3);
    assert.equal(entries[0].undone, undefined);
    assert.equal(entries.at(-1)?.kind, "redo");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
