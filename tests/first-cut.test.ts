import test from "node:test";
import assert from "node:assert/strict";
import { ENVELOPE_SAMPLE_RATE, computeRmsEnvelope } from "../packages/project-core/measured-silence";
import {
  DEFAULT_NAME_FIXES,
  planFirstCut,
  findTranscriptNameFixes,
  extractPageLayoutCues,
  formatFirstCutReportBlocks,
  firstCutInstruction,
} from "../packages/project-core/first-cut";
import { validatePage, emptyPage, type Block } from "../packages/project-core/page";

const S = 1_000_000;

type SpecWord = { text: string; startS: number; endS: number; db?: number };

/** Build synthetic words + matching PCM audio envelope with room floor at -50 dBFS. */
function makeFixture(
  durationS: number,
  spec: SpecWord[],
  extraAudio: { startS: number; endS: number; db: number }[] = [],
) {
  const n = Math.round(durationS * ENVELOPE_SAMPLE_RATE);
  const pcm = new Float32Array(n);
  const amp = (db: number) => Math.pow(10, db / 20) * Math.SQRT2;
  const segs = [
    ...spec.map((w) => ({ startS: w.startS, endS: w.endS, db: w.db ?? -18 })),
    ...extraAudio,
  ];
  const baseAmp = amp(-50);
  for (let i = 0; i < n; i++) {
    const t = i / ENVELOPE_SAMPLE_RATE;
    let a = baseAmp;
    for (const seg of segs) {
      if (t >= seg.startS && t < seg.endS) a = Math.max(a, amp(seg.db));
    }
    pcm[i] = a * Math.sin(2 * Math.PI * 440 * t);
  }
  const env = computeRmsEnvelope(pcm);
  const words = spec.map((w, idx) => ({
    id: `w${idx + 1}`,
    text: w.text,
    start: Math.round(w.startS * S),
    end: Math.round(w.endS * S),
  }));
  return { words, env, durationUs: Math.round(durationS * S) };
}

/** Helper to lay out a sequence of spoken phrases with controlled gaps. */
function layoutPhrases(
  startS: number,
  phrases: { words: string[]; gapAfterS: number; wordDurS?: number; gluedNext?: boolean }[],
): { spec: SpecWord[]; glue: { startS: number; endS: number; db: number }[] } {
  const spec: SpecWord[] = [];
  const glue: { startS: number; endS: number; db: number }[] = [];
  let t = startS;
  for (const p of phrases) {
    const d = p.wordDurS ?? 0.25;
    for (let i = 0; i < p.words.length; i++) {
      spec.push({ text: p.words[i], startS: t, endS: t + d });
      if (i < p.words.length - 1) glue.push({ startS: t + d, endS: t + d + 0.03, db: -20 });
      t += d + 0.03;
    }
    if (p.gluedNext) {
      glue.push({ startS: t - 0.03, endS: t + p.gapAfterS + 0.05, db: -18 });
    }
    t += p.gapAfterS;
  }
  return { spec, glue };
}

