import test from "node:test";
import { createHash } from "node:crypto";
import { loadGraphic } from "../packages/motion/portable-graphic";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { graphicDefault, withGraphicDefaults, graphicPreferences } from "../packages/motion/style-prefs";
import assert from "node:assert/strict";
import { apply, createProject, type Motion } from "../packages/project-core";
import { graphicMatches } from "../packages/project-core/graphic-matches";
import { PROJECT_METHODS, TOOL_METHODS, TOOLS, WRITE_METHODS } from "../packages/mcp/tools";

function fixture() {
  let p = createProject("Independent chapters");
  for (let i = 0; i < 8; i++) {
    const motion: Motion = {
      id: "m" + i, engine: "hyperframes/1", name: "Opener", revision: 1, duration: 2_000_000, source: "<div></div>",
      templateId: "open", templateVersion: i === 4 ? "2" : "1",
      parameters: { text: "Place " + i, style_position: i === 2 ? "high" : "low", style_color: "#111" },
      package: {
        id: "pkg" + i, sourceId: i === 3 ? "other" : "opening", entry: "index.html",
        originalRoot: "", originalEntry: "", scripts: {}, files: [{ path: "index.html", hash: "a".repeat(64), bytes: 90 }],
        variables: [
          { id: "text", type: "string" }, { id: "style_file", type: "image" },
          { id: "style_position", type: "enum", options: [{ value: "high" }, { value: "low" }] },
          { id: "style_color", type: "color" }, { id: "style_marker", type: "boolean", default: false },
        ],
      },
    };
    p = apply(p, { type: "motion", motion, start: i * motion.duration }, p.revision);
  }
  p.clips[5].needsSync = [{ at: 100, duration: 200, cutId: "cut" }];
  p.clips[6].rect.width = 0.8;
  p.clips[7].motionId = p.clips[0].motionId;
  return p;
}

test("graphic matches is read-only and a group edit preserves local content and manually excluded duplicates", () => {
  const method = TOOL_METHODS.editor_graphic_matches;
  assert.ok(TOOLS.some(t => t.name === "editor_graphic_matches") && PROJECT_METHODS.has(method) && !WRITE_METHODS.has(method));
  const p = fixture(), before = structuredClone(p);
  const { command, candidates } = graphicMatches(p, p.clips[0].id, { style_position: "high", style_marker: true });
  assert.deepEqual(command.clipIds, [0, 1, 7].map(i => p.clips[i].id));
  assert.equal(candidates.length, 8);
  assert.match(candidates[3].reason!, /source/);
  assert.deepEqual(p, before);
  const next = apply(p, { ...command, clipIds: command.clipIds.slice(0, 2) }, p.revision);
  assert.equal(next.revision, p.revision + 1);
  for (let i = 0; i < 2; i++) {
    const m = next.motions.find(m => m.id === next.clips[i].motionId)!;
    assert.deepEqual(m.parameters, { ...p.motions[i].parameters, style_marker: true, style_position: "high" });
  }
  assert.deepEqual(next.motions[0], p.motions[0]);
  assert.deepEqual(next.motions.slice(2, 8), p.motions.slice(2));
  assert.deepEqual(next.clips.slice(1), p.clips.slice(1));
  assert.deepEqual(p, before);
});

test("reject stale plans, content edits and invalid selections atomically", () => {
  const p = fixture(), clipId = p.clips[0].id;
  const { command } = graphicMatches(p, clipId, { style_color: "#aabbcc" });
  for (const clipIds of [[], [clipId, clipId], ...[2, 3, 4, 5, 6].map(i => [clipId, p.clips[i].id])])
    assert.throws(() => apply(p, { ...command, clipIds }, p.revision), /selection/);
  for (const [key, value] of Object.entries({ text: "new", style_file: "test.png", style_position: "unknown", style_marker: 1, style_color: "red" }))
    assert.throws(() => apply(p, { ...command, parameters: { [key]: value } }, p.revision), /unsupported/);
  const changed = apply(p, command, p.revision);
  assert.throws(() => apply(changed, command, changed.revision), /Check graphic matches again/);
  p.tracks.find(t => t.id === "motion")!.hidden = true;
  assert.throws(() => apply(p, command, p.revision), /Hidden/);
});

