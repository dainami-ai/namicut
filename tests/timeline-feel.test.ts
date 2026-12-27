import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, type Command, type Project } from "../packages/project-core/index";
import { withIds } from "../packages/project-core/ids";
import { sameParts } from "../packages/project-core/same-parts";
import { ProjectStore } from "../packages/project-core/store";
import { isInstant, PendingEdits } from "../apps/desktop/renderer/pending-edits";
import { nearestSnap, snapDrag, snapTargets } from "../apps/desktop/renderer/timeline-snap";

const USER = { kind: "user" } as const, isUser = (o: any) => o.kind === "user";
const film = (id: string) => ({ id, name: id + ".mp4", path: `media/${id}.mp4`, kind: "video" as const, duration: ticks(60), width: 640, height: 360, hasAudio: true, takeId: "take" });
const importFilm = { type: "import", assets: [film("screen"), film("camera")], takeId: "take",
  capture: { clock: "host", sources: [{ assetId: "screen", role: "screen", startOffset: 0 }, { assetId: "camera", role: "camera", startOffset: 0 }] } } as unknown as Command;
const plain = (p: Project | null | undefined) => JSON.parse(JSON.stringify({ ...p, updatedAt: "" }));
const camera = (p: Project) => p.clips.filter((c) => c.trackId === "camera").sort((a, b) => a.start - b.start);

/** A window (PendingEdits) on a real project store, as main.ts joins them. `gate` holds saves back. */
async function setup(gate: () => Promise<void> = async () => {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-feel-"));
  const store = new ProjectStore();
  await store.setWorkspace(dir);
  await store.create("Feel");
  await store.commit(importFilm, store.project!.revision);
  const session = store.session!;
  const answer = () => ({ project: session.snapshot() });
  let state: any = answer();
  const failed: { reason: string; view?: string; project: string }[] = [], shown: Project[] = [];
  const edits = new PendingEdits<string>({
    call: async (method, a) => {
      if (method === "state") return answer();
      await gate();
      if (method === "history") await session.undoChanges(undefined, a.direction, USER, undefined, isUser, undefined, a.edit);
      else await session.commit(a.command, a.revision, { projectId: a.projectId, directory: session.directory, edit: a.edit });
      return answer();
    },
    current: () => state,
    show: (next) => { state = next; shown.push(next.project!); },
    failed: (reason, view, project) => failed.push({ reason, view, project }),
  });
  return { store, session, edits, failed, shown, get state() { return state; }, set state(v: any) { state = v; }, done: () => rm(dir, { recursive: true, force: true }) };
}

test("the same edit with the same seed makes the same project on both sides", () => {
  let p = apply(createProject("Ids"), importFilm, 0);
  p = apply(p, { type: "layoutAdd", layout: { id: "l", name: "L", start: 0, duration: ticks(60), kind: "camera" } } as Command, p.revision);
  const seed = "11111111-2222-4333-8444-ffffffffffff";
  const commands: Command[] = [
    { type: "split", id: camera(p)[0].id, at: ticks(10) },
    { type: "cutRange", start: ticks(4), end: ticks(6), ripple: true },
    { type: "cutRange", start: ticks(4), end: ticks(6), ripple: false },
    { type: "layoutSplit", id: "l", at: ticks(5) },
    { type: "patch", id: camera(p)[0].id, value: { duration: ticks(20) } },
    { type: "remove", id: camera(p)[0].id },
  ];
  for (const c of commands) {
    assert(isInstant(c), c.type);
    const a = withIds(seed, () => apply(p, c, p.revision)), b = withIds(seed, () => apply(structuredClone(p), c, p.revision));
    assert.deepEqual(plain(a), plain(b), c.type);
    const ids = a.clips.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length);
  }
  assert(!isInstant({ type: "patch", id: "x", value: { volume: 0.5 } }));
});

