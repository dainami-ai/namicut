/**
 * The recording index: what is on screen and what is said in a source file, sampled on this Mac.
 * Stored per asset in the project's `.cache/materials-index/<assetId>/` (disposable, rebuilt when missing).
 * Everything here is pure, so the search can be tested without media.
 */
export const INDEX_VERSION = 2 as const;

export type IndexLine = { text: string; box: [number, number, number, number]; conf: number };
export type IndexFrame = {
  /** Source time in microseconds. */
  t: number;
  /** Thumbnail file name inside the index's `thumbs` folder. */
  thumb: string;
  /** Index of an earlier frame that looked the same; its text is reused. */
  same?: number;
  lines?: IndexLine[];
};
export type SourceIndex = {
  version: typeof INDEX_VERSION;
  assetId: string;
  name: string;
  duration: number;
  fingerprint: { size: number; mtimeMs: number };
  /** Folder (inside materials-index/) holding this build's thumbnails. */
  thumbs: string;
  frames: IndexFrame[];
  /** Spoken words with source times in microseconds. */
  speech: { start: number; end: number; text: string }[];
  /** Why there is no speech, e.g. "No sound in this file". */
  speechNote?: string;
  /** Milliseconds spent on each step. */
  timing: { frames: number; ocr: number; speech: number; total: number };
  builtAt: string;
};
export type SearchHit = {
  assetId: string;
  name: string;
  start: number;
  end: number;
  score: number;
  via: "screen" | "speech";
  text: string;
  /** Index of the frame whose thumbnail shows this moment. */
  frame: number;
};

export function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/** Optimal string alignment distance (a swap of two letters counts as one edit), capped at 2. */
function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
/** 1 = same word, 0.85 = one OCR slip in a word of 5+ letters, 0 = different. */
function wordMatch(q: string, w: string) {
  if (q === w) return 1;
  if (q.length >= 5 && w.length >= 4 && distance(q, w) <= 1) return 0.85;
  return 0;
}
/** Best place the query words appear in order, next to each other: {at, quality}. */
function phrase(q: string[], words: string[]) {
  let best: { at: number; quality: number } | null = null;
  for (let i = 0; i + q.length <= words.length; i++) {
    let quality = 1;
    for (let k = 0; k < q.length && quality > 0; k++) quality = Math.min(quality, wordMatch(q[k], words[i + k]));
    if (quality > (best?.quality ?? 0)) best = { at: i, quality };
    if (quality === 1) break;
  }
  return best;
}
/** Share of the query words found anywhere in `words`. */
function share(q: string[], words: string[]) {
  let found = 0;
  for (const w of new Set(q)) if (words.some((x) => wordMatch(w, x))) found++;
  return found / new Set(q).size;
}
/**
 * Scores one line of text: the whole line = 1; inside a longer line = 0.6–1 (longer lines score less);
 * OCR slips cost 15 %; most words but not in order = up to 0.5.
 */
export function scoreLine(q: string[], text: string) {
  const words = normalize(text);
  if (!q.length || !words.length) return 0;
  const p = phrase(q, words);
  if (p) return p.quality * (words.length === q.length ? 1 : 0.6 + (0.4 * q.length) / words.length);
  const s = share(q, words);
  return s >= 0.6 ? 0.5 * s : 0;
}

const MIN_SCORE = 0.3;
/** Searches on-screen text and speech of several files. Returns time ranges, best first. */
export function searchIndexes(indexes: SourceIndex[], query: string, opts: { limit?: number; assetIds?: string[] } = {}): SearchHit[] {
  const q = normalize(query);
  if (!q.length) return [];
  const hits: SearchHit[] = [];
  for (const idx of indexes) {
    if (opts.assetIds && !opts.assetIds.includes(idx.assetId)) continue;
    hits.push(...screenHits(idx, q), ...speechHits(idx, q));
  }
  hits.sort((a, b) => b.score - a.score || a.start - b.start || a.assetId.localeCompare(b.assetId));
  return hits.slice(0, Math.max(1, Math.min(50, opts.limit ?? 10)));
}

