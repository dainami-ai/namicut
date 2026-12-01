import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import { readScreenText } from "../apps/desktop/screen-text";

const helper = path.resolve("native/capture-macos/bin/nami-capture");

test("native OCR: the helper reads text in pictures and names files it can't read", { skip: !existsSync(helper) && "native helper not built (npm run build:native)" }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-ocr-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="100%" height="100%" fill="#111"/>
    <text x="60" y="110" font-family="Helvetica" font-size="48" fill="#eee">Set up my brand</text>
    <text x="60" y="220" font-family="Helvetica" font-size="40" fill="#eee">Hello 2027</text></svg>`;
  const png = path.join(dir, "a.png");
  await sharp(Buffer.from(svg)).png().toFile(png);
  const seen: number[] = [];
  const out = await readScreenText(helper, [png, path.join(dir, "missing.png")], (i) => seen.push(i), 15_000);
  assert.equal(out.length, 2);
  const lines = out[0].lines!.map((l) => l.text.toLowerCase());
  assert.ok(lines.some((l) => l.includes("set up my brand")), lines.join(" | "));
  assert.ok(lines.some((l) => l.includes("hello 2027")), lines.join(" | "));
  for (const l of out[0].lines!) {
    assert.ok(l.box.every((v) => v >= 0 && v <= 1), "boxes are fractions of the picture");
    assert.ok(l.conf > 0 && l.conf <= 1);
  }
  const top = out[0].lines!.find((l) => l.text.toLowerCase().includes("set up"))!;
  const bottom = out[0].lines!.find((l) => l.text.toLowerCase().includes("hello"))!;
  assert.ok(top.box[1] < bottom.box[1], "y grows downwards");
  assert.match(out[1].error!, /read/i);
  assert.deepEqual(seen.sort(), [0, 1]);
});

test("native OCR: fails fast when a stale helper does not answer", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-ocr-hang-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const fake = path.join(dir, "stale-helper.sh");
  // Simulates an old native helper that doesn't know `ocr` and waits without writing JSON lines.
  await fs.writeFile(fake, "#!/bin/sh\ncat >/dev/null\nsleep 30\n", { mode: 0o755 });
  const t0 = Date.now();
  const out = await readScreenText(fake, [path.join(dir, "a.png")], undefined, 300);
  const elapsed = Date.now() - t0;
  assert.equal(out.length, 1);
  assert.match(out[0].error ?? "", /timed out.*build:native/i);
  assert.ok(elapsed < 2500, `expected fast fail, took ${elapsed} ms`);
});
