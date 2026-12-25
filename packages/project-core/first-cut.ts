/**
 * Pure first-cut planner, transcript name-fix matcher, Page layout cue reader,
 * and Page report formatter (zero renderer or Electron dependencies).
 *
 * Editorial rules are soft defaults that the agent can override with a stated reason.
 * Technical safety constraints (never cut inside a word / glued audio, never mutate
 * source media, never add effects during first cut) always hold.
 */

import {
  DEFAULT_MAX_PAUSE_US,
  DEFAULT_PAUSE_POST_US,
  DEFAULT_PAUSE_PRE_US,
  findInteriorPauseCuts,
  findQuietRuns,
  localNoiseFloor,
  QUIET_MARGIN_DB,
  STRETCHED_WORD_US,
  measureTimingDrift,
  realWordEndUs,
  snapCutEnd,
  snapCutStart,
  subtractProtectedRanges,
  type AudioEnvelope,
  type BoundaryQuality,
  type TimingDrift,
} from "./measured-silence";
import type { Block } from "./page";

const SECOND = 1_000_000;

export type TranscriptWord = {
  id: string;
  text: string;
  start: number;
  end: number;
};

export type NameFixRule = {
  from: string;
  to: string;
  caseSensitive?: boolean;
  /** Skip replacing when the immediately preceding normalized word is in this list (e.g. "Nami Cloud"). */
  notAfter?: string[];
  note?: string;
};

/** Editable default transcript mishear fixes (wording only, timing unchanged). */
export const DEFAULT_NAME_FIXES: NameFixRule[] = [
  { from: "Klot", to: "Claude", note: "Common Whisper mishear for Claude" },
  { from: "clot", to: "Claude", note: "Common Whisper mishear for Claude" },
  {
    from: "Cloud",
    to: "Claude",
    caseSensitive: true,
    notAfter: ["nami", "r2", "b2", "google", "icloud", "the", "a", "my", "your", "our", "in", "on", "to"],
    note: "Capitalized Cloud -> Claude outside cloud-storage phrases",
  },
  { from: "Dynamic", to: "Dainami", caseSensitive: true, note: "Brand name Dainami" },
  { from: "Dainamic", to: "Dainami", note: "Brand name Dainami" },
  { from: "SKUs", to: "skills", caseSensitive: true, note: "Common mishear for skills" },
  { from: "Shopform", to: "short form", note: "Common mishear for short form" },
  { from: "pay-per-view", to: "paper view", note: "Common mishear for paper view" },
  { from: "Blatato", to: "Blotato", note: "Brand name Blotato" },
  { from: "Blottato", to: "Blotato", note: "Brand name Blotato" },
  { from: "Plotato", to: "Blotato", note: "Brand name Blotato" },
  { from: "Namy", to: "Nami", note: "Brand name Nami" },
];

export type FirstCutOptions = {
  /** Shrink interior pauses longer than this (default 800,000 us = 0.8 s). */
  maxPauseUs?: number;
  /** Target length for shrunk pauses (default 500,000 us = 0.5 s). */
  targetPauseUs?: number;
  /** Trim leading/trailing dead air before first hook word and after sign-off (default true). */
  trimHeadTail?: boolean;
  /** Keep the final take on repeated takes unless glued with a clean earlier take (default true). */
  keepFinalTake?: boolean;
  /** Apply editable transcript name fixes (default true). */
  fixNames?: boolean;
  /** Custom name-fix rules; replaces defaults when provided. */
  nameFixes?: NameFixRule[];
  /** Explicit per-word transcript fixes (always applied on top of rules). */
  wordFixes?: { id: string; text: string; reason?: string }[];
  /** Preserve intentional pauses and listening examples in source microseconds. */
  preserve?: { startUs: number; endUs: number }[];
  /** Agent-authored keeps in source microseconds; bypasses automatic take selection when set. */
  keeps?: { startUs: number; endUs: number }[];
  /** Hand-pinned cut ranges in source microseconds that replace overlapping auto cuts. */
  overrides?: { startUs: number; endUs: number; reason?: string }[];
  /** Stated reasons for overriding defaults (recorded in judgementCalls). */
  reasons?: Record<string, string>;
  /** Target section length when grouping cuts into one undo step per section (default 90 s). */
  sectionDurationUs?: number;
};

export type PlannedCut = {
  startUs: number;
  endUs: number;
  kind: "head" | "tail" | "retake" | "false-start" | "pause" | "pinned";
  startQuality: BoundaryQuality | "edge";
  endQuality: BoundaryQuality | "edge";
  beforeWord: string;
  afterWord: string;
  reason: string;
  /** Position of this cut join on the post-cut timeline (microseconds). */
  timelineAtUs: number;
};

export type SoftBoundary = {
  sourceStartUs: number;
  sourceEndUs: number;
  timelineAtUs: number;
  quality: "soft" | "pinned";
  beforeWord: string;
  afterWord: string;
  reason: string;
};

export type JudgementCall = {
  sourceUs: number;
  timelineAtUs: number;
  kind: string;
  summary: string;
};

export type PlannedNameFix = {
  wordId: string;
  from: string;
  to: string;
  startUs: number;
  reason: string;
};

export type PlannedSection = {
  index: number;
  label: string;
  sourceStartUs: number;
  sourceEndUs: number;
  cuts: PlannedCut[];
};

export type PageLayoutCue = {
  label: string;
  kind: "camera" | "screen" | "bubble";
  note: string;
};

export type FirstCutPlan = {
  beforeDurationUs: number;
  afterDurationUs: number;
  removedDurationUs: number;
  drift: TimingDrift | null;
  keeps: { startUs: number; endUs: number }[];
  cuts: PlannedCut[];
  gluedCount: number;
  softBoundaries: SoftBoundary[];
  judgementCalls: JudgementCall[];
  nameFixes: PlannedNameFix[];
  sections: PlannedSection[];
  protectedRanges: { startUs: number; endUs: number }[];
  layoutCues: PageLayoutCue[];
  defaultsUsed: {
    maxPauseUs: number;
    targetPauseUs: number;
    trimHeadTail: boolean;
    keepFinalTake: boolean;
    fixNames: boolean;
  };
};

