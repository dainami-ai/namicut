import test from "node:test";
import assert from "node:assert/strict";
import { fit, fraction, nudge, parseTyped, snap } from "../apps/desktop/renderer/panel-values";

const padding = { min: 0, max: 0.25, step: 0.005 };
const speed = { min: 0.25, max: 4, step: 0.05, snaps: [0.5, 1, 1.5, 2] };

test("number rows clamp and round typed values to the step grid", () => {
  assert.equal(fit(0.0651, padding), 0.065);
  assert.equal(fit(0.4, padding), 0.25);
  assert.equal(fit(-1, padding), 0);
  assert.equal(fit(NaN, padding), 0);
  assert.equal(fit(1.234, speed), 1.25);
});

test("value boxes read what people type, with or without the unit", () => {
  assert.equal(parseTyped("6.5 %"), 6.5);
  assert.equal(parseTyped("2x"), 2);
  assert.equal(parseTyped("0,4 s"), 0.4);
  assert.equal(parseTyped("abc"), null);
});

test("arrow keys step once, shift steps ten times, never past the ends", () => {
  assert.equal(nudge(0.065, 1, false, padding), 0.07);
  assert.equal(nudge(0.065, -1, true, padding), 0.015);
  assert.equal(nudge(0.245, 1, true, padding), 0.25);
});

test("speed snaps to 0.5 / 1 / 1.5 / 2 when the slider passes close", () => {
  assert.equal(snap(1.04, speed), 1);
  assert.equal(snap(1.2, speed), 1.2);
});

test("the slider thumb stays inside the track at both ends", () => {
  assert.equal(fraction(0, padding), 0);
  assert.equal(fraction(0.25, padding), 1);
  assert.equal(fraction(9, padding), 1);
});