test("first cut: trims head and tail dead air and shrinks pauses > 0.8 s to ~0.5 s", () => {
  const { spec, glue } = layoutPhrases(2.0, [
    { words: ["Gemini", "Neon", "is", "fast."], gapAfterS: 1.8 },
    { words: ["Subscribe", "for", "more."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(8.0, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });

  assert.equal(plan.gluedCount, 0);
  // Head cut removes ~2.0 s before "Gemini"
  assert.ok(plan.cuts.some((c) => c.kind === "head" && c.startUs === 0 && c.endUs > 1.8 * S && c.endUs < 2.0 * S));
  // Interior 1.8 s pause shrinks by ~1.3 s (leaving ~0.5 s)
  const pauseCut = plan.cuts.find((c) => c.kind === "pause");
  assert.ok(pauseCut, "expected an interior pause cut");
  const removedPause = pauseCut.endUs - pauseCut.startUs;
  assert.ok(removedPause >= 1.15 * S && removedPause <= 1.45 * S, `removedPause=${removedPause}`);
  // Tail cut removes dead air after "more."
  assert.ok(plan.cuts.some((c) => c.kind === "tail" && c.endUs === durationUs));
  assert.ok(plan.afterDurationUs < plan.beforeDurationUs - 3 * S);
});

test("first cut: repeated take keeps final take by default", () => {
  const { spec, glue } = layoutPhrases(0.5, [
    { words: ["And", "just", "like", "that,", "you've", "got", "a", "working", "system,", "yeah."], gapAfterS: 0.45 },
    { words: ["And", "just", "like", "that,", "you've", "got", "a", "working", "personal", "brand."], gapAfterS: 0.4 },
    { words: ["See", "you", "soon."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(10.0, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });

  assert.equal(plan.gluedCount, 0);
  const retakeCut = plan.cuts.find((c) => c.kind === "retake");
  assert.ok(retakeCut, "expected repeated take cut");
  // The first take (starting ~0.5 s) should be cut; the second take ("personal brand.") stays kept.
  const secondTakeStart = words[10].start;
  assert.ok(retakeCut.endUs <= secondTakeStart + 20_000, "cut must end before final take starts");
  assert.ok(plan.keeps.some((k) => k.startUs <= secondTakeStart && k.endUs >= words[19].end - 50_000));
});

test("first cut: glued final take falls back to clean earlier take with a judgement call", () => {
  // Take 1 (clean on both sides), stumble ("uh wait") GLUED directly into Take 2.
  const { spec, glue } = layoutPhrases(0.8, [
    { words: ["Welcome", "back", "everyone."], gapAfterS: 0.45 },
    { words: ["And", "just", "like", "that,", "you've", "got", "a", "working", "system."], gapAfterS: 0.45 },
    { words: ["Wait", "oops"], gapAfterS: 0.0, gluedNext: true },
    { words: ["And", "just", "like", "that,", "you've", "got", "a", "working", "system."], gapAfterS: 0.45 },
    { words: ["Thanks", "for", "watching."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(12.0, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });

  assert.equal(plan.gluedCount, 0, "must never emit a glued cut");
  // Should keep Take 1 (words 3..11) and cut the glued stumble + Take 2 (words 12..22)!
  const take1Start = words[3].start;
  const take1End = words[11].end;
  assert.ok(
    plan.keeps.some((k) => k.startUs <= take1Start + 50_000 && k.endUs >= take1End - 50_000),
    "earlier clean take should be kept",
  );
  assert.ok(
    plan.judgementCalls.some((j) => /earlier|clean/i.test(j.summary)),
    `expected judgement call explaining earlier clean take, got: ${JSON.stringify(plan.judgementCalls)}`,
  );
});

test("first cut: never cuts on a glued boundary when no clean alternative exists (keeps stumble)", () => {
  // Single false start glued directly into the restart with zero audio dip.
  const { spec, glue } = layoutPhrases(0.6, [
    { words: ["So", "nothing", "ever", "will", "go,"], gapAfterS: 0.0, gluedNext: true },
    { words: ["so", "nothing", "will", "ever", "be", "posted."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(6.0, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });

  assert.equal(plan.gluedCount, 0);
  // No retake/false-start cut should slice between the glued clauses.
  assert.equal(plan.cuts.filter((c) => c.kind === "retake" || c.kind === "false-start").length, 0);
  assert.ok(
    plan.judgementCalls.some((j) => /glued|kept/i.test(j.summary)),
    `expected judgement call for kept glued stumble, got: ${JSON.stringify(plan.judgementCalls)}`,
  );
});

test("first cut: removes false starts and meta-stumbles, keeps isolated Okay? and non-retakes", () => {
  const { spec, glue } = layoutPhrases(0.5, [
    { words: ["It's", "going", "to,", "next"], gapAfterS: 0.35 },
    { words: ["it's", "going", "to", "ask", "you", "questions."], gapAfterS: 0.4 },
    { words: ["Okay?"], gapAfterS: 0.45 },
    { words: ["This", "is", "confusing."], gapAfterS: 0.45 },
    { words: ["Grab", "your", "API", "key", "from", "settings."], gapAfterS: 0.45 },
    { words: ["Once", "done,", "drop", "your", "API", "key", "in", "here."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(14.0, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });

  assert.equal(plan.gluedCount, 0);
  // False start "It's going to, next" removed
  assert.ok(plan.cuts.some((c) => c.startUs <= words[0].start + 100_000 && c.endUs >= words[3].end - 100_000));
  // Isolated "Okay?" kept
  const okayWord = words.find((w) => w.text === "Okay?")!;
  assert.ok(!plan.cuts.some((c) => c.startUs <= okayWord.start && c.endUs >= okayWord.end), "isolated Okay? must stay");
  // Meta-stumble "This is confusing." removed
  const confusingWord = words.find((w) => w.text === "confusing.")!;
  assert.ok(plan.cuts.some((c) => c.startUs <= confusingWord.start && c.endUs >= confusingWord.end), "meta-stumble should be cut");
  // Two non-retake sentences sharing "your API key" in the middle must both stay!
  const grabWord = words.find((w) => w.text === "Grab")!;
  const dropWord = words.find((w) => w.text === "drop")!;
  assert.ok(!plan.cuts.some((c) => c.startUs <= grabWord.start && c.endUs >= grabWord.end));
  assert.ok(!plan.cuts.some((c) => c.startUs <= dropWord.start && c.endUs >= dropWord.end));
});

test("first cut: protects intentional demo playback and respects soft-default overrides", () => {
  const { spec, glue } = layoutPhrases(0.5, [
    { words: ["Listen", "to", "this", "demo."], gapAfterS: 2.5 },
    { words: ["Pretty", "cool,", "right?"], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(7.0, spec, glue);
  // System audio demo plays during the 2.5 s mic silence (1.8 s to 3.8 s).
  const plan = planFirstCut({
    words,
    durationUs,
    envelope: env,
    protectedRanges: [{ startUs: 1.8 * S, endUs: 3.8 * S }],
    options: {
      maxPauseUs: 1_200_000,
      reasons: { maxPauseUs: "Keep slightly longer breathing room for tutorial pacing" },
    },
  });
  // No cut may overlap the protected demo playback [1.8s, 3.8s].
  assert.ok(plan.cuts.every((c) => c.endUs <= 1.8 * S || c.startUs >= 3.8 * S));
  assert.ok(plan.judgementCalls.some((j) => /breathing room/i.test(j.summary)));
});

test("first cut: transcript name fixes respect context, preserve punctuation and never alter timing", () => {
  const words = [
    { id: "1", text: "Open", start: 100, end: 200 },
    { id: "2", text: "Cloud", start: 200, end: 300 },
    { id: "3", text: "in", start: 300, end: 400 },
    { id: "4", text: "Nami", start: 400, end: 500 },
    { id: "5", text: "Cloud.", start: 500, end: 600 },
    { id: "6", text: "Dynamic", start: 600, end: 700 },
    { id: "7", text: "makes", start: 700, end: 800 },
    { id: "8", text: "dynamic", start: 800, end: 900 },
    { id: "9", text: "SKUs,", start: 900, end: 1000 },
    { id: "10", text: "and", start: 1000, end: 1100 },
    { id: "11", text: "Blatato's", start: 1100, end: 1200 },
  ];
  assert.ok(DEFAULT_NAME_FIXES.length >= 6);
  const fixes = findTranscriptNameFixes(words);
  const byId = Object.fromEntries(fixes.map((f) => [f.wordId, f.to]));
  assert.equal(byId["2"], "Claude");
  assert.equal(byId["5"], undefined, "Nami Cloud must NOT be rewritten to Nami Claude");
  assert.equal(byId["6"], "Dainami");
  assert.equal(byId["8"], undefined, "lowercase dynamic must stay dynamic");
  assert.equal(byId["9"], "skills,");
  assert.equal(byId["11"], "Blotato's");
});

test("first cut: Page layout cues stay empty unless Page explicitly specifies talking/screen layouts", () => {
  // Real-style script table with Section / Script / Brolls (no Layout column): leave layouts alone!
  const brollOnly: Block[] = [
    {
      id: "t1",
      type: "table",
      by: "user",
      updatedAt: "2026-12-01T00:00:00Z",
      header: true,
      rows: [
        ["Section", "Script", "Brolls"],
        ["Intro", "Hello world", "Screen recording of app"],
      ],
    },
  ];
  assert.deepEqual(extractPageLayoutCues(brollOnly), []);

  // Table with explicit Layout column: extracts cues with no fixed percentage.
  const withLayout: Block[] = [
    {
      id: "t2",
      type: "table",
      by: "user",
      updatedAt: "2026-12-01T00:00:00Z",
      header: true,
      rows: [
        ["Section", "Script", "Layout"],
        ["Intro", "Hello world", "Talking head"],
        ["Demo", "Watch this", "Screen recording with corner camera"],
      ],
    },
  ];
  const cues = extractPageLayoutCues(withLayout);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].kind, "camera");
  assert.equal(cues[1].kind, "bubble");
});

test("first cut: report blocks validate as schemaVersion 1 with clickable times and review stop", () => {
  const { spec, glue } = layoutPhrases(1.0, [
    { words: ["First", "take", "here."], gapAfterS: 0.35 },
    { words: ["First", "take", "here", "better."], gapAfterS: 0 },
  ]);
  // Make the gap between takes a soft dip (-42 dBFS vs -50 dBFS floor = +8 dB -> SOFT)
  const softGap = { startS: spec[2].endS, endS: spec[3].startS, db: -42 };
  const { words, env, durationUs } = makeFixture(6.0, spec, [...glue, softGap]);
  const plan = planFirstCut({ words, durationUs, envelope: env });
  assert.ok(plan.softBoundaries.length >= 1, "expected soft boundary");

  const reportBlocks = formatFirstCutReportBlocks(plan, { applied: true, sectionsApplied: 1 });
  const page = validatePage({
    ...emptyPage(),
    blocks: reportBlocks.map((b, i) => ({
      ...b,
      id: `r${i}`,
      by: "agent" as const,
      updatedAt: "2026-12-01T00:00:00Z",
    })) as Block[],
  });
  assert.equal(page.schemaVersion, 1, "report blocks must keep schemaVersion 1");
  const joined = JSON.stringify(reportBlocks);
  assert.match(joined, /time:\d+/, "soft boundaries must include clickable time links");
  assert.match(joined, /No effects/i, "report must state review stop (no effects added)");

  const instr = firstCutInstruction("My Video", "proj-123");
  assert.match(instr, /editor_first_cut/);
  assert.match(instr, /proj-123/);
  assert.match(instr, /stop/i);
});

test("first cut: a clean shorter take cannot replace unique words in a glued restart", () => {
  const { spec, glue } = layoutPhrases(0.8, [
    { words: ["This", "is", "the", "part."], gapAfterS: 0.45 },
    { words: ["Wait", "oops"], gapAfterS: 0, gluedNext: true },
    { words: ["This", "is", "the", "part", "you", "need."], gapAfterS: 0.45 },
    { words: ["See", "you", "soon."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(8, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });
  assert.ok(plan.judgementCalls.some(j => j.kind === "glued-kept"));
  assert.ok(!plan.cuts.some(c => c.startUs < words[11].end && c.endUs > words[10].start));
});

test("first cut: a clean take with the same word count cannot replace a correction", () => {
  const { spec, glue } = layoutPhrases(0.8, [
    { words: ["This", "costs", "five", "dollars."], gapAfterS: 0.45 },
    { words: ["Wait", "oops"], gapAfterS: 0, gluedNext: true },
    { words: ["This", "costs", "nine", "dollars."], gapAfterS: 0.45 },
    { words: ["See", "you", "soon."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(8, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });
  assert.ok(!plan.judgementCalls.some(j => j.kind === "earlier-clean-take"));
  assert.ok(plan.keeps.some(k => k.startUs <= words[6].start && k.endUs >= words[9].end));
});

test("first cut: remove a separated I restart, preserve emphasis and continuous speech", () => {
  for (const [word, continuous, remove] of [["I", false, true], ["I", true, false], ["very", false, false]] as const) {
    const { spec, glue } = layoutPhrases(0.8, [
      { words: [word], gapAfterS: 0.3, gluedNext: continuous },
      { words: [word, ...(word === "I" ? ["need", "this."] : ["important."])], gapAfterS: 0 },
    ]);
    const { words, env, durationUs } = makeFixture(4, spec, glue);
    const plan = planFirstCut({ words, durationUs, envelope: env, compareLibraryPolicy: true });
    assert.equal(plan.cuts.some(c => c.startUs < words[0].start && c.endUs >= words[0].end), remove);
    assert.ok(!plan.cuts.some(c => c.startUs < words[1].end && c.endUs > words[1].start));
    if (continuous) assert.ok(plan.judgementCalls.some(j => j.kind === "glued-kept"));
  }
});

test("first cut: measure a restart inside a stretched timestamp without rewriting words", () => {
  const { spec, glue } = layoutPhrases(0.8, [
    { words: ["Here", "is", "the", "result,"], gapAfterS: 1.35 },
    { words: ["Here", "is", "the", "result,", "including", "fees."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(7, spec, glue);
  const onset = words[4].start;
  words[3].end = words[4].start = onset + 650_000;
  words[4].end = onset + 700_000;
  words[5].start = words[4].end;
  words[5].end = onset + 750_000;
  words[6].start = words[5].end;
  const original = structuredClone(words);
  const plan = planFirstCut({ words, durationUs, envelope: env });
  assert.ok(plan.cuts.some(c => c.kind === "retake" && c.endUs < onset && c.endUs > onset - 100_000));
  assert.deepEqual(words, original);
});

test("first cut: a requested dramatic pause survives alongside protected demo playback", () => {
  const { spec, glue } = layoutPhrases(0.5, [
    { words: ["Ready?"], gapAfterS: 1.7 }, { words: ["Listen."], gapAfterS: 1.7 },
    { words: ["Now."], gapAfterS: 1.7 }, { words: ["Done."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(8, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env,
    options: { preserve: [{ startUs: words[0].end, endUs: words[1].start }] },
    protectedRanges: [{ startUs: words[1].end, endUs: words[2].start }] });
  const pauses = plan.cuts.filter(c => c.kind === "pause");
  assert.equal(pauses.length, 1);
  assert.ok(pauses[0].startUs >= words[2].end);
});

test("first cut: keep parallel sentences with distinct endings, collapse identical takes", () => {
  for (const [first, last] of [["expenses.", "expenses."], ["expenses.", "revenue."], ["10.", "10%."], ["收入.", "开支."]]) {
    const { spec, glue } = layoutPhrases(0.8, [
      { words: ["Here", "are", "our", first], gapAfterS: 0.4 },
      { words: ["Here", "are", "our", last], gapAfterS: 0 },
    ]);
    const { words, env, durationUs } = makeFixture(5, spec, glue);
    const plan = planFirstCut({ words, durationUs, envelope: env });
    assert.equal(plan.cuts.some(c => c.kind === "retake"), last === first);
    if (last !== first) assert.ok(plan.judgementCalls.some(j => j.kind === "different-endings"));
  }
});

test("first cut: keep a direction ending in right", () => {
  const { spec, glue } = layoutPhrases(0.8, [
    { words: ["At", "this", "junction", "turn", "right."], gapAfterS: 0.4 },
    { words: ["At", "this", "junction", "turn", "left."], gapAfterS: 0 },
  ]);
  const { words, env, durationUs } = makeFixture(5, spec, glue);
  const plan = planFirstCut({ words, durationUs, envelope: env });
  assert.ok(plan.keeps.some(k => k.startUs <= words[0].start && k.endUs >= words[9].end));
});
