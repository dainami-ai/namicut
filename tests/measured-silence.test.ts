import test from "node:test";
import assert from "node:assert/strict";
import {
  ENVELOPE_SAMPLE_RATE,
  computeRmsEnvelope,
  StreamingRmsEnvelope,
  localNoiseFloor,
  findQuietRuns,
  measureTimingDrift,
  realWordEndUs,
  snapCutStart,
  snapCutEnd,
  findInteriorPauseCuts,
  subtractProtectedRanges,
} from "../packages/project-core/measured-silence";

const S = 1_000_000;

/** Generate deterministic 16 kHz mono PCM from dBFS segments [{startS, endS, db}]. */
function synthPcm(durationS: number, baseDb: number, segments: { startS: number; endS: number; db: number }[]): Float32Array {
  const n = Math.round(durationS * ENVELOPE_SAMPLE_RATE);
  const out = new Float32Array(n);
  const ampOf = (db: number) => Math.pow(10, db / 20) * Math.SQRT2;
  const baseAmp = ampOf(baseDb);
  for (let i = 0; i < n; i++) {
    const t = i / ENVELOPE_SAMPLE_RATE;
    let amp = baseAmp;
    for (const seg of segments) {
      if (t >= seg.startS && t < seg.endS) amp = ampOf(seg.db);
    }
    // 440 Hz tone: RMS over any 20 ms window equals amp / sqrt(2) = 10^(db/20).
    out[i] = amp * Math.sin(2 * Math.PI * 440 * t);
  }
  return out;
}

test("measured silence: local noise floor adapts to loud vs quiet rooms", () => {
  // First 12 s: loud room floor at -44 dBFS with speech bursts at -18 dBFS.
  // Next 12 s: quiet room floor at -62 dBFS with speech bursts at -18 dBFS.
  const pcm = synthPcm(24, -44, [
    { startS: 1, endS: 3, db: -18 },
    { startS: 4, endS: 6, db: -18 },
    { startS: 12, endS: 24, db: -62 },
    { startS: 14, endS: 16, db: -18 },
    { startS: 18, endS: 20, db: -18 },
  ]);
  const env = computeRmsEnvelope(pcm);
  const loudFloor = localNoiseFloor(env, 3.5 * S);
  const quietFloor = localNoiseFloor(env, 17 * S);
  assert.ok(Math.abs(loudFloor - -44) < 1.5, `expected loud floor ~-44 dB, got ${loudFloor}`);
  assert.ok(Math.abs(quietFloor - -62) < 1.5, `expected quiet floor ~-62 dB, got ${quietFloor}`);
  // A fixed -54 dB line would miss the loud room's 1 s pause (3.0-4.0 s); local floor + 5 dB finds it.
  const runs = findQuietRuns(env, 2.5 * S, 4.5 * S, loudFloor + 5);
  assert.equal(runs.length, 1);
  assert.ok(runs[0].startUs >= 2.95 * S && runs[0].startUs <= 3.1 * S);
  assert.ok(runs[0].endUs >= 3.9 * S && runs[0].endUs <= 4.05 * S);
});

test("measured silence: snap classifies clean, soft and glued boundaries", () => {
  // Room floor -48 dBFS.
  // 1.0-2.0 speech (-18), 2.0-2.5 clean silence (-48), 2.5-3.5 speech (-18),
  // 3.5-3.8 soft dip (-41 = floor + 7 dB), 3.8-4.8 speech (-18),
  // 4.8-6.0 continuous speech (-18, glued at 5.2).
  const pcm = synthPcm(10, -48, [
    { startS: 1.0, endS: 2.0, db: -18 },
    { startS: 2.5, endS: 3.5, db: -18 },
    { startS: 3.5, endS: 3.8, db: -41 },
    { startS: 3.8, endS: 6.0, db: -18 },
  ]);
  const env = computeRmsEnvelope(pcm);

  const cleanStart = snapCutStart(env, 2.0 * S, 1.7 * S);
  assert.equal(cleanStart.quality, "clean");
  assert.ok(cleanStart.timeUs >= 2.0 * S && cleanStart.timeUs <= 2.1 * S, `clean start ${cleanStart.timeUs}`);

  const cleanEnd = snapCutEnd(env, 2.5 * S, 2.9 * S);
  assert.equal(cleanEnd.quality, "clean");
  assert.ok(cleanEnd.timeUs >= 2.4 * S && cleanEnd.timeUs <= 2.52 * S, `clean end ${cleanEnd.timeUs}`);

  const softStart = snapCutStart(env, 3.5 * S, 3.1 * S);
  assert.equal(softStart.quality, "soft");
  assert.ok(softStart.timeUs >= 3.5 * S && softStart.timeUs <= 3.65 * S);

  const softEnd = snapCutEnd(env, 3.8 * S, 4.2 * S);
  assert.equal(softEnd.quality, "soft");

  const gluedStart = snapCutStart(env, 5.2 * S, 4.9 * S);
  assert.equal(gluedStart.quality, "glued");

  const gluedEnd = snapCutEnd(env, 5.2 * S, 5.6 * S);
  assert.equal(gluedEnd.quality, "glued");
});

