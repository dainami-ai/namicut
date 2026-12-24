import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, validate, type Asset, type Command, type Project } from "../packages/project-core/index";
import { readChanges, recordChange } from "../packages/project-core/change-log";
import { ProjectStore, UndoRefused, type ChangeMeta } from "../packages/project-core/store";
import { UndoBlocked, undoRight, type UndoActor } from "../packages/project-core/selective-undo";

const agent = (client: string, sessionId: string, summary?: string, team?: string): ChangeMeta => ({
  author: { kind: "agent", client, sessionId, label: client, ...(team ? { team } : {}) },
  ...(summary ? { summary } : {}),
});
const as = (sessionId: string, team?: string): UndoActor => ({ kind: "agent", sessionId, ...(team ? { team } : {}) });
const USER: UndoActor = { kind: "user" };

function fixture(): Command[] {
  const screen: Asset = { id: "screen", name: "screen.mov", path: "media/screen.mov", kind: "video", duration: ticks(60), hasAudio: false, takeId: "t1", width: 1920, height: 1080 };
  const mic: Asset = { ...screen, id: "mic", name: "mic.m4a", path: "media/mic.m4a", kind: "audio", hasAudio: true, width: undefined, height: undefined };
  const words = Array.from({ length: 30 }, (_, i) => ({ id: `w${i}`, assetId: "mic", text: `word${i}`, start: ticks(i * 2), end: ticks(i * 2 + 1) }));
  return [
    { type: "import", takeId: "t1", assets: [screen, mic] },
    { type: "transcript", assetId: "mic", words },
    { type: "captions", assetId: "mic", wordsPerCaption: 3 },
    { type: "zoomAdd", zoom: { id: "z1", assetId: "screen", start: ticks(3), end: ticks(6), level: 2, focus: { kind: "cursor" }, animation: "smooth" } },
  ];
}
const screenClips = (p: Project) => p.clips.filter((c) => c.assetId === "screen").sort((a, b) => a.start - b.start);
const rect = (n: number) => ({ x: n, y: n, width: 0.5, height: 0.5 });

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-undo-"));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  store.onSessionChange = (s, change) => {
    if (change) void s.exclusive(() => recordChange(s.directory, change));
  };
  const project = (await store.create("Undo"))!;
  let rev = project.revision;
  for (const c of fixture()) rev = (await store.commit(c, rev)).revision;
  let p = store.project!;
  for (let s = 5; s < 60; s += 5) {
    const c = p.clips.find((c) => c.assetId === "screen" && c.start < ticks(s) && c.start + c.duration > ticks(s))!;
    p = await store.commit({ type: "split", id: c.id, at: ticks(s) }, p.revision);
  }
  const view = (meta: ChangeMeta) => store.view(project.id, meta);
  const session = () => store.session!;
  const settle = () => store.session!.exclusive(async () => {});
  const reopen = async () => {
    await settle();
    const again = new ProjectStore();
    await again.setWorkspace(root);
    again.onSessionChange = store["ws"].onSessionChange;
    await again.open(project.id);
    return again;
  };
  return { root, store, id: project.id, view, session, settle, reopen, done: async () => { await settle().catch(() => {}); await new Promise((r) => setTimeout(r, 50)); await rm(root, { recursive: true, force: true }); } };
}
const last = (s: ProjectStore) => s.session!.receipts.at(-1)!;

