import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { declaredDuration, loadSourcePackage } from "../packages/motion/source-package";
import { apply, createProject, ticks, uid, type Motion, type Project } from "../packages/project-core/index";
import { template } from "../packages/motion/index";
import { bakedDuration, sceneLengthIssue, sceneLengthPlan } from "../packages/project-core/scene-length";

const scene = (seconds: number, name = "Bar"): Motion => ({
  ...template("clear-title"), id: uid(), name, duration: ticks(seconds), parameters: {},
  source: `<div data-composition-id="namicut-root" data-duration="${seconds}"><div data-composition-id="bar" data-duration="${seconds}"></div></div>`,
  package: { id: uid(), sourceId: "bar-source", entry: "compositions/bar.html", originalEntry: "/src/compositions/bar.html", originalRoot: "/src", variables: [], scripts: {}, files: [] },
});
const clipOf = (p: Project, motionId: string) => p.clips.find(c => c.motionId === motionId)!;
const template2 = { duration: ticks(2), adjustable: true };

test("Update source reads the file's declared length and bakes the wrapper at the chosen length", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-scene-length-")));
  try {
    const src = path.join(root, "source"), dest = path.join(root, "project");
    await fs.mkdir(path.join(src, "compositions"), { recursive: true }); await fs.mkdir(dest);
    await fs.writeFile(path.join(src, "compositions", "bar.html"), `<!doctype html><html><body><template><div data-composition-id="bar" data-width="100" data-height="100" data-duration="9"></div><script>window.__timelines.bar={seek(){}}</script></template></body></html>`);
    await fs.writeFile(path.join(src, "compositions", "plain.html"), `<!doctype html><html><body><div data-composition-id="plain" data-width="100" data-height="100" data-duration="3"></div></body></html>`);
    const mount = (s: number) => fs.writeFile(path.join(src, "index.html"), `<!doctype html><html><body><div data-composition-id="main" data-duration="${s}"><div data-composition-id="bar" data-composition-src="compositions/bar.html" data-start="0" data-duration="${s}"></div></div></body></html>`);
    const roots = [{ id: "source", name: "Source", path: src }], entry = path.join(src, "compositions", "bar.html");
    await mount(2);
    assert.deepEqual(await declaredDuration({ entry, projectRoot: src, roots }), { duration: ticks(2), adjustable: true });
    await mount(4);
    assert.deepEqual(await declaredDuration({ entry, projectRoot: src, roots }), { duration: ticks(4), adjustable: true });
    assert.deepEqual(await declaredDuration({ entry: path.join(src, "compositions", "plain.html"), projectRoot: src, roots }), { duration: ticks(3), adjustable: false });
    // Baked length is what the player clamps to; it must follow the length Update source chooses.
    const fromFile = await loadSourcePackage({ entry, projectRoot: src, destination: dest, roots });
    assert.equal(fromFile.duration, ticks(4)); assert.equal(bakedDuration(fromFile.source), ticks(4));
    const kept = await loadSourcePackage({ entry, projectRoot: src, destination: dest, roots, duration: ticks(2.5) });
    assert.equal(bakedDuration(kept.source), ticks(2.5));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test("a changed scene length always needs a choice; full-length clips follow the file, trims are kept", () => {
  let p = createProject();
  const full = scene(2, "Full"), trimmed = scene(2, "Trimmed"), other = scene(2, "Other");
  other.package = { ...other.package!, sourceId: "unrelated" };
  p = apply(p, { type: "motion", motion: full, start: 0 }, p.revision);
  p = apply(p, { type: "motion", motion: trimmed, start: ticks(10) }, p.revision);
  p = apply(p, { type: "patch", id: clipOf(p, trimmed.id).id, value: { in: ticks(0.5), duration: ticks(1) } }, p.revision);

  const same = sceneLengthPlan(p, full.id, template2);
  assert.equal(same.changed, false); assert.deepEqual(same.choices, ["file"]); assert.deepEqual(same.clips, []);

  const longer = sceneLengthPlan(p, full.id, { duration: ticks(4), adjustable: true });
  assert.equal(longer.changed, true); assert.deepEqual(longer.choices, ["file", "clip"]);
  assert.deepEqual(longer.clips.map(c => [c.name, c.to]), [["Full", ticks(4)]]);
  assert.deepEqual(longer.bake, { file: ticks(4), clip: ticks(2) });

  // Growth never pushes the next clip on the same track.
  p = apply(p, { type: "motion", motion: other, start: ticks(3) }, p.revision);
  const capped = sceneLengthPlan(p, full.id, { duration: ticks(4), adjustable: true });
  assert.deepEqual(capped.clips.map(c => [c.to, c.note]), [[ticks(3), "stops at the next clip on its track"]]);

  const shorter = sceneLengthPlan(p, full.id, { duration: ticks(1.2), adjustable: true });
  assert.deepEqual(shorter.clips.map(c => [c.name, c.to, c.note]), [["Full", ticks(1.2), undefined], ["Trimmed", ticks(0.7), "shortened to fit"]]);

  const tooShort = sceneLengthPlan(p, full.id, { duration: ticks(0.4), adjustable: true });
  assert.match(tooShort.blocked!, /Trimmed.*after the new 0\.4s end/); assert.deepEqual(tooShort.choices, ["clip"]);
  assert.deepEqual(sceneLengthPlan(p, full.id, { duration: ticks(0.4), adjustable: false }).choices, []);
  assert.deepEqual(sceneLengthPlan(p, full.id, { duration: ticks(4), adjustable: false }).choices, ["file"]);

  // Adopting is one command: every scene sharing the source and the listed clips change together.
  const next = apply(p, { type: "motionSourceUpdate", id: full.id, source: scene(4).source, package: full.package!,
    duration: ticks(4), clipDurations: Object.fromEntries(capped.clips.map(c => [c.id, c.to])) }, p.revision);
  assert.deepEqual(next.motions.filter(m => m.package?.sourceId === "bar-source").map(m => m.duration), [ticks(4), ticks(4)]);
  assert.equal(clipOf(next, full.id).duration, ticks(3));
  assert.deepEqual([clipOf(next, trimmed.id).in, clipOf(next, trimmed.id).duration], [ticks(0.5), ticks(1)]);
  assert.equal(next.motions.find(m => m.id === other.id)!.duration, ticks(2));
  assert.throws(() => apply(p, { type: "motionSourceUpdate", id: full.id, source: full.source, package: full.package!, clipDurations: { [clipOf(p, other.id).id]: ticks(1) } }, p.revision), /belong to the updated scene/);
});

test("scene length cannot change without re-baking, and damaged scenes are reported", () => {
  let p = createProject();
  const file = scene(2), inline = { ...template("clear-title"), id: uid() };
  p = apply(p, { type: "motion", motion: file, start: 0 }, p.revision);
  p = apply(p, { type: "motion", motion: inline, start: ticks(10) }, p.revision);
  assert.throws(() => apply(p, { type: "motionUpdate", id: file.id, duration: ticks(4) }, p.revision), /Use Update source/);
  assert.equal(apply(p, { type: "motionUpdate", id: inline.id, duration: ticks(60) }, p.revision).motions[1].duration, ticks(60));
  assert.equal(sceneLengthIssue(p, clipOf(p, file.id).id), undefined);

  // Projects saved before this fix can already be in this state (Omnisend Paper canvas: 56.5 s baked, 75.1 s used).
  const damaged = structuredClone(p);
  damaged.motions[0].duration = ticks(4); clipOf(damaged, file.id).duration = ticks(4);
  assert.match(sceneLengthIssue(damaged, clipOf(damaged, file.id).id)!, /This scene is 2s long and this clip plays 4s/);
  // Held on purpose: the same source changes nothing, and a new length keeps the clip where it is.
  assert.equal(sceneLengthPlan(damaged, file.id, { duration: ticks(2), adjustable: false }).changed, false);
  const plan = sceneLengthPlan(damaged, file.id, { duration: ticks(3), adjustable: false });
  assert.deepEqual([plan.changed, plan.clips], [true, []]);
  const updated = apply(damaged, { type: "motionSourceUpdate", id: file.id, source: damaged.motions[0].source.replace('namicut-root" data-duration="2"', 'namicut-root" data-duration="3"'),
    package: damaged.motions[0].package!, duration: ticks(3), clipDurations: {} }, damaged.revision);
  assert.deepEqual([updated.motions[0].duration, clipOf(updated, file.id).duration], [ticks(4), ticks(4)]);
  // Sub-millisecond rounding in the baked wrapper is not a freeze.
  damaged.motions[0].source = damaged.motions[0].source.replace('namicut-root" data-duration="2"', 'namicut-root" data-duration="3.9995"');
  assert.equal(sceneLengthIssue(damaged, clipOf(damaged, file.id).id), undefined);
});