test("measured silence: compensates for early whisper starts and stretched sentence-final words", () => {
  // Real audio: word1 = 1.0-1.4 s, silence = 1.4-4.2 s, word2 = 4.2-4.8 s.
  // Whisper quirks:
  //   word1 stretched over silence: 1.0-3.5 s (2.5 s long!)
  //   word2 starts 250 ms early:    3.95-4.8 s
  const pcm = synthPcm(8, -50, [
    { startS: 1.0, endS: 1.4, db: -18 },
    { startS: 4.2, endS: 4.8, db: -18 },
  ]);
  const env = computeRmsEnvelope(pcm);

  // Stretched word1 should resolve real end near 1.4 s, not 3.5 s.
  const endUs = realWordEndUs(env, { start: 1.0 * S, end: 3.5 * S });
  assert.ok(endUs >= 1.38 * S && endUs <= 1.5 * S, `realWordEndUs=${endUs}`);

  const cs = snapCutStart(env, 3.5 * S, 1.0 * S);
  assert.equal(cs.quality, "clean");
  assert.ok(cs.timeUs >= 1.4 * S && cs.timeUs <= 1.55 * S, `snapped stretched start=${cs.timeUs}`);

  // Early word2 start at 3.95 s: silence continues until 4.2 s, so snapCutEnd lands near 4.16 s (no clip).
  const ce = snapCutEnd(env, 3.95 * S, 4.8 * S);
  assert.equal(ce.quality, "clean");
  assert.ok(ce.timeUs >= 4.1 * S && ce.timeUs <= 4.19 * S, `snapped early end=${ce.timeUs}`);

  // Genuinely long spoken word (1.1 s continuous speech) must NOT be cut early!
  const longSpeech = synthPcm(6, -50, [{ startS: 1.0, endS: 2.1, db: -18 }]);
  const longEnv = computeRmsEnvelope(longSpeech);
  const longEnd = realWordEndUs(longEnv, { start: 1.0 * S, end: 2.1 * S });
  assert.ok(longEnd >= 2.05 * S, `genuinely long word must not truncate: ${longEnd}`);
});

test("measured silence: measureTimingDrift detects systematic early starts", () => {
  // 4 speech bursts separated by 1.2 s silences, whisper word starts 200 ms early on every burst.
  const bursts = [
    { startS: 1.0, endS: 1.5 },
    { startS: 2.7, endS: 3.2 },
    { startS: 4.4, endS: 4.9 },
    { startS: 6.1, endS: 6.6 },
  ];
  const pcm = synthPcm(8, -50, bursts.map((b) => ({ ...b, db: -18 })));
  const env = computeRmsEnvelope(pcm);
  const words = bursts.map((b, i) => ({
    text: `word${i}`,
    start: Math.round((b.startS - 0.2) * S),
    end: Math.round(b.endS * S),
  }));
  const drift = measureTimingDrift(env, words);
  assert.equal(drift.onsetSamples, 3);
  assert.ok(Math.abs(drift.onsetMedianUs - 200_000) < 30_000, `expected onset drift ~+200ms, got ${drift.onsetMedianUs}`);
  assert.ok(Math.abs(drift.offsetMedianUs) < 40_000, `expected offset drift ~0ms, got ${drift.offsetMedianUs}`);
});

test("measured silence: interior pause shrinker collapses pauses >= 0.8 s to ~0.5 s and protects demo playback", () => {
  // Speech 0.5-1.5, pause 1.5-3.1 (1.6 s -> shrink to 0.5 s), speech 3.1-4.0,
  // pause 4.0-4.65 (0.65 s -> keep), speech 4.65-5.5,
  // pause 5.5-7.5 (2.0 s, demo sound active 5.8-7.0 -> protect).
  const pcm = synthPcm(8.5, -50, [
    { startS: 0.5, endS: 1.5, db: -18 },
    { startS: 3.1, endS: 4.0, db: -18 },
    { startS: 4.65, endS: 5.5, db: -18 },
    { startS: 7.5, endS: 8.0, db: -18 },
  ]);
  const env = computeRmsEnvelope(pcm);
  const cuts = findInteriorPauseCuts(env, 0.5 * S, 8.0 * S);
  assert.equal(cuts.length, 2);
  // First pause (1.6 s) shrinks to ~0.5 s => removes ~1.1 s.
  const removed1 = cuts[0].endUs - cuts[0].startUs;
  assert.ok(removed1 >= 1.0 * S && removed1 <= 1.2 * S, `removed1=${removed1}`);

  // Subtracting protected demo playback [5.8s, 7.0s] removes/clips the second pause cut.
  const safe = subtractProtectedRanges(cuts, [{ startUs: 5.8 * S, endUs: 7.0 * S }]);
  assert.ok(safe.every((c) => c.endUs <= 5.8 * S || c.startUs >= 7.0 * S), "cut must never overlap protected demo playback");
});

test("measured silence: streaming RMS envelope matches in-memory calculation across odd byte chunks", () => {
  const pcm = synthPcm(3.2, -48, [{ startS: 0.7, endS: 1.9, db: -16 }]);
  const int16 = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) int16[i] = Math.max(-32768, Math.min(32767, Math.round(pcm[i] * 32767)));
  const expected = computeRmsEnvelope(int16);
  const raw = Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength);
  const stream = new StreamingRmsEnvelope();
  const carry: { byte?: number } = {};
  for (let pos = 0; pos < raw.length; pos += 137) {
    stream.pushInt16Chunk(raw.subarray(pos, Math.min(raw.length, pos + 137)), carry);
  }
  const actual = stream.finish();
  assert.equal(actual.durationUs, expected.durationUs);
  assert.deepEqual(actual.db, expected.db);
});