test("an agent undoes its own change under newer unrelated changes; the result is a new change and redo works", async () => {
  const w = await workspace();
  try {
    const claude = w.view(agent("Claude Code", "s1", "Framed clip one"));
    const codex = w.view(agent("Codex", "s2", "Framed clip two"));
    const [a, b] = screenClips(w.store.project!);
    await claude.commit({ type: "patch", id: a.id, value: { rect: rect(0.1) } }, w.store.project!.revision);
    const mine = last(w.store).id;
    await codex.commit({ type: "patch", id: b.id, value: { rect: rect(0.2) } }, w.store.project!.revision);
    await w.store.commit({ type: "rename", name: "Newer name" }, w.store.project!.revision);
    // No ids: the caller's own newest change.
    const r = await w.session().undoChanges(undefined, "undo", as("s1"), agent("Claude Code", "s1"));
    assert.deepEqual(r.targets, [mine]);
    assert.equal(r.summary, "Undo: Framed clip one");
    const p = w.store.project!;
    assert.deepEqual(p.clips.find((c) => c.id === a.id)!.rect, a.rect, "clip one is back");
    assert.deepEqual(p.clips.find((c) => c.id === b.id)!.rect, rect(0.2), "Codex's newer change stays");
    assert.equal(p.name, "Newer name", "the user's newer change stays");
    validate(p);
    assert.equal(w.session().undoneBy.get(mine), r.changeId);
    // The plain history still works: one normal step was pushed.
    assert.equal(w.store.past.at(-1)!.revision, p.revision - 1);
    // Status of an undone change, then redo.
    assert.match((await w.session().undoCheck(mine, "undo", as("s1"))).reason!, /already undone/);
    const redo = await w.session().undoChanges(undefined, "redo", as("s1"), agent("Claude Code", "s1"));
    assert.equal(redo.summary, "Redo: Framed clip one");
    assert.deepEqual(w.store.project!.clips.find((c) => c.id === a.id)!.rect, rect(0.1));
    assert.equal(w.session().undoneBy.has(mine), false);
    await w.settle();
    const log = await readChanges(w.store.directory);
    const entry = log.find((e) => e.id === mine)!;
    assert.equal(entry.undone, undefined);
    assert.ok(log.some((e) => e.kind === "undo" && e.targets?.includes(mine) && e.summary === "Undo: Framed clip one"));
    assert.ok(log.some((e) => e.kind === "redo" && e.targets?.includes(mine)));
  } finally {
    await w.done();
  }
});