test("a cut is on screen before it is saved, and the saved project is the one shown", async () => {
  let open = () => {};
  const s = await setup(() => new Promise((r) => { open = r as () => void; }));
  try {
    const before = s.state.project as Project;
    s.edits.edit({ type: "split", id: camera(before)[0].id, at: ticks(10) }, "view");
    assert.equal(camera(s.state.project).length, 2);
    assert.equal(camera(s.session.project).length, 1, "not saved yet");
    const shown = s.state.project;
    assert(s.edits.waiting);
    const confirmed = s.edits.confirmed(shown.id, shown.revision);
    assert.equal(await Promise.race([confirmed, Promise.resolve("waiting")]), "waiting");
    open();
    assert.equal(await confirmed, true);
    assert.equal(s.state.project, shown, "saving draws nothing again");
    assert.deepEqual(plain(s.session.project), plain(shown));
  } finally { await s.done(); }
});

test("cuts still saving do not bring their project back after another one was opened", async () => {
  let open = () => {};
  const s = await setup(() => new Promise((r) => { open = r as () => void; }));
  try {
    s.edits.edit({ type: "split", id: camera(s.state.project)[0].id, at: ticks(10) }, "");
    const cut = s.state.project;
    const confirmed = s.edits.confirmed(cut.id, cut.revision);
    const other = { ...createProject("Other"), revision: cut.revision };
    s.state = s.edits.receive({ project: other });
    open(); await s.edits.idle();
    assert.equal(await confirmed, false);
    assert.equal(s.state.project.id, other.id);
    assert.equal(camera(s.session.project).length, 2, "the cut is still saved in its own project");
  } finally { await s.done(); }
});

test("ten fast cuts, then ten undos and a redo, all while saves are running", async () => {
  const s = await setup();
  try {
    const start = s.state.project as Project;
    for (let i = 1; i <= 10; i++) {
      const at = ticks(i * 5), clip = camera(s.state.project).find((c) => c.start < at && c.start + c.duration > at)!;
      assert(s.edits.edit({ type: "split", id: clip.id, at }, ""));
    }
    assert.equal(camera(s.state.project).length, 11);
    for (let i = 0; i < 10; i++) assert(s.edits.history("undo", ""), `undo ${i}`);
    assert.deepEqual(s.state.project.clips, start.clips);
    assert(s.edits.history("redo", ""));
    assert.equal(camera(s.state.project).length, 2);
    await s.edits.idle();
    assert.deepEqual(s.failed, []);
    assert.deepEqual(plain(s.session.project), plain(s.state.project));
    assert.equal(camera(s.session.project).length, 2);
  } finally { await s.done(); }
});

test("a save that fails takes the edit and the ones after it off the screen and says so", async () => {
  let calls = 0;
  const s = await setup(async () => { if (++calls === 2) throw new Error("Disk full"); });
  try {
    const one = camera(s.state.project)[0].id;
    s.edits.edit({ type: "split", id: one, at: ticks(30) }, "first");
    s.edits.edit({ type: "split", id: one, at: ticks(20) }, "second");
    s.edits.edit({ type: "cutRange", start: ticks(5), end: ticks(8), ripple: true }, "third");
    assert.equal(await s.edits.confirmed(s.state.project.id, s.state.project.revision), false);
    assert.deepEqual(s.failed, [{ reason: "Disk full", view: "second", project: "Feel" }]);
    assert.equal(camera(s.session.project).length, 2, "only the first cut was saved");
    assert.deepEqual(plain(s.state.project), plain(s.session.project));
    assert(s.edits.edit({ type: "split", id: one, at: ticks(20) }, ""), "cutting works again");
    await s.edits.idle();
    assert.equal(camera(s.session.project).length, 3);
  } finally { await s.done(); }
});

test("a competing edit at the expected revision cannot confirm a refused split", async () => {
  const s = await setup();
  try {
    const before = s.state.project;
    const agent = { author: { kind: "agent", sessionId: "a", label: "Agent" } } as any;
    await s.session.commit({ type: "cutRange", start: 0, end: ticks(5), ripple: true }, before.revision, undefined, agent);
    s.edits.edit({ type: "split", id: camera(before)[0].id, at: ticks(10) }, "cut");
    const cut = s.state.project;
    assert.equal(cut.revision, s.session.project.revision);
    const confirmed = await s.edits.confirmed(cut.id, cut.revision);
    assert.equal(s.failed.length, 1);
    assert.equal(camera(s.state.project).length, 1);
    assert.equal(confirmed, false, "do not apply the queued volume to the unsplit clip");
  } finally { await s.done(); }
});