test("a saved default transfers just the approved switch between matching graphics on another project", () => {
  const a = fixture(), b = fixture();
  const request = { clipId: a.clips[2].id, revision: a.revision, keys: ["style_position"] };
  const graphic = graphicDefault(a, request);
  const target = b.motions[1];
  const applied = withGraphicDefaults(target, [graphic]);
  assert.deepEqual(applied.parameters, { ...target.parameters, style_position: "high" });
  assert.equal(target.parameters.style_position, "low");
  assert.equal(withGraphicDefaults(b.motions[4], [graphic]), b.motions[4]);
  assert.throws(() => graphicDefault(a, { ...request, keys: ["text"] }), /unsupported/);
  assert.throws(() => graphicDefault(a, { ...request, revision: 0 }), /current graphic/);
  assert.throws(() => withGraphicDefaults(target, [{ ...graphic, parameters: { style_file: "x.png" } }]), /unsupported/);
  target.package!.files[0].hash = "b".repeat(64);
  assert.equal(withGraphicDefaults(target, [graphic]), target);
});

test("21 placements copy the edited label and protect the opening, custom work and wrong sources", () => {
  let p = createProject("Chapters");
  const prototype = fixture().motions[0];
  for (let i = 0; i < 21; i++) {
    const motion = structuredClone(prototype);
    motion.id = "title" + i;
    motion.package!.id = "pkg" + i;
    motion.templateId = "private:pack-123:heading";
    motion.package!.variables.push({ id: "size", type: "number" });
    motion.graphicBase = { size: 64 };
    motion.parameters = { ...motion.parameters, size: 64, text: "Chapter " + i };
    p = apply(p, { type: "motion", motion, start: i * motion.duration }, p.revision);
  }
  const ids = p.clips.map(c => c.id);
  p = apply(p, { type: "motionUpdate", id: p.motions[1].id, clipId: ids[1], parameters: { size: 80 } }, p.revision);
  p.motions[3].parameters.size = 72;
  p.motions[5].templateId = "private:pack-123:result";
  p.motions[6].package!.files[0].hash = "c".repeat(64);
  p.clips[7].rect.y = .1;
  p.clips[8].needsSync = [{ cutId: "trim", at: 100, duration: 10 }];
  p.motions[9].templateVersion = "2";
  const { command, candidates } = graphicMatches(p, ids[1], { size: 80 }, [ids[0]]);
  const skipped = [0, 1, 3, 5, 6, 7, 8, 9];
  assert.equal(candidates[0].reason, "Excluded");
  assert.equal(candidates[1].reason, "Already applied");
  assert.deepEqual(command.clipIds, ids.filter((_, i) => !skipped.includes(i)));
  for (const i of skipped)
    assert.throws(() => apply(p, { ...command, clipIds: [...command.clipIds, ids[i]] }, p.revision), /selection/);
  for (const value of [true, -1, "80", Infinity, 2000])
    assert.throws(() => graphicMatches(p, ids[1], { size: value }), /unsupported/);
  const edited = apply(p, command, p.revision);
  assert.equal(edited.revision, p.revision + 1);
  assert.deepEqual(edited.clips, p.clips);
  edited.motions.forEach((m, i) => {
    if (skipped.includes(i)) assert.deepEqual(m, p.motions[i]);
    else assert.deepEqual(m.parameters, { ...p.motions[i].parameters, size: 80 });
  });
});

