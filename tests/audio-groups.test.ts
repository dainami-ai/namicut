import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { exportAudio } from "../packages/motion/audio-mix";
import { createProject, type Project } from "../packages/project-core";
import { binary } from "../packages/project-core/store";

test("a film with too many sounds for one Windows command sounds the same", { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-mix-"));
  try {
    const ff = (...a: string[]) => execFileSync(binary("ffmpeg"), ["-v", "error", "-y", ...a]);
    ff("-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:r=48000:seed=3:a=0.2", "-ac", "1", path.join(dir, "mono.wav"));
    ff("-f", "lavfi", "-i", "aevalsrc=0.2*sin(440*2*PI*t)|0.1*sin(660*2*PI*t):s=44100:d=4", path.join(dir, "stereo.wav"));
    const p: Project = createProject("Many cuts");
    const track = p.tracks.find((t) => t.kind === "audio")!;
    for (const name of ["mono", "stereo"])
      p.assets.push({ id: name, name, path: name + ".wav", kind: "audio", duration: 4_000_000, hasAudio: true } as any);
    for (let i = 0; i < 60; i++)
      p.clips.push({ id: "c" + i, trackId: track.id, assetId: i % 3 ? "mono" : "stereo", start: 500_000 + i * 90_000, in: (i % 9) * 100_000,
        duration: 170_000, volume: 0.5 + (i % 4) / 8, speed: i % 7 ? 1 : 1.25, rect: { x: 0, y: 0, w: 1, h: 1 } } as any);
    const range = { start: 700_000, end: 5_200_000 };
    const pcm = (file: string) => { const raw = execFileSync(binary("ffmpeg"), ["-v", "error", "-i", file, "-f", "f32le", "-"], { maxBuffer: 1e8 }); return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)); };
    for (const channels of [1, 2]) {
      const one = path.join(dir, "one.wav"), many = path.join(dir, "many.wav");
      await exportAudio(p, dir, one, "wav", channels, undefined, undefined, range, Infinity);
      const a = pcm(one);
      assert.ok(a.some((v) => Math.abs(v) > 0.05));
      // Down to one clip in a group: a sped-up clip runs a few samples past its end, wherever the group is split.
      for (const limit of [1, 1500, 4000]) {
        await exportAudio(p, dir, many, "wav", channels, undefined, undefined, range, limit);
        const b = pcm(many);
        assert.equal(b.length, a.length);
        let worst = 0;
        for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
        assert.ok(worst < 1e-5, `largest difference ${worst} at ${channels} channels, groups of ${limit}`);
      }
    }
    assert.deepEqual((await readdir(dir)).filter((f) => f.includes(".group-")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
