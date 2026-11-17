import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { apply, createProject, ticks } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { activeCaption } from "../packages/project-core/captions";
import { renderCaptions } from "../packages/motion/caption-export";

for (const edited of [false, true]) for (const fps of [30, 60]) test(`${edited ? "Edited" : "Generated"} caption alpha matches preview at every ${fps} fps frame`, async () => {
  let p = createProject("Caption frame boundaries");
  p = apply(p, { type: "import", assets: [{ id: "voice", name: "voice", path: "voice.wav", hasAudio: true, kind: "audio", duration: ticks(2) }] }, p.revision);
  p = apply(p, { type: "canvas", value: { width: 320, height: 180, fps } }, p.revision);
  p = apply(p, { type: "transcript", assetId: "voice", words: [
    { id: "a", assetId: "voice", text: "Hello", start: ticks(.117), end: ticks(.401) },
    { id: "b", assetId: "voice", text: "there", start: ticks(.419), end: ticks(.61) },
    { id: "c", assetId: "voice", text: "again", start: ticks(.974), end: ticks(1.131) },
  ] }, p.revision);
  p = apply(p, { type: "captions" }, p.revision);
  // Exercise the same new word identities produced by Transcribe again.
  p = apply(p, { type: "transcript", assetId: "voice", words: p.transcript.map(w => ({
    ...w, id: "new-" + w.id, text: "New " + w.text,
  })) }, p.revision);
  assert(p.captions!.every(c => c.wordIds!.every(id => id.startsWith("new-"))));
  if (edited) {
    p = apply(p, { type: "caption", id: p.captions![0].id,
      value: { text: "Edited phrase", start: 0, duration: ticks(2) } }, p.revision);
    p.captions = [p.captions![0]];
    assert.equal(activeCaption(p, ticks(.8)), undefined);
  }
  const dir = await mkdtemp(path.join(tmpdir(), "nami-caption-timing-"));
  try {
    const file = await renderCaptions(p, dir);
    const alpha = execFileSync(binary("ffmpeg"), ["-v", "error", "-i", file,
      "-vf", "crop=320:60:0:120,alphaextract", "-f", "rawvideo", "-"], { maxBuffer: 5_000_000 });
    const frameSize = 320 * 60;
    assert.equal(alpha.length / frameSize, fps * 2);
    for (let frame = 0; frame < fps * 2; frame++) {
      const visible = alpha.subarray(frame * frameSize, (frame + 1) * frameSize).some(v => v > 0);
      assert.equal(visible, !!activeCaption(p, frame * 1e6 / fps), `frame ${frame}`);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