test("local defaults require the selected style, a fresh digest and approved keys, and can be forgotten", async t => {
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "graphic-pref-"));
  t.after(() => fs.rm(workspace, { recursive: true, force: true }));
  await fs.mkdir(path.join(workspace, ".nami-editor"));
  const p = fixture();
  const pin = { ref: { collectionId: "demo", itemId: "look", version: "1.0.0", digest: "d".repeat(64) },
    name: "Default", guide: "style.md", manifestHash: "d".repeat(64), path: "library-pins/" + "d".repeat(64), files: [] };
  p.library = { style: pin };
  const before = structuredClone(p);
  const read = () => graphicPreferences(workspace, pin);
  const request = { action: "remember" as const, userSaid: "Remember these settings next time", revision: p.revision, expectedDigest: (await read()).digest,
    clipId: p.clips[1].id, keys: ["style_position", "style_color"] };
  await assert.rejects(graphicPreferences(workspace, pin, { ...request, userSaid: "  " }, () => p), /Quote/);
  const save = () => graphicPreferences(workspace, pin, request, () => p);
  await assert.rejects(graphicPreferences(workspace, pin, { ...request, keys: ["text"] }, () => p), /unsupported/);
  const outcomes = await Promise.allSettled([save(), save()]);
  assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
  await assert.rejects(save(), /changed/);
  const saved = await read();
  const selected = await graphicPreferences(workspace, pin, { action: "read", clipId: request.clipId }, () => p);
  assert.ok("selectedSignature" in selected && selected.selectedSignature === saved.defaults[0].signature);
  assert.deepEqual(saved.defaults[0].parameters, { style_color: "#111", style_position: "low" });
  assert.doesNotMatch(JSON.stringify(saved), /Place |Independent chapters|pkg1|Remember these/);
  for (const delta of [{ version: "1.0.1" }, { digest: "e".repeat(64) }, { collectionId: "other" }])
    assert.deepEqual((await graphicPreferences(workspace, { ...pin, ref: { ...pin.ref, ...delta } })).defaults, []);
  const forget = { action: "forget" as const, userSaid: "Forget the saved style", revision: p.revision, signature: saved.defaults[0].signature, expectedDigest: saved.digest };
  const partial = await graphicPreferences(workspace, pin, { ...forget, keys: ["style_color"] }, () => p);
  assert.deepEqual(partial.defaults[0].parameters, { style_position: "low" });
  await assert.rejects(graphicPreferences(workspace, pin, forget, () => p), /changed/);
  await graphicPreferences(workspace, pin, { ...forget, expectedDigest: partial.digest }, () => p);
  assert.deepEqual((await read()).defaults, []);
  assert.deepEqual(p, before);
});

test("separate imports of one graphic with local art share its design, but changed art or markup stays separate", async t => {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), "graphic-assets-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  const digest = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
  const variables = [{ id: "style_size", type: "number", default: 40 }];
  const load = async (n: number, fill: string, title: string) => {
    const files = [];
    for (const [file, text] of Object.entries({
      "icon.svg": `<svg xmlns="http://www.w3.org/2000/svg"><circle fill="${fill}" r="5"/></svg>`,
      "index.html": `<html data-composition-variables='${JSON.stringify(variables)}'><body><main data-composition-id="main" data-width="1920" data-height="1080" data-duration="2"><img src="icon.svg">${title}</main></body></html>`,
    })) {
      await fs.writeFile(path.join(source, file), text);
      files.push({ path: file, hash: digest(text), bytes: Buffer.byteLength(text) });
    }
    await fs.writeFile(path.join(source, "graphic.json"), JSON.stringify({ schema: "namicut.graphic/1",
      id: "store", name: "Store", version: "1.0.0", engine: "hyperframes/1", entry: "index.html",
      width: 1920, height: 1080, duration: 2_000_000, variables, parameters: { style_size: 40 }, files }));
    const dest = path.join(root, "project-" + n);
    const motion = await loadGraphic(source, dest);
    const pkg = motion.package!;
    const entry = pkg.files.find(f => f.path === "index.html")!;
    const bytes = await fs.readFile(path.join(dest, "motion-sources", pkg.id, entry.path));
    assert.equal(digest(bytes), entry.hash);
    assert.ok(bytes.includes(pkg.id));
    return motion;
  };
  let p = createProject("Repeated interface");
  for (const [i, [fill, text]] of [["red", "Hello"], ["red", "Hello"], ["blue", "Hello"], ["red", "Changed"]].entries()) {
    const motion = await load(i, fill, text);
    p = apply(p, { type: "motion", motion, start: i * motion.duration }, p.revision);
  }
  const clipId = p.clips[0].id;
  const { command } = graphicMatches(p, clipId, { style_size: 44 });
  assert.deepEqual(command.clipIds, [clipId, p.clips[1].id]);
  const next = apply(p, command, p.revision);
  const pref = graphicDefault(next, { clipId, revision: next.revision, keys: ["style_size"] });
  assert.deepEqual(p.motions.map(m => withGraphicDefaults(m, [pref]).parameters.style_size), [44, 44, 40, 40]);
});