type Clause = {
  words: TranscriptWord[];
  norm: string[];
  startUs: number;
  endUs: number;
  isTag: boolean;
  isMetaStumble: boolean;
};

const normToken = (s: string) => s.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9']+$/gi, "").replace(/’/g, "'");
const endsSentence = (s: string) => /[.?!]["'”’)\]]*$/.test(s.trim());
const endsComma = (s: string) => /[,;:\u2014\u2013-]["'”’)\]]*$/.test(s.trim());

const TAG_WORDS = new Set(["okay", "ok", "right", "alright", "yeah"]);
const META_STUMBLE_PHRASES = new Set([
  "oops",
  "whoops",
  "sorry",
  "wait",
  "wait oops",
  "uh wait",
  "um wait",
  "hold on",
  "let me redo",
  "let me redo that",
  "redo",
  "take two",
  "take three",
  "this is confusing",
  "that's confusing",
  "start over",
  "fuck",
  "shit",
  "damn",
  "uh",
  "um",
]);

function isTagClause(norm: string[]): boolean {
  return norm.length === 1 && TAG_WORDS.has(norm[0]);
}

function isMetaStumbleClause(norm: string[]): boolean {
  if (!norm.length) return false;
  const joined = norm.join(" ");
  if (norm.length <= 5 && META_STUMBLE_PHRASES.has(joined)) return true;
  // Also catch a clause that ends with an explicit meta-stumble ("...asking to generate graphic, this is confusing.")
  for (const suffix of ["this is confusing", "that's confusing", "let me redo", "let me redo that", "start over"]) {
    if (joined === suffix || joined.endsWith(" " + suffix)) return true;
  }
  if (norm.length <= 2 && norm.every((w) => w === "uh" || w === "um" || w === "oops" || w === "wait" || w === "fuck" || w === "shit")) {
    return true;
  }
  return false;
}

function makeClause(words: TranscriptWord[]): Clause {
  const norm = words.map((w) => normToken(w.text)).filter(Boolean);
  return {
    words,
    norm,
    startUs: words[0].start,
    endUs: words[words.length - 1].end,
    isTag: isTagClause(norm),
    isMetaStumble: isMetaStumbleClause(norm),
  };
}

/** Split comma-joined restarts like "So nothing ever will go, so nothing will ever..." */
function splitCommaRestarts(words: TranscriptWord[]): TranscriptWord[][] {
  if (words.length < 4) return [words];
  const norms = words.map((w) => normToken(w.text));
  for (let i = 1; i < words.length - 2; i++) {
    if (!endsComma(words[i].text)) continue;
    // Check if the opening of the prefix (or a recent clause start) repeats right after the comma,
    // allowing 1 short bridge word like "next" before the restart.
    const headA = norms.slice(0, Math.min(3, i + 1));
    for (let skip = 0; skip <= 1; skip++) {
      const restartAt = i + 1 + skip;
      if (restartAt + 1 >= words.length) continue;
      // Match against the start of this chunk OR any earlier 2-3 word start inside it.
      const matchPrefix =
        headA.length >= 2 &&
        norms[restartAt] === headA[0] &&
        norms[restartAt + 1] === headA[1];
      if (matchPrefix) {
        return [words.slice(0, restartAt), ...splitCommaRestarts(words.slice(restartAt))];
      }
      // Also catch mid-sentence restarts right after a comma ("...which is list. So somebody comments were, so somebody comments list").
      for (let start = 1; start < i; start++) {
        if (
          i - start <= 6 &&
          norms[restartAt] === norms[start] &&
          norms[restartAt + 1] === norms[start + 1] &&
          norms[start].length > 0
        ) {
          return [
            words.slice(0, start),
            words.slice(start, restartAt),
            ...splitCommaRestarts(words.slice(restartAt)),
          ].filter((g) => g.length > 0);
        }
      }
    }
  }
  return [words];
}

const LEADING_STUMBLE_WORDS = new Set(["oops", "whoops", "wait", "uh", "um", "sorry", "fuck", "shit"]);

/** Split a leading glued stumble ("Wait oops And just like that...") into [stumble, rest]. */
function splitLeadingStumbles(words: TranscriptWord[]): TranscriptWord[][] {
  if (words.length < 3) return [words];
  let k = 0;
  while (k < Math.min(2, words.length - 2) && LEADING_STUMBLE_WORDS.has(normToken(words[k].text))) {
    k++;
  }
  if (k > 0) return [words.slice(0, k), words.slice(k)];
  return [words];
}

function segmentClauses(words: TranscriptWord[], env?: AudioEnvelope, compareLibraryPolicy = false): Clause[] {
  if (!words.length) return [];
  const sorted = [...words].sort((a, b) => a.start - b.start);
  const rawChunks: TranscriptWord[][] = [];
  let cur: TranscriptWord[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    cur.push(w);
    const next = sorted[i + 1];
    if (!next) {
      rawChunks.push(cur);
      cur = [];
      continue;
    }
    const effectiveEnd = env ? realWordEndUs(env, w) : w.end;
    const gapUs = next.start - effectiveEnd;
    const restart = compareLibraryPolicy && cur.length === 1 && normToken(w.text) === "i" && normToken(next.text) === "i";
    if (endsSentence(w.text) || gapUs >= 700_000 || restart) {
      rawChunks.push(cur);
      cur = [];
    }
  }
  const clauses: Clause[] = [];
  for (const chunk of rawChunks) {
    for (const sub of splitCommaRestarts(chunk)) {
      for (const piece of splitLeadingStumbles(sub)) {
        if (piece.length) clauses.push(makeClause(piece));
      }
    }
  }
  return clauses;
}

function commonPrefixLen(a: string[], b: string[]): number {
  const lim = Math.min(a.length, b.length);
  let k = 0;
  while (k < lim && a[k] === b[k]) k++;
  return k;
}

// The loose retake detector can ignore a percent sign or an entire non-Latin
// word. Confirm the actual words before discarding a completed line.
function repeatsOpening(line: Clause, restart: Clause): boolean {
  const spoken = (w: TranscriptWord) => w.text.trim().toLowerCase().replace(/’/g, "'").replace(/[.,!?;:]+$/, "");
  return line.words.length <= restart.words.length
    && line.words.every((word, index) => spoken(word) === spoken(restart.words[index]));
}

function leadingOverlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const window = new Set(b.slice(0, a.length + 4));
  let hits = 0;
  for (const w of a) if (window.has(w)) hits++;
  return hits / a.length;
}

/** True when clause A is an earlier take or false start immediately redone by clause B. */
function isRetakePair(a: Clause, b: Clause): boolean {
  if (!a.norm.length || !b.norm.length) return false;
  if (a.isTag || b.isTag) return false;
  // Don't link clauses separated by a huge gap (unrelated sections).
  if (b.startUs - a.endUs > 5_000_000) return false;

  const pref = commonPrefixLen(a.norm, b.norm);
  if (pref >= 3) return true;
  if (pref >= 2) {
    if (a.norm.length <= 7) return true;
    if (leadingOverlap(a.norm, b.norm) >= 0.45) return true;
    // Two content words (>= 4 chars) shared in the opening 8 words of both clauses ("If there's any specific thing... style" vs "If there's a specific style...")
    const aHead = new Set(a.norm.slice(2, 10).filter((w) => w.length >= 4));
    let sharedContent = 0;
    for (const w of b.norm.slice(2, 10)) {
      if (aHead.has(w)) {
        sharedContent++;
        aHead.delete(w);
      }
    }
    if (sharedContent >= 2) return true;
  }
  // Handle single-word filler insertion at start of retake ("If there's any..." vs "So if there's...")
  if (a.norm.length >= 4 && b.norm.length >= 4) {
    if (commonPrefixLen(a.norm.slice(1), b.norm) >= 3) return true;
    if (commonPrefixLen(a.norm, b.norm.slice(1)) >= 3) return true;
  }
  return false;
}

function canSnapStart(env: AudioEnvelope | undefined, afterWord: TranscriptWord | undefined): BoundaryQuality | "edge" {
  if (!afterWord) return "edge";
  if (!env) return "clean";
  return snapCutStart(env, afterWord.end, afterWord.start).quality;
}

function canSnapEnd(env: AudioEnvelope | undefined, beforeWord: TranscriptWord | undefined): BoundaryQuality | "edge" {
  if (!beforeWord) return "edge";
  if (!env) return "clean";
  return snapCutEnd(env, beforeWord.start, beforeWord.end).quality;
}

/** Format integer microseconds as m:ss (or h:mm:ss) for human-readable report labels. */
export function formatClock(us: number): string {
  const totalSec = Math.max(0, Math.round(us / SECOND));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

/** Find transcript name mishears (editable defaults + explicit overrides). Never changes timing. */
export function findTranscriptNameFixes(
  words: TranscriptWord[],
  rules: NameFixRule[] = DEFAULT_NAME_FIXES,
  explicitFixes: { id: string; text: string; reason?: string }[] = [],
): PlannedNameFix[] {
  const sorted = [...words].sort((a, b) => a.start - b.start);
  const fixes = new Map<string, PlannedNameFix>();

  for (let i = 0; i < sorted.length; i++) {
    const w = sorted[i];
    const m = /^([^A-Za-z0-9]*)([A-Za-z0-9-]+)('s|’s)?([^A-Za-z0-9]*)$/.exec(w.text);
    if (!m) continue;
    const [, lead, core, poss = "", trail] = m;
    const prevNorm = i > 0 ? normToken(sorted[i - 1].text) : "";
    for (const rule of rules) {
      const matched = rule.caseSensitive
        ? core === rule.from
        : core.toLowerCase() === rule.from.toLowerCase();
      if (!matched) continue;
      if (rule.notAfter?.length && rule.notAfter.includes(prevNorm)) continue;
      const replacement = `${lead}${rule.to}${poss}${trail}`;
      if (replacement !== w.text) {
        fixes.set(w.id, {
          wordId: w.id,
          from: w.text,
          to: replacement,
          startUs: w.start,
          reason: rule.note || `Default name fix: ${rule.from} -> ${rule.to}`,
        });
      }
      break;
    }
  }

  for (const ex of explicitFixes) {
    const w = sorted.find((x) => x.id === ex.id);
    if (!w) continue;
    const next = ex.text.trim();
    if (!next || next === w.text) continue;
    fixes.set(w.id, {
      wordId: w.id,
      from: w.text,
      to: next,
      startUs: w.start,
      reason: ex.reason || "Explicit transcript fix",
    });
  }

  return [...fixes.values()].sort((a, b) => a.startUs - b.startUs);
}

/**
 * Read explicit talking vs screen-recording layout notes from the Page.
 * Only triggers on an explicit Layout column or explicit "Layout:" notes — never guesses
 * from B-roll notes and never enforces a fixed screen/talking percentage.
 */
export function extractPageLayoutCues(blocks: Block[] = []): PageLayoutCue[] {
  const cues: PageLayoutCue[] = [];
  const classify = (raw: string): PageLayoutCue["kind"] | null => {
    const s = raw.toLowerCase();
    if (!s.trim()) return null;
    if (/(corner|bubble|pip|picture[\s-]in[\s-]picture|screen\s*\+\s*cam|screen with cam)/i.test(s)) return "bubble";
    if (/(talking|camera|full[\s-]?screen cam|face only|cam only)/i.test(s)) return "camera";
    if (/(screen|demo|walkthrough)/i.test(s)) return "screen";
    return null;
  };
  for (const b of blocks) {
    if (b.type === "table" && b.rows?.length && b.header) {
      const header = b.rows[0].map((h) => h.trim().toLowerCase());
      const layoutCol = header.findIndex((h) => h === "layout" || h === "camera/screen" || h === "framing");
      if (layoutCol < 0) continue;
      const labelCol = header.findIndex((h) => h === "section" || h === "scene" || h === "#" || h === "part");
      let lastLabel = "";
      for (let r = 1; r < b.rows.length; r++) {
        const row = b.rows[r];
        if (labelCol >= 0 && row[labelCol]?.trim()) lastLabel = row[labelCol].trim();
        const note = (row[layoutCol] || "").trim();
        const kind = classify(note);
        if (kind) cues.push({ label: lastLabel || `Row ${r}`, kind, note });
      }
    } else if ((b.type === "text" || b.type === "callout") && b.text) {
      for (const line of b.text.split("\n")) {
        const m = /^\s*layout\s*:\s*(.+)$/i.exec(line);
        if (!m) continue;
        const kind = classify(m[1]);
        if (kind) cues.push({ label: "Page note", kind, note: m[1].trim() });
      }
    }
  }
  return cues;
}

function nearestWord(words: TranscriptWord[], timeUs: number, side: "before" | "after"): string {
  if (!words.length) return side === "before" ? "<start>" : "<end>";
  if (side === "before") {
    let best: TranscriptWord | null = null;
    for (const w of words) {
      if (w.start < timeUs) best = w;
      else break;
    }
    return best ? best.text : "<start>";
  }
  for (const w of words) {
    if (w.start >= timeUs - 30_000) return w.text;
  }
  return "<end>";
}

function groupCutsIntoSections(
  cuts: PlannedCut[],
  durationUs: number,
  sectionDurationUs: number,
): PlannedSection[] {
  if (!cuts.length) return [];
  const sections: PlannedSection[] = [];
  const step = Math.max(30 * SECOND, sectionDurationUs);
  let bucketStart = 0;
  let idx = 1;
  while (bucketStart < durationUs || cuts.some((c) => c.startUs >= bucketStart)) {
    const bucketEnd = Math.min(durationUs, bucketStart + step);
    const inBucket = cuts.filter((c) => c.startUs >= bucketStart && c.startUs < bucketEnd);
    if (inBucket.length) {
      sections.push({
        index: idx++,
        label: `Section ${sections.length + 1} (${formatClock(bucketStart)}–${formatClock(bucketEnd)})`,
        sourceStartUs: bucketStart,
        sourceEndUs: bucketEnd,
        cuts: inBucket,
      });
    }
    if (bucketEnd >= durationUs) break;
    bucketStart = bucketEnd;
  }
  // Catch any cut anchored right at durationUs.
  const trailing = cuts.filter((c) => c.startUs >= durationUs);
  if (trailing.length && sections.length) sections[sections.length - 1].cuts.push(...trailing);
  return sections;
}

/**
 * Plan a reversible, audio-measured first cut from transcript words + audio envelope.
 */
export function planFirstCut(input: {
  compareLibraryPolicy?: boolean;
  words: TranscriptWord[];
  durationUs: number;
  envelope?: AudioEnvelope;
  protectedRanges?: { startUs: number; endUs: number }[];
  pageBlocks?: Block[];
  options?: FirstCutOptions;
}): FirstCutPlan {
  const opts = input.options ?? {};
  const maxPauseUs = opts.maxPauseUs ?? DEFAULT_MAX_PAUSE_US;
  const targetPauseUs = opts.targetPauseUs ?? (DEFAULT_PAUSE_PRE_US + DEFAULT_PAUSE_POST_US);
  const prePadUs = Math.round(targetPauseUs * 0.56);
  const postPadUs = targetPauseUs - prePadUs;
  const trimHeadTail = opts.trimHeadTail ?? true;
  const keepFinalTake = opts.keepFinalTake ?? true;
  const fixNames = opts.fixNames ?? true;
  const sectionDurationUs = opts.sectionDurationUs ?? 90 * SECOND;

  const sortedWords = [...input.words].sort((a, b) => a.start - b.start);
  const env = input.envelope;
  const durationUs = Math.max(0, Math.round(input.durationUs));
  const protectedRanges = [...(input.protectedRanges ?? []), ...(opts.preserve ?? [])].filter((r) => r.endUs > r.startUs);
  const layoutCues = extractPageLayoutCues(input.pageBlocks);
  const drift = env && sortedWords.length >= 2 ? measureTimingDrift(env, sortedWords) : null;
  const nameFixes = fixNames
    ? findTranscriptNameFixes(sortedWords, opts.nameFixes ?? DEFAULT_NAME_FIXES, opts.wordFixes)
    : findTranscriptNameFixes(sortedWords, [], opts.wordFixes);

  const judgementCallsRaw: { sourceUs: number; kind: string; summary: string }[] = [];
  if (opts.reasons) {
    for (const [key, why] of Object.entries(opts.reasons)) {
      if (why.trim()) {
        judgementCallsRaw.push({
          sourceUs: 0,
          kind: "override",
          summary: `Overrode default ${key}: ${why.trim()}`,
        });
      }
    }
  }

  if (!sortedWords.length || durationUs === 0) {
    return {
      beforeDurationUs: durationUs,
      afterDurationUs: durationUs,
      removedDurationUs: 0,
      drift,
      keeps: durationUs ? [{ startUs: 0, endUs: durationUs }] : [],
      cuts: [],
      gluedCount: 0,
      softBoundaries: [],
      judgementCalls: judgementCallsRaw.map((j) => ({ ...j, timelineAtUs: 0 })),
      nameFixes,
      sections: [],
      protectedRanges,
      layoutCues,
      defaultsUsed: { maxPauseUs, targetPauseUs, trimHeadTail, keepFinalTake, fixNames },
    };
  }

  // Step 1: Determine kept spans (either explicit agent-authored keeps, or automatic clause selection).
  type RawKeep = {
    startUs: number;
    endUs: number;
    firstWord: TranscriptWord;
    lastWord: TranscriptWord;
    reasonAfter?: string;
    kindAfter?: "retake" | "false-start";
  };

  let keptSpans: RawKeep[] = [];
  let leadingDropKind: "retake" | "false-start" | null = null;
  let leadingDropReason = "";
  const manualKeeps = Boolean(opts.keeps && opts.keeps.length);

  if (manualKeeps) {
    const sortedKeeps = [...opts.keeps!].sort((a, b) => a.startUs - b.startUs);
    for (const k of sortedKeeps) {
      const inRange = sortedWords.filter((w) => w.end > k.startUs && w.start < k.endUs);
      const firstWord = inRange[0] ?? { id: "", text: "", start: k.startUs, end: Math.min(k.endUs, k.startUs + 250_000) };
      const lastWord = inRange[inRange.length - 1] ?? { id: "", text: "", start: Math.max(k.startUs, k.endUs - 250_000), end: k.endUs };
      keptSpans.push({
        startUs: k.startUs,
        endUs: env ? realWordEndUs(env, { start: lastWord.start, end: k.endUs }) : k.endUs,
        firstWord,
        lastWord,
      });
    }
  } else {
    const clauses = segmentClauses(sortedWords, env, input.compareLibraryPolicy);
    const keepFlag = new Array<boolean>(clauses.length).fill(true);
    const dropKind = new Array<"retake" | "false-start" | null>(clauses.length).fill(null);
    const dropReason = new Array<string>(clauses.length).fill("");

    // Mark standalone meta-stumbles ("oops", "this is confusing", "wait", swears).
    for (let i = 0; i < clauses.length; i++) {
      const first = clauses[i].words[0];
      const next = clauses[i + 1];
      // Only collapse a clause-initial "I … I" across a real pause. Repetition can be emphasis.
      if (input.compareLibraryPolicy && env && clauses[i].words.length === 1 && clauses[i].norm[0] === "i" && !endsSentence(first.text)
          && next?.norm[0] === "i" && next.norm.length > 1 && next.startUs - first.end <= 1_400_000) {
        const edge = snapCutEnd(env, next.startUs, next.words[0].end);
        if (edge.quality === "clean" && edge.timeUs >= first.end && edge.timeUs <= next.startUs) {
          keepFlag[i] = false;
          dropKind[i] = "false-start";
          dropReason[i] = "Removed repeated opening I";
        } else {
          judgementCallsRaw.push({ sourceUs: first.start, kind: "glued-kept",
            summary: "Kept repeated I because there was no clear pause between words." });
        }
      }
      if (clauses[i].isMetaStumble) {
        keepFlag[i] = false;
        dropKind[i] = "false-start";
        dropReason[i] = `Removed stumble "${clauses[i].words.map((w) => w.text).join(" ")}"`;
      }
    }

    // Group repeated takes (including chained retakes with an interleaved stumble).
    let i = 0;
    while (i < clauses.length) {
      if (clauses[i].isMetaStumble || clauses[i].isTag) {
        i++;
        continue;
      }
      const group: number[] = [i];
      let j = i + 1;
      while (j < clauses.length) {
        // Allow stepping over 1-2 standalone meta-stumbles or a tag inside a retake chain.
        let probe = j;
        while (probe < clauses.length && (clauses[probe].isMetaStumble || clauses[probe].isTag) && probe - j < 2) {
          probe++;
        }
        const previous = clauses[group[group.length - 1]];
        const candidate = clauses[probe];
        if (candidate && isRetakePair(previous, candidate)) {
          // A repeated opening can introduce two different facts. Keep complete
          // sentences unless the first is repeated or trails off into a tag.
          const lastWord = previous.words.at(-1)!.text;
          const trailingTag = TAG_WORDS.has(normToken(lastWord)) && endsComma(previous.words.at(-2)?.text ?? "");
          if (probe === j && endsSentence(lastWord) && !trailingTag && !repeatsOpening(previous, candidate)) {
            judgementCallsRaw.push({ sourceUs: previous.startUs, kind: "different-endings",
              summary: "Kept both lines because the same opening leads to different words." });
            break;
          }
          group.push(probe);
          j = probe + 1;
        } else {
          break;
        }
      }

      if (group.length >= 2) {
        const gFirst = group[0];
        const gLast = group[group.length - 1];
        // Choose which take in the group to keep.
        let chosen = keepFinalTake ? gLast : gFirst;
        const chosenClause = clauses[chosen];
        // A stretched transcript word can swallow the silence before a restart.
        // Recover only a long measured pause inside that word, close to the expected onset.
        if (env && keepFinalTake) {
          const prev = clauses[chosen - 1].words.at(-1)!;
          const first = chosenClause.words[0];
          if (prev.end - prev.start > STRETCHED_WORD_US && canSnapEnd(env, first) === "glued") {
            const floor = localNoiseFloor(env, first.start);
            const pause = findQuietRuns(env, prev.start + 120_000, first.start, floor + QUIET_MARGIN_DB, 500).at(-1);
            if (pause && pause.endUs <= first.start && first.start - pause.endUs <= STRETCHED_WORD_US) {
              chosenClause.words[0] = { ...first, start: pause.endUs };
              chosenClause.startUs = pause.endUs;
            }
          }
        }
        const chosenStartQ = canSnapEnd(env, chosenClause.words[0]);
        if (keepFinalTake && chosenStartQ === "glued") {
          // An earlier take may replace the final one only if it preserves every word.
          let earlierClean: number | null = null;
          for (let g = group.length - 2; g >= 0; g--) {
            const idx = group[g];
            const cand = clauses[idx];
            if (cand.words.length !== chosenClause.words.length || !repeatsOpening(cand, chosenClause)) continue;
            const afterCandQ = canSnapStart(env, cand.words[cand.words.length - 1]);
            const prevBeforeCand = idx > 0 ? clauses[idx - 1].words[clauses[idx - 1].words.length - 1] : undefined;
            const beforeCandQ = idx === gFirst ? "clean" : canSnapStart(env, prevBeforeCand);
            const nextAfterGroup = gLast + 1 < clauses.length ? clauses[gLast + 1].words[0] : undefined;
            const afterGroupQ = canSnapEnd(env, nextAfterGroup);
            if (afterCandQ !== "glued" && beforeCandQ !== "glued" && afterGroupQ !== "glued") {
              earlierClean = idx;
              break;
            }
          }
          if (earlierClean !== null) {
            chosen = earlierClean;
            judgementCallsRaw.push({
              sourceUs: clauses[earlierClean].startUs,
              kind: "earlier-clean-take",
              summary: `Kept earlier clean take ("${clauses[earlierClean].words.slice(0, 6).map((w) => w.text).join(" ")}…") because the final take was glued to a stumble.`,
            });
          } else {
            // No clean alternative — keep the glued predecessor with the final take instead of slicing speech!
            const gluedStart = Math.max(gFirst, chosen - 1);
            for (let k = gluedStart; k <= chosen; k++) keepFlag[k] = true;
            judgementCallsRaw.push({
              sourceUs: chosenClause.startUs,
              kind: "glued-kept",
              summary: `Kept stumble before "${chosenClause.words.slice(0, 5).map((w) => w.text).join(" ")}…" because the audio boundary is glued (no safe pause to cut).`,
            });
            // Drop any earlier takes strictly before gluedStart.
            for (let k = gFirst; k < gluedStart; k++) {
              keepFlag[k] = false;
              dropKind[k] = "retake";
              dropReason[k] = `Removed earlier take "${clauses[k].words.slice(0, 6).map((w) => w.text).join(" ")}…"`;
            }
            i = gLast + 1;
            continue;
          }
        }

        // Drop everything in [gFirst..gLast] except `chosen` (and isolated tags outside dropped takes).
        for (let k = gFirst; k <= gLast; k++) {
          if (k === chosen) {
            keepFlag[k] = true;
          } else {
            keepFlag[k] = false;
            dropKind[k] = clauses[k].isMetaStumble ? "false-start" : "retake";
            dropReason[k] =
              clauses[k].isMetaStumble
                ? `Removed stumble "${clauses[k].words.map((w) => w.text).join(" ")}"`
                : `Removed earlier take "${clauses[k].words.slice(0, 6).map((w) => w.text).join(" ")}…"`;
          }
        }
        i = gLast + 1;
      } else {
        i++;
      }
    }

    // Safety pass: never leave a dropped run whose cut boundary against a kept neighbour is glued!
    // If either side of a dropped run is glued, restore that dropped run and record a judgement call.
    let cIdx = 0;
    while (cIdx < clauses.length) {
      if (keepFlag[cIdx]) {
        cIdx++;
        continue;
      }
      let endIdx = cIdx;
      while (endIdx + 1 < clauses.length && !keepFlag[endIdx + 1]) endIdx++;
      const prevKept = cIdx > 0 ? clauses[cIdx - 1] : undefined;
      const nextKept = endIdx + 1 < clauses.length ? clauses[endIdx + 1] : undefined;
      const qStart = canSnapStart(env, prevKept?.words[prevKept.words.length - 1]);
      const qEnd = canSnapEnd(env, nextKept?.words[0]);
      if (qStart === "glued" || qEnd === "glued") {
        for (let k = cIdx; k <= endIdx; k++) keepFlag[k] = true;
        judgementCallsRaw.push({
          sourceUs: clauses[cIdx].startUs,
          kind: "glued-kept",
          summary: `Kept "${clauses[cIdx].words.slice(0, 6).map((w) => w.text).join(" ")}…" because cutting there would hit a glued audio boundary.`,
        });
      }
      cIdx = endIdx + 1;
    }

    // Merge consecutive kept clauses into contiguous kept spans.
    let span: RawKeep | null = null;
    for (let k = 0; k < clauses.length; k++) {
      if (!keepFlag[k]) {
        if (!keptSpans.length && !span) {
          leadingDropKind = leadingDropKind ?? dropKind[k] ?? "retake";
          leadingDropReason = leadingDropReason || dropReason[k] || "Removed leading retake or false start";
        }
        if (span) {
          span.kindAfter = dropKind[k] ?? "false-start";
          span.reasonAfter = dropReason[k] || "Removed false start or repeated take";
          keptSpans.push(span);
          span = null;
        }
        continue;
      }
      const cl = clauses[k];
      const firstWord = cl.words[0];
      const lastWord = cl.words[cl.words.length - 1];
      const realEnd = env ? realWordEndUs(env, lastWord) : lastWord.end;
      if (!span) {
        span = { startUs: firstWord.start, endUs: realEnd, firstWord, lastWord };
      } else {
        span.endUs = Math.max(span.endUs, realEnd);
        span.lastWord = lastWord;
      }
    }
    if (span) keptSpans.push(span);
  }

  if (!keptSpans.length) {
    // Never cut the entire video by mistake.
    const firstWord = sortedWords[0];
    const lastWord = sortedWords[sortedWords.length - 1];
    keptSpans = [{
      startUs: firstWord.start,
      endUs: env ? realWordEndUs(env, lastWord) : lastWord.end,
      firstWord,
      lastWord,
    }];
  }

  // Step 2: Turn gaps between keeps (+ head/tail) into audio-snapped cuts.
  type RawCut = Omit<PlannedCut, "timelineAtUs">;
  let rawCuts: RawCut[] = [];

  // Head cut: before first kept word (or includes any leading dropped retake/false start).
  if (trimHeadTail || leadingDropKind) {
    const first = keptSpans[0].firstWord;
    const headKind = leadingDropKind ?? "head";
    const headReason = leadingDropReason || "Trim leading dead air before hook";
    if (env) {
      const snapped = snapCutEnd(env, first.start, first.end);
      if (snapped.quality !== "glued" && snapped.timeUs >= 50_000) {
        rawCuts.push({
          startUs: 0,
          endUs: snapped.timeUs,
          kind: headKind,
          startQuality: "edge",
          endQuality: snapped.quality,
          beforeWord: "<start>",
          afterWord: first.text,
          reason: headReason,
        });
      }
    } else if (first.start >= 150_000) {
      rawCuts.push({
        startUs: 0,
        endUs: Math.max(0, first.start - 40_000),
        kind: headKind,
        startQuality: "edge",
        endQuality: "clean",
        beforeWord: "<start>",
        afterWord: first.text,
        reason: headReason,
      });
    }
  }

  // Interior take/false-start cuts between consecutive kept spans.
  for (let i = 0; i < keptSpans.length - 1; i++) {
    const left = keptSpans[i];
    const right = keptSpans[i + 1];
    const sEdge = env
      ? snapCutStart(env, left.lastWord.end, left.lastWord.start)
      : { timeUs: left.endUs + 30_000, quality: "clean" as const, floorDb: -60, marginDb: 5, shiftUs: 30_000 };
    const eEdge = env
      ? snapCutEnd(env, right.firstWord.start, right.firstWord.end)
      : { timeUs: Math.max(left.endUs, right.startUs - 30_000), quality: "clean" as const, floorDb: -60, marginDb: 5, shiftUs: -30_000 };
    if (eEdge.timeUs - sEdge.timeUs < 50_000) continue;
    rawCuts.push({
      startUs: sEdge.timeUs,
      endUs: eEdge.timeUs,
      kind: left.kindAfter ?? "retake",
      startQuality: sEdge.quality,
      endQuality: eEdge.quality,
      beforeWord: left.lastWord.text || nearestWord(sortedWords, sEdge.timeUs, "before"),
      afterWord: right.firstWord.text || nearestWord(sortedWords, eEdge.timeUs, "after"),
      reason: left.reasonAfter || "Removed repeated take or false start",
    });
  }

  // Tail cut: after last kept word.
  if (trimHeadTail) {
    const last = keptSpans[keptSpans.length - 1].lastWord;
    if (env) {
      const snapped = snapCutStart(env, last.end, last.start);
      if (snapped.quality !== "glued" && durationUs - snapped.timeUs >= 50_000) {
        rawCuts.push({
          startUs: snapped.timeUs,
          endUs: durationUs,
          kind: "tail",
          startQuality: snapped.quality,
          endQuality: "edge",
          beforeWord: last.text,
          afterWord: "<end>",
          reason: "Trim trailing dead air after sign-off",
        });
      }
    } else if (durationUs - last.end >= 150_000) {
      rawCuts.push({
        startUs: Math.min(durationUs, last.end + 40_000),
        endUs: durationUs,
        kind: "tail",
        startQuality: "clean",
        endQuality: "edge",
        beforeWord: last.text,
        afterWord: "<end>",
        reason: "Trim trailing dead air after sign-off",
      });
    }
  }

  // Hand-pinned overrides replace overlapping auto cuts (as in plan_hf.py).
  if (opts.overrides?.length) {
    for (const ov of opts.overrides) {
      if (ov.endUs - ov.startUs < 50_000) continue;
      rawCuts = rawCuts.filter((c) => c.endUs <= ov.startUs || c.startUs >= ov.endUs);
      rawCuts.push({
        startUs: Math.max(0, Math.round(ov.startUs)),
        endUs: Math.min(durationUs, Math.round(ov.endUs)),
        kind: "pinned",
        startQuality: "soft",
        endQuality: "soft",
        beforeWord: nearestWord(sortedWords, ov.startUs, "before"),
        afterWord: nearestWord(sortedWords, ov.endUs, "after"),
        reason: ov.reason || "Hand-pinned cut (listen first)",
      });
    }
  }

  // Step 3: Shrink interior pauses >= maxPauseUs inside each kept span to ~targetPauseUs.
  for (const span of keptSpans) {
    if (env) {
      for (const pc of findInteriorPauseCuts(env, span.startUs, span.endUs, { maxPauseUs, prePadUs, postPadUs })) {
        rawCuts.push({
          startUs: pc.startUs,
          endUs: pc.endUs,
          kind: "pause",
          startQuality: "clean",
          endQuality: "clean",
          beforeWord: nearestWord(sortedWords, pc.startUs, "before"),
          afterWord: nearestWord(sortedWords, pc.endUs, "after"),
          reason: `Shrank ${(pc.pauseUs / SECOND).toFixed(2)}s pause to ${(targetPauseUs / SECOND).toFixed(2)}s`,
        });
      }
    } else {
      // Fallback when no envelope is supplied: check word gaps.
      const spanWords = sortedWords.filter((w) => w.start >= span.startUs && w.end <= span.endUs);
      for (let i = 0; i < spanWords.length - 1; i++) {
        const gap = spanWords[i + 1].start - spanWords[i].end;
        if (gap >= maxPauseUs) {
          const cs = spanWords[i].end + prePadUs;
          const ce = spanWords[i + 1].start - postPadUs;
          if (ce - cs >= 50_000) {
            rawCuts.push({
              startUs: cs,
              endUs: ce,
              kind: "pause",
              startQuality: "clean",
              endQuality: "clean",
              beforeWord: spanWords[i].text,
              afterWord: spanWords[i + 1].text,
              reason: `Shrank ${(gap / SECOND).toFixed(2)}s pause to ${(targetPauseUs / SECOND).toFixed(2)}s`,
            });
          }
        }
      }
    }
  }

  // Step 4: Sort, merge adjacent/overlapping cuts (within 10 ms), and protect demo playback.
  rawCuts.sort((a, b) => a.startUs - b.startUs);
  const mergedCuts: RawCut[] = [];
  for (const c of rawCuts) {
    const last = mergedCuts[mergedCuts.length - 1];
    if (last && c.startUs <= last.endUs + 10_000) {
      if (c.endUs > last.endUs) {
        last.endUs = c.endUs;
        last.endQuality = c.endQuality;
        last.afterWord = c.afterWord;
      }
    } else {
      mergedCuts.push({ ...c });
    }
  }

  const protectedCuts = subtractProtectedRanges(mergedCuts, protectedRanges);
  if (protectedRanges.length && protectedCuts.length !== mergedCuts.length) {
    judgementCallsRaw.push({
      sourceUs: protectedRanges[0].startUs,
      kind: "protected-demo",
      summary: `Protected ${protectedRanges.length} intentional demo playback region(s) from silence trimming.`,
    });
  }

  // Step 5: Compute post-cut timeline positions for every cut, soft boundary & judgement call.
  const sourceToTimeline = (sourceUs: number): number => {
    let removed = 0;
    for (const c of protectedCuts) {
      if (c.endUs <= sourceUs) removed += c.endUs - c.startUs;
      else if (c.startUs < sourceUs) removed += sourceUs - c.startUs;
    }
    return Math.max(0, sourceUs - removed);
  };

  let removedSoFar = 0;
  const finalCuts: PlannedCut[] = protectedCuts.map((c) => {
    const timelineAtUs = Math.max(0, c.startUs - removedSoFar);
    removedSoFar += c.endUs - c.startUs;
    return { ...c, timelineAtUs };
  });

  const softBoundaries: SoftBoundary[] = finalCuts
    .filter((c) => c.kind === "pinned" || c.startQuality === "soft" || c.endQuality === "soft")
    .map((c) => ({
      sourceStartUs: c.startUs,
      sourceEndUs: c.endUs,
      timelineAtUs: c.timelineAtUs,
      quality: c.kind === "pinned" ? "pinned" : "soft",
      beforeWord: c.beforeWord,
      afterWord: c.afterWord,
      reason: c.reason,
    }));

  const gluedCount = finalCuts.filter((c) => c.startQuality === "glued" || c.endQuality === "glued").length;
  const judgementCalls: JudgementCall[] = judgementCallsRaw.map((j) => ({
    ...j,
    timelineAtUs: sourceToTimeline(j.sourceUs),
  }));

  const sections = groupCutsIntoSections(finalCuts, durationUs, sectionDurationUs);

  return {
    beforeDurationUs: durationUs,
    afterDurationUs: Math.max(0, durationUs - removedSoFar),
    removedDurationUs: removedSoFar,
    drift,
    keeps: keptSpans.map((k) => ({ startUs: k.startUs, endUs: k.endUs })),
    cuts: finalCuts,
    gluedCount,
    softBoundaries,
    judgementCalls,
    nameFixes,
    sections,
    protectedRanges,
    layoutCues,
    defaultsUsed: { maxPauseUs, targetPauseUs, trimHeadTail, keepFinalTake, fixNames },
  };
}

/** Recognizable marker heading used to update an existing First cut report cleanly on the Page. */
export const FIRST_CUT_REPORT_HEADING = "First cut report";

/**
 * Format a concise First cut report as schemaVersion-1-compatible Page blocks,
 * with clickable post-cut time links (`[▶ m:ss](time:<us>)`) for soft boundaries.
 */
export function formatFirstCutReportBlocks(
  plan: FirstCutPlan,
  opts?: { applied?: boolean; sectionsApplied?: number },
): Omit<Block, "id" | "by" | "agent" | "editedBy" | "updatedAt">[] {
  const preciseClock = (us: number) => {
    const ms = Math.round(us / 1000);
    return formatClock(Math.floor(ms / 1000) * SECOND) + "." + String(ms % 1000).padStart(3, "0");
  };
  const before = preciseClock(plan.beforeDurationUs);
  const after = preciseClock(plan.afterDurationUs);
  const saved = preciseClock(plan.removedDurationUs);
  const statusBits = [
    `**${before} → ${after}** (−${saved})`,
    `${plan.cuts.length} ${plan.cuts.length === 1 ? "cut" : "cuts"}`,
    plan.nameFixes.length ? `${plan.nameFixes.length} name ${plan.nameFixes.length === 1 ? "fix" : "fixes"}` : "",
    opts?.sectionsApplied ? `${opts.sectionsApplied} undo ${opts.sectionsApplied === 1 ? "step" : "steps"}` : "",
  ].filter(Boolean);
  const reviewNote = opts?.applied
    ? "No effects were added. Review before continuing."
    : "Plan preview — not applied yet. No effects will be added during first cut.";

  const blocks: Omit<Block, "id" | "by" | "agent" | "editedBy" | "updatedAt">[] = [
    { type: "heading", level: 2, text: FIRST_CUT_REPORT_HEADING },
    { type: "callout", icon: "✂", text: `${statusBits.join(" · ")}. ${reviewNote}` },
  ];

  if (plan.softBoundaries.length) {
    blocks.push({ type: "heading", level: 3, text: "Listen to these first" });
    blocks.push({
      type: "list",
      ordered: false,
      items: plan.softBoundaries.map(
        (b) =>
          `[▶ ${formatClock(b.timelineAtUs)}](time:${b.timelineAtUs}) (${b.quality}) …${b.beforeWord} ][ ${b.afterWord}… — ${b.reason}`,
      ),
    });
  }
  if (plan.cuts.length && !plan.softBoundaries.length) {
    const joins = plan.cuts.filter(c => c.startUs > 0 && c.endUs < plan.beforeDurationUs);
    if (joins.length) {
      blocks.push({ type: "heading", level: 3, text: "Check the joins" });
      blocks.push({ type: "list", ordered: false, items: joins.slice(0, 8).map(c =>
        `[▶ ${preciseClock(c.timelineAtUs)}](time:${c.timelineAtUs}) ${c.reason}`) });
    }
  }

  if (plan.judgementCalls.length) {
    blocks.push({ type: "heading", level: 3, text: "Judgement calls" });
    blocks.push({
      type: "list",
      ordered: false,
      items: plan.judgementCalls.map((j) =>
        j.sourceUs > 0
          ? `[▶ ${formatClock(j.timelineAtUs)}](time:${j.timelineAtUs}) ${j.summary}`
          : j.summary,
      ),
    });
  }

  return blocks;
}

/** One-click copyable agent instruction for running First cut on a project (like Start edit). */
export function firstCutInstruction(projectName: string, projectId: string): string {
  return [
    `Run a first cut on the NamiCut project "${projectName}" (projectId: ${projectId}).`,
    `1. Call editor_guide, then editor_open {id: "${projectId}"} and editor_state.`,
    `2. Call editor_first_cut {projectId: "${projectId}", action: "prepare"} to reuse existing words or transcribe locally. If transcribing, poll action: "status" with the returned assetId until ready. Use that assetId for plan and apply.`,
    `3. Call editor_first_cut {projectId: "${projectId}", action: "plan", assetId: <prepared assetId>, options: {fixNames: false}} to measure local audio silence, find dead air, false starts, repeated words and takes. Set options.preserve to intentional pause and demo ranges in source microseconds ({startUs, endUs}).`,
    `4. Review the plan (check any soft or glued boundaries and Page layout notes; adjust keeps/overrides or override defaults with a stated reason if needed until gluedCount is 0) and show me the summary.`,
    `5. Apply with editor_first_cut {projectId: "${projectId}", action: "apply", assetId: <prepared assetId>, options: <same reviewed options>, revision: <plan revision>, summary: "First cut"} so every section is one reversible undo step and the report (with clickable "listen to these first" times) is written onto the Page.`,
    `6. Save the returned change IDs for editor_history to undo specific sections. Stop here for my review — do not add effects, zooms, graphics or music yet.`,
  ].join("\n");
}