function linesOf(idx: SourceIndex, i: number, depth = 0): IndexLine[] {
  const f = idx.frames[i];
  if (f.same !== undefined && f.same < i && depth < 50) return linesOf(idx, f.same, depth + 1);
  return f.lines ?? [];
}
function screenHits(idx: SourceIndex, q: string[]): SearchHit[] {
  const n = idx.frames.length;
  // Best line per frame. "line" = the line is just the query; "inside" = the query inside a longer line
  // (window titles, menus, paragraphs) or most of its words.
  const best = idx.frames.map((_, i) => {
    let top = { score: 0, kind: "", text: "" };
    for (const l of linesOf(idx, i)) {
      const score = scoreLine(q, l.text);
      if (score > top.score) top = { score, kind: normalize(l.text).length === q.length && score >= 0.85 ? "line" : "inside", text: l.text };
    }
    return top;
  });
  // In a long recording, a match that sits inside other text in most frames is window chrome (a title
  // bar that says it all along): it counts half, so the moment the words really appear ranks first.
  const inside = best.filter((b) => b.kind === "inside" && b.score >= MIN_SCORE).length;
  const chrome = n >= 30 && inside > 0.4 * n;
  const scored = best.map((b) => ({ ...b, score: b.kind === "inside" && chrome ? b.score * 0.5 : b.score }));
  const hits: SearchHit[] = [];
  for (let i = 0; i < n; ) {
    if (scored[i].score < MIN_SCORE) { i++; continue; }
    let j = i, score = scored[i].score;
    while (j + 1 < n && scored[j + 1].score >= MIN_SCORE && scored[j + 1].kind === scored[i].kind) score = Math.max(score, scored[++j].score);
    hits.push({
      assetId: idx.assetId, name: idx.name, start: idx.frames[i].t, end: j + 1 < n ? idx.frames[j + 1].t : idx.duration,
      score: round(score), via: "screen", text: scored[i].text, frame: i,
    });
    i = j + 1;
  }
  return hits;
}
function frameAt(idx: SourceIndex, t: number) {
  let k = 0;
  for (let i = 0; i < idx.frames.length; i++) if (idx.frames[i].t <= t) k = i;
  return k;
}
function speechHits(idx: SourceIndex, q: string[]): SearchHit[] {
  const tokens: { word: string; w: number }[] = [];
  idx.speech.forEach((s, w) => normalize(s.text).forEach((word) => tokens.push({ word, w })));
  if (!tokens.length) return [];
  const words = tokens.map((t) => t.word);
  const hits: SearchHit[] = [];
  const snippet = (a: number, b: number) =>
    idx.speech.slice(Math.max(0, a - 4), b + 5).map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
  const add = (a: number, b: number, score: number) =>
    hits.push({
      assetId: idx.assetId, name: idx.name, start: idx.speech[a].start, end: idx.speech[b].end, score: round(score),
      via: "speech", text: snippet(a, b), frame: frameAt(idx, idx.speech[a].start),
    });
  // Every place the words are said in order.
  for (let from = 0; from + q.length <= words.length; ) {
    const p = phrase(q, words.slice(from, from + q.length));
    if (p && p.quality > 0) {
      add(tokens[from].w, tokens[from + q.length - 1].w, p.quality);
      from += q.length;
    } else from++;
  }
  if (hits.length) return hits;
  // Otherwise: most of the words within 12 seconds.
  for (let a = 0; a < idx.speech.length; ) {
    let b = a;
    while (b + 1 < idx.speech.length && idx.speech[b + 1].end - idx.speech[a].start <= 12_000_000) b++;
    const s = share(q, idx.speech.slice(a, b + 1).flatMap((x) => normalize(x.text)));
    if (s >= 0.6) { add(a, b, 0.5 * s); a = b + 1; } else a++;
  }
  return hits;
}
const round = (x: number) => Math.round(x * 1000) / 1000;

/** Source times for `editor_source_frames`: a list, or `count` times spread evenly over a range (both ends included). */
export function frameTimes(req: { times?: unknown; range?: { start: unknown; end: unknown; count: unknown } }, duration: number): number[] {
  if ((req.times === undefined) === (req.range === undefined)) throw new Error("Give either times or range");
  const inside = (t: unknown) => {
    if (!Number.isSafeInteger(t)) throw new Error("Times are whole microseconds");
    if ((t as number) < 0 || (t as number) > duration) throw new Error(`Times must be inside the file (0–${duration} µs)`);
    return t as number;
  };
  if (req.times !== undefined) {
    if (!Array.isArray(req.times) || !req.times.length || req.times.length > 24) throw new Error("Ask for 1 to 24 frames");
    return req.times.map(inside);
  }
  const { start, end, count } = req.range!;
  const a = inside(start), b = inside(end);
  if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > 24) throw new Error("Ask for 1 to 24 frames");
  if (a >= b) throw new Error("range start must be before its end");
  const n = count as number;
  if (n === 1) return [a];
  return Array.from({ length: n }, (_, i) => Math.round(a + ((b - a) * i) / (n - 1)));
}

export function indexIsFresh(index: Pick<SourceIndex, "version" | "assetId" | "fingerprint"> | null | undefined, fingerprint: { size: number; mtimeMs: number }, assetId: string) {
  return !!index && index.version === INDEX_VERSION && index.assetId === assetId &&
    index.fingerprint?.size === fingerprint.size && index.fingerprint?.mtimeMs === fingerprint.mtimeMs;
}
