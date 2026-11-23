import test from "node:test";
import assert from "node:assert/strict";
import { stillFrame } from "../packages/motion/hyperframes-export";

// A page whose motion iframe reports whether anything can change; frames come from `pixels`.
const page = (canChange: boolean | Error) => {
  const main = {},
    motion = { evaluate: async () => { if (canChange instanceof Error) throw canChange; return canChange; } };
  return { mainFrame: () => main, frames: () => [main, motion] };
};
const run = async (canChange: boolean | Error, pixels: (frame: number) => string) => {
  const captured: number[] = [];
  const still = await stillFrame(page(canChange), 90, 30, 3, async (i) => {
    captured.push(i);
    return Buffer.from(pixels(i));
  });
  return { still: still?.toString() ?? null, captured };
};

test("A still layer is sampled every second through its last frame and captured once", async () => {
  const { still, captured } = await run(false, () => "same");
  assert.equal(still, "same");
  assert.deepEqual(captured, [0, 30, 60, 89]);
});

test("A layer that can move, or cannot be inspected, captures every frame", async () => {
  for (const answer of [true, new Error("frame detached")]) {
    const { still, captured } = await run(answer, () => "same");
    assert.equal(still, null);
    assert.deepEqual(captured, [0]);
  }
});

test("A layer that reports no motion but changes in any sample captures every frame", async () => {
  for (const changed of [30, 89]) {
    const { still } = await run(false, (i) => (i === changed ? "moved" : "same"));
    assert.equal(still, null, `change at frame ${changed} must be caught`);
  }
});