test("a failed save after switching projects reports the original project without restoring its selection", async () => {
  let rejectSave = () => {};
  const s = await setup(() => new Promise<void>((_, reject) => { rejectSave = () => reject(Error("Disk full")); }));
  try {
    s.edits.edit({ type: "split", id: camera(s.state.project)[0].id, at: ticks(10) }, "old selection");
    const other = createProject("Other");
    s.state = s.edits.receive({ project: other });
    rejectSave();
    await s.edits.idle();
    assert.equal(s.state.project, other);
    assert.deepEqual(s.failed, [{ reason: "Disk full", view: undefined, project: "Feel" }]);
  } finally { await s.done(); }
});

test("an agent's edit between two waiting cuts is kept; one that clashes takes the cut back", async () => {
  const s = await setup();
  const agent = { author: { kind: "agent", sessionId: "a", label: "Agent" } } as any;
  try {
    const one = camera(s.state.project)[0].id, base = s.state.project.revision;
    await s.session.commit({ type: "caption", id: "note", value: { start: ticks(40), duration: ticks(1), text: "Hi" } } as Command, base, undefined, agent).catch(() =>
      s.session.commit({ type: "track", id: "audio", value: { muted: true } } as Command, base, undefined, agent));
    s.edits.edit({ type: "split", id: one, at: ticks(30) }, "");
    s.edits.edit({ type: "split", id: one, at: ticks(20) }, "");
    await s.edits.idle();
    assert.deepEqual(s.failed, []);
    assert.equal(s.session.project.revision, base + 3);
    assert.deepEqual(plain(s.state.project), plain(s.session.project), "the agent's change shows once the cuts are saved");
    await s.session.commit({ type: "cutRange", start: 0, end: ticks(5), ripple: true }, s.session.project.revision, undefined, agent);
    s.edits.edit({ type: "split", id: one, at: ticks(10) }, "");
    await s.edits.idle();
    assert.equal(s.failed.length, 1);
    assert.deepEqual(plain(s.state.project), plain(s.session.project));
  } finally { await s.done(); }
});

test("unchanged parts of a project keep their identity", () => {
  const p = apply(createProject("Same"), importFilm, 0);
  assert.equal(sameParts(p, structuredClone(p)), p);
  const cut = sameParts(p, apply(p, { type: "split", id: camera(p)[0].id, at: ticks(10) }, p.revision));
  assert.notEqual(cut, p);
  assert.equal(cut.assets, p.assets);
  assert.equal(cut.canvas, p.canvas);
  const list = [{ id: "a", n: 1 }, { id: "b", n: 2 }], next = sameParts(list, [{ id: "b", n: 2 }]);
  assert.deepEqual(next, [{ id: "b", n: 2 }]);
  assert.equal(next[0], list[1]);
  assert.deepEqual(sameParts({ a: 1, b: undefined }, { a: 1 }), { a: 1, b: undefined });
  assert.deepEqual(sameParts({ a: 1 }, { b: 1 } as any), { b: 1 });
});

test("edges, moves and the red line snap within reach, and never to the dragged clips", () => {
  const clip = (id: string, start: number, duration: number) => ({ id, start: ticks(start), duration: ticks(duration) }) as any;
  const p = { clips: [clip("a", 0, 8), clip("b", 8, 4), clip("top", 3, 2)], layouts: [clip("l", 0, 11)] };
  const targets = snapTargets(p, new Set(["top"]), ticks(9.5));
  assert.deepEqual(targets, [0, 8, 9.5, 11, 12].map(ticks));
  assert.equal(nearestSnap(ticks(8.1), targets, 50), ticks(8));
  assert.equal(nearestSnap(ticks(8.2), targets, 50), null);
  assert.deepEqual(snapDrag(p.clips[2], "right", ticks(2.9), targets, 50), { delta: ticks(3), at: ticks(8) });
  assert.deepEqual(snapDrag(p.clips[2], "move", ticks(6.4), targets, 50), { delta: ticks(6.5), at: ticks(9.5) });
  assert.deepEqual(snapDrag(p.clips[2], "left", ticks(1), targets, 50), { delta: ticks(1), at: null });
});
