import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, type Asset, type Command, type Project } from "../packages/project-core/index";
import { sameParts } from "../packages/project-core/same-parts";
import { planMoves, traceBlock, type CursorPoint } from "../apps/desktop/renderer/agent-moves";

// The window compares projects whose unchanged parts are the same objects.
const edit = (p: Project, c: Command) => sameParts(p, apply(p, c, p.revision));
function built() {
  const asset = (id: string, v: Partial<Asset>): Asset => ({ id, name: id, path: "media/" + id, kind: "video", duration: ticks(20), hasAudio: false, width: 1920, height: 1080, ...v });
  let p = edit(createProject("Moves"), { type: "import", takeId: "t1", assets: [asset("camera", { takeId: "t1", role: "camera" } as Partial<Asset>)] });
  p = edit(p, { type: "import", assets: [asset("extra", { duration: ticks(5) })] } as Command);
  return edit(p, { type: "overlayTrack", name: "Overlay" });
}
const main = (p: Project) => p.clips.filter((c) => c.assetId === "camera").sort((a, b) => a.start - b.start);
const overlay = (p: Project) => p.tracks.find((t) => t.name === "Overlay")!.id;
const insert = (p: Project, start: number, duration = 2) => edit(p, { type: "insert", assetId: "extra", trackId: overlay(p), start: ticks(start), in: 0, duration: ticks(duration) } as Command);

test("an added clip grows on its lane, and nothing else plays", () => {
  const p = built(), next = insert(p, 3), { acts, slides } = planMoves(p, next);
  assert.deepEqual(acts.map((a) => [a.kind, a.job, a.start, a.end, a.lane]), [["add", "B-roll", ticks(3), ticks(5), overlay(p)]]);
  assert.equal(slides.size, 0);
  assert.deepEqual(planMoves(next, next).acts, []);
});

test("a split is one slice between its halves, not a new clip", () => {
  const p = built(), c = main(p)[0], next = edit(p, { type: "split", id: c.id, at: c.start + ticks(6) });
  const { acts } = planMoves(p, next);
  assert.equal(acts.length, 1);
  assert.equal(acts[0].kind, "cut");
  assert.equal(acts[0].start, c.start + ticks(6));
  assert.equal(acts[0].gone, undefined);
  assert.deepEqual(acts[0].ids, main(next).map((x) => x.id));
});

test("cutting a part out slices, takes that part away, and carries what follows along", () => {
  let p = insert(built(), 12);
  const over = p.clips.find((c) => c.trackId === overlay(p))!;
  const next = edit(p, { type: "cutRange", start: ticks(4), end: ticks(6), ripple: true });
  const { acts, slides } = planMoves(p, next), cut = acts.find((a) => a.kind === "cut")!;
  assert.equal(cut.gone, ticks(2));
  assert.deepEqual(acts.map((a) => a.kind), ["cut"]);
  assert.equal(slides.get(cut.ids[1]), ticks(2), "the second half comes from where it was");
  assert.equal(slides.get(over.id), ticks(2), "a later overlay slides with it");
});

test("a removed clip, one moved clip, a trim and a new look each play as what they are", () => {
  const p = insert(built(), 3), id = p.clips.find((c) => c.trackId === overlay(p))!.id;
  const gone = planMoves(p, edit(p, { type: "remove", id })).acts;
  assert.deepEqual(gone.map((a) => [a.kind, a.ids[0], a.start]), [["remove", id, ticks(3)]]);
  const moved = planMoves(p, edit(p, { type: "patch", id, value: { start: ticks(8) } })).acts;
  assert.deepEqual(moved.map((a) => [a.kind, a.was, a.start]), [["move", ticks(3), ticks(8)]]);
  const trimmed = planMoves(p, edit(p, { type: "patch", id, value: { duration: ticks(1) } })).acts;
  assert.deepEqual(trimmed.map((a) => [a.kind, a.edge, a.gone]), [["trim", "end", ticks(1)]]);
  const look = planMoves(p, edit(p, { type: "patch", id, value: { rect: { x: 0.1, y: 0, width: 0.5, height: 0.5 } } })).acts;
  assert.deepEqual(look.map((a) => [a.kind, a.ids]), [["change", [id]]]);
});

test("new layouts and captions made all over again play as added, not as a pile of deletes", () => {
  const p = built(), caption = (id: string, i: number) => ({ id, text: "w" + i, start: ticks(i / 2), duration: ticks(0.4) });
  const old = { ...p, captions: Array.from({ length: 30 }, (_, i) => caption("old" + i, i)) } as unknown as Project;
  const next = { ...p, captions: Array.from({ length: 30 }, (_, i) => caption("new" + i, i)) } as unknown as Project;
  const { acts } = planMoves(old, next);
  assert.deepEqual([...new Set(acts.map((a) => a.kind + a.job))], ["addCaptions"]);
  assert.equal(acts.length, 30);
  const laid = edit(p, { type: "layoutAdd", layout: { start: 0, duration: ticks(4), kind: "camera" } } as Command);
  assert.deepEqual(planMoves(p, laid).acts.map((a) => [a.kind, a.job]), [["add", "Layout"]]);
});

test("overlapping batch animations keep cursor keyframes in time order", () => {
  for (const gap of [8, 96, 300]) {
    const path: CursorPoint[] = [];
    for (let i = 0; i < 60; i++) {
      const at = 200 + gap * i;
      traceBlock(path, { x: i, y: 0, at, press: true }, { x: i + 1, y: 0, at: at + 260 });
    }
    assert.ok(path.every((p, i) => !i || p.at > path[i - 1].at));
    assert.ok(path.every((p, i) => !p.press || p.at === 200 + i / 2 * gap));
    assert.equal(path.at(-1)?.at, 200 + 59 * gap + 260);
  }
});

test("a group moved together has cursor targets even without a ripple cut", () => {
  const p = insert(insert(insert(built(), 1), 4), 7);
  const clips = p.clips.map(c => c.trackId === overlay(p) ? { ...c, start: c.start + ticks(1) } : c);
  const moves = planMoves(p, { ...p, clips });
  assert.deepEqual(moves.acts.map(a => a.kind), ["move", "move", "move"]);
  assert.equal(moves.slides.size, 0);
});
