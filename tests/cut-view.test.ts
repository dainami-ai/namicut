import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, timelineWords, wordCutRanges, type Clip, type Project } from "../packages/project-core/index";
import { extendWordSelection } from "../apps/desktop/renderer/timeline-view";
import { waveformHeight, waveformSpan } from "../apps/desktop/renderer/workspace-ui";

const s = (n: number) => Math.round(n * 1e6);
function talk(): Project {
  const p = createProject("Cut view");
  p.assets.push({ id: "cam", kind: "video", name: "cam.mp4", path: "cam.mp4", duration: ticks(20), width: 1920, height: 1080, hasAudio: true });
  const words = [["Gemini", 0.1, 0.5], ["has", 0.7, 0.9], ["been", 0.95, 1.2], ["blowing", 1.3, 1.8], ["up", 1.9, 2.2], ["cheaper", 2.6, 3.1]] as const;
  p.transcript = words.map(([text, a, b], i) => ({ id: "w" + i, assetId: "cam", text, start: s(a), end: s(b) })) as any;
  const clip = (id: string, start: number, inn: number, dur: number): Clip => ({ id, assetId: "cam", trackId: "camera", name: "cam", start: s(start), in: s(inn), duration: s(dur), rect: fullRect(), fit: "cover", volume: 1, muted: false });
  // Two pieces with a cut between "been" and "blowing": the source pause 1.2–1.3 s is split over the boundary.
  p.clips.push(clip("a", 0, 0, 1.25), clip("b", 1.25, 1.25, 10));
  return p;
}

test("shift-click on the word strip selects every word between, as the highlight shows", () => {
  const p = talk();
  const lane = [...timelineWords(p, "cam")];
  const key = (text: string) => lane.find(w => w.text === text)!;
  const ids = extendWordSelection(lane, [key("has").key], [key("up")]);
  assert.deepEqual(ids.map(k => lane.find(w => w.key === k)!.text).sort(), ["been", "blowing", "has", "up"].sort());
  assert.deepEqual(extendWordSelection(lane, [], [key("up")]), [key("up").key]);
});

test("one word cut removes the selected words and the pauses between them, across a clip boundary, in one step", () => {
  let p = talk();
  const lane = [...timelineWords(p, "cam")];
  const ids = lane.filter(w => ["has", "been", "blowing", "up"].includes(w.text)).map(w => w.key);
  assert.deepEqual(wordCutRanges(p, ids), [{ start: s(0.7), end: s(2.2) }], "no sliver is left at the clip boundary");
  const revision = p.revision;
  p = apply(p, { type: "cutWords", ids }, p.revision);
  assert.equal(p.revision, revision + 1);
  assert.deepEqual(timelineWords(p, "cam").map(w => w.text), ["Gemini", "cheaper"]);
  const cam = p.clips.filter(c => c.trackId === "camera").sort((a, b) => a.start - b.start);
  for (let i = 1; i < cam.length; i++) assert.equal(cam[i].start, cam[i - 1].start + cam[i - 1].duration, "no gap on the camera lane");
  const cut = p.removedMedia!.filter(r => !r.parentId).at(-1)!;
  assert.equal(cut.duration, s(1.5));
  p = apply(p, { type: "restoreMedia", id: cut.id }, p.revision);
  assert.deepEqual(timelineWords(p, "cam").map(w => w.text), ["Gemini", "has", "been", "blowing", "up", "cheaper"], "the cut comes back");
});

test("separate word picks with other speech between them stay separate cuts", () => {
  const p = talk();
  const lane = [...timelineWords(p, "cam")];
  const ids = lane.filter(w => ["has", "up"].includes(w.text)).map(w => w.key);
  assert.equal(wordCutRanges(p, ids).length, 2);
});

test("waveform columns always sample a peak when zoomed in, and quiet stays flat", () => {
  // 1000 peaks over 10 s, drawn 2000 px wide for 1 s: each 2 px column is less than one peak wide.
  for (let x = 0; x < 2000; x += 2) {
    const [from, to] = waveformSpan(x, 2000, 0, 1e6, 10e6, 1000);
    assert.ok(to > from, `column ${x} reads a peak`);
  }
  assert.equal(waveformHeight(0.01, 1, 20), 0, "room noise draws no bar");
  assert.equal(Math.round(waveformHeight(1, 1, 20)), 20, "the loudest peak fills the lane");
  assert.ok(waveformHeight(0.2, 1, 20) > 7, "normal speech is clearly visible");
});
