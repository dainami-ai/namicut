import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, uid, type Asset, type Clip, type Project } from "../packages/project-core/index";
import { replaceTargets, speechMatch } from "../packages/project-core/replace-media";

const asset = (name: string, kind: Asset["kind"], seconds: number, linked = true): Asset => ({
  id: uid(), name, path: `linked/${name}`, kind, duration: ticks(seconds), hasAudio: kind === "audio",
  ...(linked ? { linked: { rootId: "workspace", relative: name, realPath: `/w/${name}`, size: 1, mtimeMs: 1, hash: createHash("sha256").update(name).digest("hex") } } : {}),
});
const piece = (a: Asset, trackId: string, start: number, length: number, linkId: string): Clip => ({
  id: uid(), trackId, name: a.name, assetId: a.id, start: ticks(start), in: ticks(start), duration: ticks(length),
  rect: fullRect(), fit: "contain", volume: 1, muted: false, linkId, crop: { x: 0.1, y: 0, width: 0.8, height: 1 },
});

/** Omnisend-shaped speaker: camera, cutout and voice cut into linked pieces. */
function speaker(): { p: Project; camera: Asset; cutout: Asset; voice: Asset } {
  const p = createProject();
  const camera = asset("talk3-2k.mp4", "video", 75), cutout = asset("talk2-matte.webm", "video", 75), voice = asset("talk3.m4a", "audio", 75);
  p.tracks.push({ id: "cutout", name: "Speaker cutout", kind: "video" });
  p.assets.push(camera, cutout, voice);
  p.takes.push({ id: "take", name: "Take", assetIds: [camera.id, cutout.id, voice.id] });
  for (const [i, [start, length]] of [[0, 2.8], [2.8, 2.8], [5.6, 7]].entries()) {
    const link = "link" + i;
    p.clips.push(piece(camera, "camera", start, length, link), piece(cutout, "cutout", start, length, link), piece(voice, "audio", start, length, link));
  }
  p.transcript = [{ id: "w1", assetId: voice.id, text: "Claude", start: 0, end: ticks(0.4) }, { id: "w2", assetId: voice.id, text: "made", start: ticks(0.5), end: ticks(0.8) }];
  p.captions = [{ id: "c1", assetId: voice.id, text: "Claude made", start: 0, duration: ticks(0.8), wordIds: ["w1", "w2"] }];
  return { p, camera, cutout, voice };
}

test("Replace source lists the linked files and swaps every piece in one step without touching cuts", () => {
  const { p, camera, cutout, voice } = speaker();
  const targets = replaceTargets(p, p.clips[3].id);
  assert.deepEqual(targets.map(t => [t.name, t.track, t.pieces, t.words]), [
    ["talk3-2k.mp4", "Camera", 3, 0], ["talk2-matte.webm", "Speaker cutout", 3, 0], ["talk3.m4a", "Audio", 3, 2]]);
  assert.equal(targets[0].needed, ticks(12.6));

  const next = [asset("talk4-2k.mp4", "video", 75.5), asset("talk4-matte.webm", "video", 75.5), asset("talk4.m4a", "audio", 75.5)];
  const before = structuredClone(p);
  const after = apply(p, { type: "replaceMedia", transcript: "carry", replacements: [
    { from: camera.id, asset: next[0] }, { from: cutout.id, asset: next[1] }, { from: voice.id, asset: next[2] }] }, p.revision);
  const swap = new Map([[camera.id, next[0].id], [cutout.id, next[1].id], [voice.id, next[2].id]]);
  // Only assetId changes on the 9 pieces.
  assert.deepEqual(after.clips, before.clips.map(c => ({ ...c, assetId: swap.get(c.assetId!) })));
  assert.equal(after.assets.length, 6);
  assert.ok(before.assets.every(a => after.assets.some(b => b.id === a.id)), "old records stay for undo");
  assert.deepEqual(after.transcript.map(w => [w.id, w.assetId]), [["w1", next[2].id], ["w2", next[2].id]]);
  assert.deepEqual([after.captions![0].assetId, after.captions![0].wordIds], [next[2].id, ["w1", "w2"]]);
  assert.deepEqual(after.takes[0].assetIds, next.map(a => a.id));
  assert.equal(after.assets.find(a => a.id === next[0].id)!.takeId, camera.takeId);
});

test("Replace source refuses the wrong kind or a too-short file, and can clear words for a new recording", () => {
  const { p, camera, voice } = speaker();
  assert.throws(() => apply(p, { type: "replaceMedia", transcript: "carry", replacements: [{ from: camera.id, asset: asset("talk.m4a", "audio", 80) }] }, p.revision), /is audio; talk3-2k.mp4 is video/);
  assert.throws(() => apply(p, { type: "replaceMedia", transcript: "carry", replacements: [{ from: camera.id, asset: asset("short.mp4", "video", 10) }] }, p.revision), /too short for 1 piece \(needs 12.60s, has 10.00s\)/);
  // Under one frame short (a re-export): the last pieces end that sliver early, linked pieces with them.
  const sliver = { ...asset("talk2-2k.mp4", "video", 12.6), duration: ticks(12.6) - 325 };
  const trimmed = apply(p, { type: "replaceMedia", transcript: "carry", replacements: [{ from: camera.id, asset: sliver }] }, p.revision);
  assert.deepEqual(trimmed.clips.filter(c => c.linkId === "link2").map(c => c.duration), [ticks(7) - 325, ticks(7) - 325, ticks(7) - 325]);
  assert.deepEqual(trimmed.clips.filter(c => c.linkId !== "link2").map(c => c.duration), p.clips.filter(c => c.linkId !== "link2").map(c => c.duration));
  const unused = asset("bed.mp3", "audio", 90); p.assets.push(unused);
  assert.throws(() => apply(p, { type: "replaceMedia", transcript: "carry", replacements: [{ from: unused.id, asset: asset("bed2.mp3", "audio", 90) }] }, p.revision), /not used on the timeline/);
  const fresh = asset("take5.m4a", "audio", 80);
  const cleared = apply(p, { type: "replaceMedia", transcript: "clear", replacements: [{ from: voice.id, asset: fresh }] }, p.revision);
  assert.equal(cleared.transcript.length, 0);
  assert.deepEqual([cleared.captions![0].text, cleared.captions![0].assetId, cleared.captions![0].wordIds], ["Claude made", undefined, undefined]);
});

test("speech check finds the same take, a shifted take and a different take", () => {
  let seed = 7; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const seconds = 60, bins = seconds * 80;                       // like the waveform cache: 80 bins a second
  const speech = Array.from({ length: bins }, (_, i) => (Math.sin(i / 9) > 0.2 ? 0.6 : 0.05) * (0.7 + rand() * 0.3));
  const other = Array.from({ length: bins }, (_, i) => (Math.sin(i / 13 + 1) > 0.1 ? 0.6 : 0.05) * (0.7 + rand() * 0.3));
  const shifted = [...Array(24).fill(0.02), ...speech].slice(0, bins);  // 24 bins = 300 ms later
  const d = ticks(seconds);
  assert.deepEqual(speechMatch(speech, d, speech, d), { score: 1, offset: 0, same: true });
  const late = speechMatch(speech, d, shifted, d);
  assert.equal(late.same, false); assert.ok(Math.abs(late.offset - 300_000) <= 20_000, String(late.offset));
  assert.equal(speechMatch(speech, d, other, d).same, false);
});