test("a blocked undo explains who is in the way and changes nothing", async () => {
  const w = await workspace();
  try {
    const claude = w.view(agent("Claude Code", "s1", "Captions: bigger"));
    const codex = w.view(agent("Codex", "s2", "Rewrote caption 4"));
    const cap = w.store.project!.captions![4];
    await claude.commit({ type: "caption", id: cap.id, value: { text: "Claude text" } }, w.store.project!.revision);
    const mine = last(w.store).id;
    await codex.commit({ type: "caption", id: cap.id, value: { text: "Codex text" } }, w.store.project!.revision);
    const before = w.store.project!.revision;
    await assert.rejects(w.session().undoChanges([mine], "undo", as("s1"), agent("Claude Code", "s1")), (e: any) => {
      assert.ok(e instanceof UndoBlocked);
      assert.match(e.message, /Can't undo "Captions: bigger": Codex changed the caption after/);
      assert.equal(e.blockers[0].who, "Codex");
      return true;
    });
    assert.equal(w.store.project!.revision, before);
    // In the app, the user's own blocking change reads as "you".
    await w.store.commit({ type: "caption", id: cap.id, value: { text: "Mine" } }, w.store.project!.revision);
    const check = await w.session().undoCheck(mine, "undo", USER, (o) => o.kind === "user");
    assert.match(check.reason!, /you changed the caption after/);
  } finally {
    await w.done();
  }
});

test("agents can't undo another agent's or the user's change; the user can undo any; a team member can", async () => {
  const w = await workspace();
  try {
    const [a, b, c] = screenClips(w.store.project!);
    await w.view(agent("Claude Code", "s1", "Lead edit", "T-AB12")).commit({ type: "patch", id: a.id, value: { rect: rect(0.1) } }, w.store.project!.revision);
    const lead = last(w.store).id;
    await w.view(agent("Codex", "s2", "Helper edit", "T-AB12")).commit({ type: "patch", id: b.id, value: { rect: rect(0.2) } }, w.store.project!.revision);
    const helper = last(w.store).id;
    await w.store.commit({ type: "patch", id: c.id, value: { rect: rect(0.3) } }, w.store.project!.revision);
    const user = last(w.store).id;
    // Outsider: no rights to anyone's change.
    await assert.rejects(w.session().undoChanges([helper], "undo", as("s3")), (e: any) => e instanceof UndoRefused && /Codex's change/.test(e.message));
    await assert.rejects(w.session().undoChanges([user], "undo", as("s1", "T-AB12")), /user's change/);
    // Team: the lead undoes a helper's change.
    await w.session().undoChanges([helper], "undo", as("s1", "T-AB12"), agent("Claude Code", "s1", undefined, "T-AB12"));
    assert.deepEqual(w.store.project!.clips.find((x) => x.id === b.id)!.rect, b.rect);
    // The user may undo any change, and their own.
    await w.session().undoChanges([lead], "undo", USER);
    await w.session().undoChanges([user], "undo", USER);
    assert.deepEqual(w.store.project!.clips.find((x) => x.id === a.id)!.rect, a.rect);
    assert.deepEqual(w.store.project!.clips.find((x) => x.id === c.id)!.rect, c.rect);
    assert.equal(undoRight(as("s9"), { kind: "agent", client: "Codex", sessionId: "s2", team: "T-AB12" }) !== null, true);
  } finally {
    await w.done();
  }
});

test("a cut is undone (clips slide back) unless a later change touched the seconds after it", async () => {
  const w = await workspace();
  try {
    const claude = w.view(agent("Claude Code", "s1", "Cut the long pause"));
    const original = w.store.project!;
    // A later change before the cut does not block.
    await claude.commit({ type: "cutRange", start: ticks(12), end: ticks(14), ripple: true }, original.revision);
    const cut = last(w.store).id;
    assert.ok(last(w.store).touches.ripple);
    await w.view(agent("Codex", "s2", "Early caption")).commit({ type: "caption", id: w.store.project!.captions![0].id, value: { text: "early" } }, w.store.project!.revision);
    await w.session().undoChanges([cut], "undo", as("s1"), agent("Claude Code", "s1"));
    const p = w.store.project!;
    const pos = (x: Project) => screenClips(x).map((c) => [c.start, c.duration, c.in]);
    assert.deepEqual(
      pos(p).reduce((n, c) => n + (c[1] as number), 0),
      pos(original).reduce((n, c) => n + (c[1] as number), 0),
      "the screen is as long as before the cut",
    );
    assert.equal(Math.max(...screenClips(p).map((c) => c.start + c.duration)), Math.max(...screenClips(original).map((c) => c.start + c.duration)));
    assert.equal(p.captions![0].text, "early", "the earlier change stays");
    validate(p);
    // Again: a later change after the cut blocks the undo.
    await w.session().undoChanges([cut], "redo", as("s1"), agent("Claude Code", "s1"));
    const late = w.store.project!.captions!.at(-1)!;
    await w.view(agent("Codex", "s2", "Late caption")).commit({ type: "caption", id: late.id, value: { text: "late" } }, w.store.project!.revision);
    await assert.rejects(w.session().undoChanges([cut], "undo", as("s1")), /Codex changed the seconds after 0:12\.0 \(/);
  } finally {
    await w.done();
  }
});

test("takeover moves rights, survives reopen, and Undo takeover gives them back", async () => {
  const w = await workspace();
  try {
    const [a, b] = screenClips(w.store.project!);
    const claude = { kind: "agent" as const, client: "Claude Code", sessionId: "s1", label: "Claude Code" };
    await w.view(agent("Claude Code", "s1", "Zoom on Export")).commit({ type: "patch", id: a.id, value: { rect: rect(0.1) } }, w.store.project!.revision);
    const z = last(w.store).id;
    await w.view(agent("Claude Code", "s1", "Second")).commit({ type: "patch", id: b.id, value: { rect: rect(0.2) } }, w.store.project!.revision);
    await w.store.commit({ type: "rename", name: "User rename" }, w.store.project!.revision);
    await assert.rejects(w.session().undoChanges([z], "undo", as("s2")), UndoRefused);
    const codex = { kind: "agent" as const, client: "Codex", sessionId: "s2", label: "Codex" };
    const t = await w.session().takeover((o) => o.kind === "agent" && o.label === "Claude Code", "Claude Code", codex, "take over Claude's work");
    assert.equal(t.changeIds.length, 2, "the user's change never moves");
    // The old chat ended; the video is closed and reopened.
    const again = await w.reopen();
    const s = again.session!;
    assert.equal(s.takeovers.length, 1);
    assert.equal(s.takeovers[0].userSaid, "take over Claude's work");
    assert.equal(s.ownerOf(s.receipts.find((r) => r.id === z)!).kind === "agent" && (s.ownerOf(s.receipts.find((r) => r.id === z)!) as any).sessionId, "s2");
    // Codex may now undo it (as its own newest change, too).
    const r = await s.undoChanges(undefined, "undo", as("s2"), agent("Codex", "s2"));
    assert.deepEqual(r.targets.length, 1);
    await s.undoChanges([z], "undo", as("s2"), agent("Codex", "s2"));
    assert.deepEqual(again.project!.clips.find((c) => c.id === a.id)!.rect, a.rect);
    // Undo takeover: back to Claude Code; Codex loses the right.
    await s.undoTakeover(t.id);
    await assert.rejects(s.undoChanges([z], "redo", as("s2")), UndoRefused);
    assert.equal((s.ownerOf(s.receipts.find((r) => r.id === z)!) as any).sessionId, claude.sessionId);
    const third = await w.reopen();
    assert.equal(third.session!.takeovers[0].undone, true);
    assert.equal(third.session!.undoneBy.has(z), true, "undone state survives reopen");
  } finally {
    await w.done();
  }
});

test("the app's undo takes back the user's own newest change while an agent keeps writing", async () => {
  const w = await workspace();
  try {
    const [a, b, c] = screenClips(w.store.project!);
    const read = w.store.project!.revision;
    await w.store.commit({ type: "patch", id: a.id, value: { rect: rect(0.1) } }, read);
    await w.store.commit({ type: "patch", id: c.id, value: { rect: rect(0.3) } }, w.store.project!.revision);
    const codex = w.view(agent("Codex", "s2", "Agent keeps writing"));
    await codex.commit({ type: "patch", id: b.id, value: { rect: rect(0.2) } }, w.store.project!.revision);
    assert.deepEqual(w.session().targetStep(USER, "undo"), { label: "Patch" });
    // ⌘Z with an out-of-date screen: still undoes the user's newest (clip c), not Codex's.
    await w.session().undoChanges(undefined, "undo", USER);
    await codex.commit({ type: "rename", name: "Agent again" }, w.store.project!.revision);
    await w.session().undoChanges(undefined, "undo", USER);
    let p = w.store.project!;
    assert.deepEqual(p.clips.find((x) => x.id === a.id)!.rect, a.rect);
    assert.deepEqual(p.clips.find((x) => x.id === c.id)!.rect, c.rect);
    assert.deepEqual(p.clips.find((x) => x.id === b.id)!.rect, rect(0.2));
    assert.deepEqual(w.session().targetStep(USER, "redo"), { label: "Patch" });
    assert.equal(w.session().pastSteps.length, w.session().past.length);
    // Redo puts back the most recent undo first.
    await w.session().undoChanges(undefined, "redo", USER);
    p = w.store.project!;
    assert.deepEqual(p.clips.find((x) => x.id === a.id)!.rect, rect(0.1));
    assert.deepEqual(p.clips.find((x) => x.id === c.id)!.rect, c.rect);
    // A new edit clears redo.
    await w.store.commit({ type: "rename", name: "User" }, w.store.project!.revision);
    assert.equal(w.session().defaultTarget(USER, "redo"), undefined);
    await assert.rejects(w.session().undoChanges(undefined, "undo", as("s9")), /Nothing of yours to undo/);
  } finally {
    await w.done();
  }
});

test("undo and redo receipts persist: an out-of-date write after reopen is still checked, not bounced", async () => {
  const w = await workspace();
  try {
    const [a, b] = screenClips(w.store.project!);
    const read = w.store.project!.revision;
    await w.store.commit({ type: "patch", id: a.id, value: { rect: rect(0.1) } }, read);
    await w.store.history("undo", w.store.project!.revision);
    await w.store.history("redo", w.store.project!.revision);
    await w.session().undoChanges(undefined, "undo", USER);
    const again = await w.reopen();
    assert.ok(again.session!.canRebase(read), "every revision since the read has a receipt");
    const r = await again.view(w.id, agent("Codex", "s2")).commit({ type: "patch", id: b.id, value: { rect: rect(0.2) } }, read);
    assert.equal(r.revision, read + 5);
    const log = await readChanges(again.directory);
    assert.equal(log.filter((e) => e.kind === "undo").length, 2);
  } finally {
    await w.done();
  }
});

test("pure: unchanged project round-trips", () => {
  let p = createProject("x");
  for (const c of fixture()) p = apply(p, c, p.revision);
  validate(p);
});

test("group rollback crosses cancelled ripple and undo/redo pairs after reopen, never another editor", async () => {
  const w = await workspace();
  try {
    const meta = agent("Agent", "s1"), actor = as("s1");
    const view = w.view(meta);
    const original = w.store.project!;
    await view.commit({ type: "cutRange", start: ticks(12), end: ticks(14), ripple: true }, original.revision);
    const cut = last(w.store).id;
    await view.commit({ type: "cutRange", start: ticks(22), end: ticks(23), ripple: true }, w.store.project!.revision);
    await w.session().undoChanges([last(w.store).id], "undo", actor, meta);
    const id = screenClips(w.store.project!).at(-1)!.id;
    await view.commit({ type: "patch", id, value: { rect: rect(0.1) } }, w.store.project!.revision);
    const frame = last(w.store).id;
    await w.session().undoChanges([frame], "undo", actor, meta);
    await w.session().undoChanges([frame], "redo", actor, meta);
    const edited = w.store.project!;
    const again = await w.reopen();
    await again.session!.undoChanges([cut, frame], "undo", actor, meta);
    assert.deepEqual(screenClips(again.project!), screenClips(original));
    await again.session!.exclusive(async () => {});
    const third = await w.reopen();
    await third.session!.undoChanges([cut, frame], "redo", actor, meta);
    assert.deepEqual(screenClips(third.project!), screenClips(edited));
    await third.view(w.id, agent("Second", "s2")).commit({ type: "patch", id, value: { rect: rect(0.2) } }, third.project!.revision);
    const before = third.project!;
    await assert.rejects(third.session!.undoChanges([cut, frame], "undo", actor, meta), UndoBlocked);
    assert.deepEqual(third.project, before);
    await third.session!.exclusive(async () => {});
  } finally { await w.done(); }
});

test("redo via one member cannot restore someone else's changes in a user group", async () => {
  const w = await workspace();
  try {
    const [a,b] = screenClips(w.store.project!);
    await w.view(agent("A","a")).commit({type:"patch", id:a.id,value:{rect:rect(.2)}},w.store.project!.revision);
    const first = last(w.store).id;
    await w.view(agent("B","b")).commit({type:"patch", id:b.id,value:{rect:rect(.1)}},w.store.project!.revision);
    const second = last(w.store).id;
    await w.session().undoChanges([first,second],"undo",USER);
    const before = w.store.project!;
    await assert.rejects(w.session().undoChanges([first],"redo",as("a")), UndoRefused);
    assert.deepEqual(w.store.project,before);
    await w.session().undoChanges([first,second],"redo",USER);
    assert.deepEqual(screenClips(w.store.project!)[1].rect,rect(.1));
  } finally { await w.done(); }
});

test("two different ripple offsets survive grouped undo and repeated redo", async () => {
  const w = await workspace();
  try {
    const meta = agent("Agent", "same"), owner = as("same"), view = w.view(meta);
    const original = w.store.project!, ids: string[] = [];
    for (const [start,end] of [[32,33],[12,14]]) {
      await view.commit({ type:"cutRange", start:ticks(start), end:ticks(end), ripple:true }, w.store.project!.revision);
      ids.push(last(w.store).id);
    }
    const revised = w.store.project!;
    for (let cycle=0; cycle<2; cycle++) {
      await w.session().undoChanges(ids,"undo",owner,meta);
      assert.deepEqual(w.store.project!.clips,original.clips);
      assert.deepEqual(w.store.project!.captions,original.captions);
      await w.session().undoChanges(ids,"redo",owner,meta);
      assert.deepEqual(w.store.project!.clips,revised.clips);
      assert.deepEqual(w.store.project!.captions,revised.captions);
    }
  } finally { await w.done(); }
});
