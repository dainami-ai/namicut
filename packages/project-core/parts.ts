import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, saveDocument, confined } from "./store";
import type { Word } from "./index";
import { cellAt, blockText, type Block, type Page } from "./page";
import { tableRowIds } from "./scenes";
export { mapSourceRangeToTimeline } from "./parts-timeline";

/**
 * A project's Page parts matched to the filmed video, plus per-part edit status and proposals.
 * Kept in `parts.nami.json` beside `page.nami.json` and `materials.nami.json`, saved atomically
 * with a monotonic version check (same contract as the Page, no edit lock).
 */

export const PART_STATUSES = ["waiting", "working", "placed", "needs-user"] as const;
export type PartStatus = (typeof PART_STATUSES)[number];

export type PartFrom =
  | { blockId: string; rowId?: string }
  | { headingId: string }
  | { proposed: true };

export type CropRect = { x: number; y: number; w: number; h: number };

export type PartPick = {
  assetId: string;
  /** Source in-point in integer microseconds. */
  in: number;
  /** Source out-point in integer microseconds (strictly greater than `in`). */
  out: number;
  /** Optional normalized crop rectangle (0..1, x + w <= 1, y + h <= 1). */
  crop?: CropRect;
  /** Optional playback speed (0.25..4). */
  speed?: number;
  /** Optional zoom level (1..4). */
  zoom?: number;
  /** Optional short description (e.g. "crop to preview"). */
  note?: string;
};

export type DiffOp =
  | { op: "equal"; text: string; start?: number; end?: number }
  | { op: "delete"; text: string }
  | { op: "insert"; text: string; start?: number; end?: number };

export type RepeatedLine = {
  text: string;
  takes: { start: number; end: number; text: string }[];
};

export type AddedLine = {
  start: number;
  end: number;
  text: string;
};

export type Part = {
  id: string;
  from: PartFrom;
  /** Section name from a merged Section cell or parent heading. */
  section?: string;
  /** Short human label for the Parts lane and summaries. */
  name?: string;
  /** Matched range in integer source microseconds of `PartsFile.film`, or null when unmatched. */
  source: { start: number; end: number } | null;
  /** Word-level diff between the Page draft and what was filmed. */
  diff: DiffOp[];
  /** Lines said more than once inside this part (cut candidates). */
  repeats?: RepeatedLine[];
  /** New spoken lines inside this part that were not in the draft. */
  added?: AddedLine[];
  status: PartStatus;
  helper?: string;
  notes: string[];
  picks: PartPick[];
  graphics: string[];
  /** What the lead last placed on the timeline for this part, so placing it again replaces it. */
  placed?: PartPlacement;
};

export type PartPlacement = { clipIds: string[]; zoomIds: string[]; motionIds: string[]; layoutIds: string[] };

export type PartsFile = {
  schemaVersion: 1;
  version: number;
  updatedAt: string;
  /** Asset id of the filmed video these parts were matched against, or null before matching. */
  film: string | null;
  matchedAt?: string;
  parts: Part[];
  /** Spoken lines outside all matched parts. */
  extraLines?: AddedLine[];
};

export type PartsBody = Omit<PartsFile, "schemaVersion" | "version" | "updatedAt">;

export const PARTS_LIMIT = 500;
const FILE = "parts.nami.json";
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const STALE = "Parts changed. Refresh and try again.";

export function emptyParts(): PartsFile {
  return { schemaVersion: 1, version: 0, updatedAt: "", film: null, parts: [] };
}

/** Deterministic, URL/ID-safe part id for a Page origin so Match again keeps stable IDs. */
export function partIdForFrom(from: PartFrom): string {
  if ("headingId" in from) return `h-${from.headingId}`;
  if ("blockId" in from) return from.rowId ? `${from.blockId}-${from.rowId}` : from.blockId;
  return `p-${globalThis.crypto.randomUUID().slice(0, 12)}`;
}

function id(v: unknown, what: string): string {
  if (typeof v !== "string" || !ID.test(v)) throw new Error(`Invalid ${what}`);
  return v;
}
function time(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}
function str(v: unknown, max: number, what: string): string {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is too long (max ${max} characters)`);
  return v;
}
function cleanRange(v: any, what: string): { start: number; end: number } {
  if (!v || typeof v !== "object" || !time(v.start) || !time(v.end) || v.end <= v.start)
    throw new Error(`Invalid ${what}`);
  return { start: v.start, end: v.end };
}
function cleanFrom(v: any): PartFrom {
  if (!v || typeof v !== "object") throw new Error("Part origin (from) must be an object");
  if ("headingId" in v && v.headingId !== undefined) return { headingId: id(v.headingId, "heading id") };
  if ("blockId" in v && v.blockId !== undefined) {
    const out: { blockId: string; rowId?: string } = { blockId: id(v.blockId, "block id") };
    if (v.rowId !== undefined) out.rowId = id(v.rowId, "row id");
    return out;
  }
  if (v.proposed === true) return { proposed: true };
  throw new Error("Part origin (from) needs blockId, headingId or proposed:true");
}
function cleanCrop(v: any): CropRect {
  if (!v || typeof v !== "object") throw new Error("Invalid pick crop");
  const { x, y, w, h } = v;
  if (
    ![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)) ||
    x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001
  )
    throw new Error("Invalid pick crop (values must be 0–1 inside the frame)");
  return { x, y, w, h };
}
function cleanPick(v: any): PartPick {
  if (!v || typeof v !== "object") throw new Error("Invalid part pick");
  const assetId = id(v.assetId, "asset id");
  if (!time(v.in) || !time(v.out) || v.out <= v.in) throw new Error("Invalid pick range");
  const out: PartPick = { assetId, in: v.in, out: v.out };
  if (v.crop !== undefined) out.crop = cleanCrop(v.crop);
  if (v.speed !== undefined) {
    if (typeof v.speed !== "number" || !Number.isFinite(v.speed) || v.speed < 0.25 || v.speed > 4)
      throw new Error("Pick speed must be 0.25–4");
    out.speed = v.speed;
  }
  if (v.zoom !== undefined) {
    if (typeof v.zoom !== "number" || !Number.isFinite(v.zoom) || v.zoom < 1 || v.zoom > 4)
      throw new Error("Pick zoom must be 1–4");
    out.zoom = v.zoom;
  }
  if (v.note !== undefined) out.note = str(v.note, 500, "Pick note");
  return out;
}
function cleanDiffOp(v: any): DiffOp {
  if (!v || typeof v !== "object" || !["equal", "delete", "insert"].includes(v.op))
    throw new Error("Invalid diff op");
  const text = str(v.text, 50_000, "Diff text");
  if (v.op === "delete") return { op: "delete", text };
  const op: "equal" | "insert" = v.op;
  const out: { op: "equal" | "insert"; text: string; start?: number; end?: number } = { op, text };
  if (v.start !== undefined) {
    if (!time(v.start)) throw new Error("Invalid diff start time");
    out.start = v.start;
  }
  if (v.end !== undefined) {
    if (!time(v.end)) throw new Error("Invalid diff end time");
    out.end = v.end;
  }
  return out;
}
function cleanAdded(v: any): AddedLine {
  if (!v || typeof v !== "object") throw new Error("Invalid added line");
  const { start, end } = cleanRange(v, "added line range");
  return { start, end, text: str(v.text, 10_000, "Added line text") };
}
function cleanRepeat(v: any): RepeatedLine {
  if (!v || typeof v !== "object" || !Array.isArray(v.takes) || v.takes.length < 2 || v.takes.length > 20)
    throw new Error("Invalid repeated line");
  return {
    text: str(v.text, 5_000, "Repeated line text"),
    takes: v.takes.map((t: any) => {
      const { start, end } = cleanRange(t, "repeated take range");
      return { start, end, text: str(t.text, 5_000, "Repeated take text") };
    }),
  };
}
function cleanPart(v: any): Part {
  if (!v || typeof v !== "object") throw new Error("Invalid part");
  const partId = id(v.id, "part id");
  const from = cleanFrom(v.from);
  const source = v.source == null ? null : cleanRange(v.source, "part source range");
  if (!Array.isArray(v.diff) || v.diff.length > 20_000) throw new Error("Invalid part diff");
  const diff = v.diff.map(cleanDiffOp);
  if (!PART_STATUSES.includes(v.status))
    throw new Error(`Part status must be one of: ${PART_STATUSES.join(", ")}`);
  if (!Array.isArray(v.notes) || v.notes.length > 100) throw new Error("Invalid part notes");
  const notes = v.notes.map((n: unknown) => str(n, 2_000, "Part note"));
  if (!Array.isArray(v.picks) || v.picks.length > 100) throw new Error("Invalid part picks");
  const picks = v.picks.map(cleanPick);
  if (!Array.isArray(v.graphics) || v.graphics.length > 100) throw new Error("Invalid part graphics");
  const graphics = v.graphics.map((g: unknown) => id(g, "motion id"));
  const out: Part = { id: partId, from, source, diff, status: v.status, notes, picks, graphics };
  if (v.section !== undefined && v.section !== "") out.section = str(v.section, 200, "Part section");
  if (v.name !== undefined && v.name !== "") out.name = str(v.name, 200, "Part name");
  if (v.helper !== undefined && v.helper !== "") out.helper = str(v.helper, 120, "Part helper");
  if (v.repeats !== undefined) {
    if (!Array.isArray(v.repeats) || v.repeats.length > 100) throw new Error("Invalid part repeats");
    if (v.repeats.length) out.repeats = v.repeats.map(cleanRepeat);
  }
  if (v.added !== undefined) {
    if (!Array.isArray(v.added) || v.added.length > 100) throw new Error("Invalid part added lines");
    if (v.added.length) out.added = v.added.map(cleanAdded);
  }
  if (v.placed !== undefined && v.placed !== null) out.placed = cleanPlacement(v.placed);
  return out;
}

export function cleanPlacement(v: any): PartPlacement {
  if (!v || typeof v !== "object") throw new Error("Invalid part placement");
  const list = (x: unknown, what: string) => {
    if (x === undefined) return [];
    if (!Array.isArray(x) || x.length > 500) throw new Error(`Invalid part placement ${what}`);
    return x.map((s: unknown) => id(s, `placed ${what} id`));
  };
  return { clipIds: list(v.clipIds, "clip"), zoomIds: list(v.zoomIds, "zoom"), motionIds: list(v.motionIds, "graphic"), layoutIds: list(v.layoutIds, "layout") };
}

export function validateParts(v: any): PartsFile {
  if (!v || typeof v !== "object") throw new Error("Invalid parts file");
  if (v.schemaVersion !== 1)
    throw new Error(
      Number(v.schemaVersion) > 1
        ? "A newer NamiCut saved this project's parts. Update NamiCut to change them."
        : "Invalid parts file",
    );
  if (!Number.isSafeInteger(v.version) || v.version < 0) throw new Error("Invalid parts file");
  if (!Array.isArray(v.parts) || v.parts.length > PARTS_LIMIT)
    throw new Error(`Parts hold up to ${PARTS_LIMIT} items`);
  const film = v.film == null ? null : id(v.film, "asset id");
  const parts = v.parts.map(cleanPart);
  if (new Set(parts.map((p: Part) => p.id)).size !== parts.length)
    throw new Error("Duplicate part id");
  const out: PartsFile = {
    schemaVersion: 1,
    version: v.version,
    updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "",
    film,
    parts,
  };
  if (v.matchedAt !== undefined && v.matchedAt !== "")
    out.matchedAt = str(v.matchedAt, 40, "matchedAt");
  if (v.extraLines !== undefined) {
    if (!Array.isArray(v.extraLines) || v.extraLines.length > 200)
      throw new Error("Invalid extra lines");
    if (v.extraLines.length) out.extraLines = v.extraLines.map(cleanAdded);
  }
  return out;
}

// One write at a time per project folder, so two saves can't both pass the version check.
const queue = new Map<string, Promise<unknown>>();
function serial<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const work = (queue.get(dir) ?? Promise.resolve()).then(fn);
  const tail = work.catch(() => {});
  queue.set(dir, tail);
  void tail.then(() => { if (queue.get(dir) === tail) queue.delete(dir); });
  return work;
}

export async function readParts(dir: string): Promise<PartsFile> {
  const file = path.join(dir, FILE);
  try {
    return validateParts(JSON.parse(await fs.readFile(await confined(dir, file), "utf8")));
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyParts();
    throw e;
  }
}

/** Replaces parts against `version`; a stale version is refused. Saved atomically (temp + rename). */
export function saveParts(dir: string, next: PartsBody, version: number): Promise<PartsFile> {
  return serial(dir, async () => {
    const before = await readParts(dir);
    if (version !== before.version) throw new Error(STALE);
    const saved = validateParts({
      ...next,
      schemaVersion: 1,
      version: before.version + 1,
      updatedAt: new Date().toISOString(),
    });
    await saveDocument(path.join(dir, FILE), saved);
    return saved;
  });
}

// Only the timeline commit authorizes this write. Its recovery journal can
// finish the matching record after a disconnect or restart. Never roll back
// a later version or silently replace a different document.
export async function finishPlacement(dir: string, placement: PartsFile) {
  const saved = validateParts(placement);
  const current = await readParts(dir);
  if (JSON.stringify(current) === JSON.stringify(saved)) return;
  if (current.version + 1 !== saved.version) throw new Error(STALE);
  await atomic(path.join(dir, FILE), saved);
}

/** Applies a version-checked transform to `parts.nami.json` (used by agent writes in Stage 5). */
export function editParts(
  dir: string, fn: (current: PartsFile) => PartsBody, version: number,
  beforeSave?: (() => void | Promise<void>) | { commitPlacement: (parts: PartsFile) => Promise<void> },
): Promise<PartsFile> {
  return serial(dir, async () => {
    const before = await readParts(dir);
    if (version !== before.version) throw new Error(STALE);
    const next = fn(before);
    const saved = validateParts({
      ...next,
      schemaVersion: 1,
      version: before.version + 1,
      updatedAt: new Date().toISOString(),
    });
    // Keep the version locked while the project journal commits both records.
    if (typeof beforeSave === "object") {
      await beforeSave.commitPlacement(saved);
    } else {
      if (beforeSave) await beforeSave();
      await saveDocument(path.join(dir, FILE), saved);
    }
    return saved;
  });
}

/** Edits against whatever is current (for the app's own Match step, retrying transient races). */
export async function updateParts(dir: string, fn: (current: PartsFile) => PartsBody): Promise<PartsFile> {
  for (let i = 0; ; i++) {
    const current = await readParts(dir);
    try {
      return await editParts(dir, fn, current.version);
    } catch (e) {
      if (i >= 4 || !/Parts changed/.test(String(e))) throw e;
    }
  }
}

/* ---------- Part extraction (pluggable) ---------- */

export type DraftPart = {
  id: string;
  from: PartFrom;
  section?: string;
  name?: string;
  text: string;
};

/** A pluggable source of parts for a Page (script table, headings, or future agent proposals). */
export type PartSource = (page: Page) => DraftPart[] | null;

const SCRIPT_COL = /^(script|spoken|vo|voiceover|voice over|line|lines)$/i;
const SECTION_COL = /^(section|part|chapter|scene|act|title|name|topic)$/i;

/** First table on the Page with a script-like column (`Script`, `Spoken`, `VO`, `Line`). */
export function extractPartsFromTable(page: Page): DraftPart[] | null {
  for (const b of page.blocks) {
    if (b.type !== "table" || !b.header || !b.rows || b.rows.length < 2) continue;
    const head = b.rows[0].map((h) => h.trim());
    const scriptCol = head.findIndex((h) => SCRIPT_COL.test(h));
    if (scriptCol < 0) continue;
    let sectionCol = head.findIndex((h, c) => c !== scriptCol && SECTION_COL.test(h));
    if (sectionCol < 0 && scriptCol !== 0 && (b.merges ?? []).some((m) => m.c === 0 && m.cols === 1 && m.rows > 1)) {
      sectionCol = 0;
    }
    const ids = tableRowIds(b);
    const raw: { rowId: string; section: string; text: string }[] = [];
    for (let r = 1; r < b.rows.length; r++) {
      const text = (b.rows[r][scriptCol] ?? "").trim();
      if (!text) continue;
      let section = "";
      if (sectionCol >= 0) {
        const anchor = cellAt(b, r, sectionCol);
        section = (b.rows[anchor.r]?.[anchor.c] ?? "").trim();
      }
      raw.push({ rowId: ids[r - 1], section, text });
    }
    if (!raw.length) continue;
    const sectionCounts = new Map<string, number>();
    for (const item of raw) if (item.section) sectionCounts.set(item.section, (sectionCounts.get(item.section) ?? 0) + 1);
    const sectionSeen = new Map<string, number>();
    return raw.map((item, i) => {
      const from: PartFrom = { blockId: b.id, rowId: item.rowId };
      let name: string;
      if (item.section) {
        const total = sectionCounts.get(item.section) ?? 1;
        const n = (sectionSeen.get(item.section) ?? 0) + 1;
        sectionSeen.set(item.section, n);
        name = total > 1 ? `${item.section} · ${n}` : item.section;
      } else {
        const preview = item.text.split(/\s+/).slice(0, 6).join(" ");
        name = preview || `Part ${i + 1}`;
      }
      return { id: partIdForFrom(from), from, ...(item.section ? { section: item.section } : {}), name, text: item.text };
    });
  }
  return null;
}

const HEADING_BODY_TYPES = new Set<Block["type"]>(["text", "list", "checklist", "callout", "toggle"]);

/** Fallback: headings with text blocks underneath them. */
export function extractPartsFromHeadings(page: Page): DraftPart[] | null {
  const out: DraftPart[] = [];
  let cur: { id: string; title: string; chunks: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const text = cur.chunks.map((c) => c.trim()).filter(Boolean).join("\n\n");
    if (text) {
      const from: PartFrom = { headingId: cur.id };
      out.push({ id: partIdForFrom(from), from, ...(cur.title ? { section: cur.title, name: cur.title } : {}), text });
    }
    cur = null;
  };
  for (const b of page.blocks) {
    if (b.type === "heading") {
      flush();
      cur = { id: b.id, title: (b.text ?? "").trim(), chunks: [] };
    } else if (cur && HEADING_BODY_TYPES.has(b.type)) {
      const t = blockText(b).trim();
      if (t) cur.chunks.push(t);
    }
  }
  flush();
  return out.length ? out : null;
}

export const DEFAULT_PART_SOURCES: readonly PartSource[] = [extractPartsFromTable, extractPartsFromHeadings];

/** Extracts draft parts from a Page using the first matching source (table → headings → custom). */
export function extractPartsFromPage(page: Page, sources: readonly PartSource[] = DEFAULT_PART_SOURCES): DraftPart[] {
  for (const src of sources) {
    const found = src(page);
    if (found && found.length) return found;
  }
  return [];
}

/* ---------- Text normalisation & word-level global alignment ---------- */

const NUMBERS: Record<string, string> = {
  "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five",
  "6": "six", "7": "seven", "8": "eight", "9": "nine", "10": "ten", "11": "eleven",
  "12": "twelve", "13": "thirteen", "14": "fourteen", "15": "fifteen", "16": "sixteen",
  "17": "seventeen", "18": "eighteen", "19": "nineteen", "20": "twenty", "25": "twentyfive",
  "30": "thirty", "40": "forty", "50": "fifty", "60": "sixty", "70": "seventy",
  "80": "eighty", "90": "ninety", "100": "hundred", "1000": "thousand",
};

const STOP = new Set([
  "a", "an", "the", "to", "and", "of", "in", "is", "it", "that", "for", "you", "i", "on", "with",
  "this", "so", "but", "be", "are", "at", "or", "as", "your", "my", "we", "they", "all", "just",
  "its", "im", "youre", "thats", "weve", "youve", "ive", "was", "were", "will", "would", "can",
  "do", "have", "has", "not", "from", "by", "about", "into", "up", "out", "here", "there", "now",
  "then", "if", "when", "what", "how", "one", "get", "got", "going", "gonna", "wanna", "like", "yeah", "okay", "ok",
]);

const CONTRACTION_ROOT: Record<string, string> = {
  im: "i", ive: "i", id: "i", ill: "i",
  youre: "you", youve: "you", youd: "you", youll: "you",
  weve: "we", well: "we", were: "we",
  its: "it", itll: "it",
  thats: "that", theres: "there", heres: "here", whats: "what", lets: "let",
  gonna: "going", wanna: "want", gotta: "got",
  dont: "do", doesnt: "does", didnt: "did", cant: "can", wont: "will", havent: "have",
  names: "name", parts: "part", schedules: "schedule", everythings: "everything", geminis: "gemini",
};

export function normalizeToken(raw: string): string {
  const s = raw
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/['’-]/g, "");
  if (!s) return "";
  return NUMBERS[s] ?? s;
}

type DraftTok = { lead: string; raw: string; norm: string; partIndex: number };
type TransTok = { raw: string; norm: string; wordIndex: number; start: number; end: number };

/** Tokenises draft text while keeping exact whitespace and punctuation so concatenating lead+raw reproduces the draft. */
function tokenizeDraft(text: string, partIndex: number): { tokens: DraftTok[]; tail: string } {
  const tokens: DraftTok[] = [];
  // Split on whitespace, plus internal hyphens/slashes inside words so "open-source" or "7-day" matches "open source" / "seven day".
  const re = /(\s*)([^\s]+)/g;
  let m: RegExpExecArray | null, lastEnd = 0;
  while ((m = re.exec(text))) {
    lastEnd = m.index + m[0].length;
    const lead = m[1], word = m[2];
    const parts = word.split(/([-–—/])/);
    let curLead = lead;
    for (let i = 0; i < parts.length; i++) {
      const piece = parts[i];
      if (!piece) continue;
      if (/^[-–—/]$/.test(piece)) {
        // Attach delimiter to the previous token if it's trailing, else lead into the next token.
        if (i === parts.length - 1 && tokens.length) tokens[tokens.length - 1].raw += piece;
        else curLead += piece;
        continue;
      }
      const norm = normalizeToken(piece);
      if (!norm) {
        if (tokens.length) tokens[tokens.length - 1].raw += curLead + piece;
        else curLead += piece;
        curLead = "";
        continue;
      }
      tokens.push({ lead: curLead, raw: piece, norm, partIndex });
      curLead = "";
    }
    if (curLead && tokens.length) tokens[tokens.length - 1].raw += curLead;
  }
  return { tokens, tail: text.slice(lastEnd) };
}

function tokenizeTranscript(words: Word[]): TransTok[] {
  const out: TransTok[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const pieces = w.text.trim().split(/[-–—/]/);
    const valid = pieces.map((p) => ({ raw: p, norm: normalizeToken(p) })).filter((x) => x.norm);
    if (!valid.length) continue;
    for (let k = 0; k < valid.length; k++) {
      out.push({
        raw: k === 0 && valid.length === 1 ? w.text.trim() : valid[k].raw,
        norm: valid[k].norm,
        wordIndex: i,
        start: w.start,
        end: w.end,
      });
    }
  }
  return out;
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

/** 2 = exact/equivalent match, 1 = near match (stem/typo/contraction), 0 = mismatch. */
function tokenRelation(a: string, b: string): 0 | 1 | 2 {
  if (a === b) return 2;
  if (!a || !b) return 0;
  if (CONTRACTION_ROOT[a] === b || CONTRACTION_ROOT[b] === a) return 1;
  if (a.length >= 4 && b.length >= 4 && stem(a) === stem(b)) return 1;
  if (a.length >= 5 && b.length >= 5 && editDistanceAtMost1(a, b)) return 1;
  return 0;
}

function pairScore(a: string, b: string): number {
  const rel = tokenRelation(a, b);
  if (rel === 2) return STOP.has(a) ? 3 : 5;
  if (rel === 1) return 3;
  return -3;
}

type AlignPair = { di: number; ti: number }; // -1 means gap

/** Exact global Needleman-Wunsch alignment (automatically banded only for multi-hour transcripts > 25M cells). */
function globalAlign(draft: { norm: string }[], trans: { norm: string }[]): AlignPair[] {
  const N = draft.length, M = trans.length;
  if (!N) return trans.map((_, ti) => ({ di: -1, ti }));
  if (!M) return draft.map((_, di) => ({ di, ti: -1 }));

  const GAP = -2;
  const fullCells = (N + 1) * (M + 1);
  const banded = fullCells > 25_000_000;
  const halfBand = banded ? Math.max(400, Math.abs(N - M) + Math.ceil(Math.max(N, M) * 0.25)) : M + 1;
  const rowWidth = banded ? 2 * halfBand + 1 : M + 1;
  const NEG = -1_000_000_000;

  // trace: 0 = diag, 1 = up (delete draft), 2 = left (insert trans)
  const trace = new Uint8Array((N + 1) * rowWidth);
  let prev = new Int32Array(M + 1);
  let curr = new Int32Array(M + 1);
  if (banded) prev.fill(NEG);
  for (let j = 0; j <= Math.min(M, halfBand); j++) {
    prev[j] = j * GAP;
    trace[j] = 2;
  }

  for (let i = 1; i <= N; i++) {
    const center = banded ? Math.round((i * M) / N) : 0;
    const jMin = banded ? Math.max(0, center - halfBand) : 0;
    const jMax = banded ? Math.min(M, center + halfBand) : M;
    const rowOff = i * rowWidth;
    if (banded) curr.fill(NEG);
    const dn = draft[i - 1].norm;
    for (let j = jMin; j <= jMax; j++) {
      let best = NEG, dir = 1;
      if (j === 0) {
        best = i * GAP;
        dir = 1;
      } else {
        const up = prev[j] + GAP;
        const left = j > jMin ? curr[j - 1] + GAP : NEG;
        const diag = prev[j - 1] + pairScore(dn, trans[j - 1].norm);
        if (diag >= up && diag >= left) { best = diag; dir = 0; }
        else if (up >= left) { best = up; dir = 1; }
        else { best = left; dir = 2; }
      }
      curr[j] = best;
      trace[rowOff + (banded ? j - (center - halfBand) : j)] = dir;
    }
    const tmp = prev; prev = curr; curr = tmp;
  }

  const out: AlignPair[] = [];
  let i = N, j = M;
  while (i > 0 || j > 0) {
    if (i === 0) { out.push({ di: -1, ti: --j }); continue; }
    if (j === 0) { out.push({ di: --i, ti: -1 }); continue; }
    const center = banded ? Math.round((i * M) / N) : 0;
    const col = banded ? j - (center - halfBand) : j;
    const dir = col >= 0 && col < rowWidth ? trace[i * rowWidth + col] : (i > j ? 1 : 2);
    if (dir === 0) out.push({ di: --i, ti: --j });
    else if (dir === 1) out.push({ di: --i, ti: -1 });
    else out.push({ di: -1, ti: --j });
  }
  out.reverse();
  return out;
}

/* ---------- Repeat (cut candidate) & new-line detection ---------- */

/** Detects repeated phrases spoken nearby (cut candidates, e.g. retakes / stumbles). */
function detectRepeats(words: Word[], draftNorms?: string[]): RepeatedLine[] {
  const norms = words.map((w) => normalizeToken(w.text));
  const n = words.length;
  if (n < 6) return [];

  const countInDraft = (phrase: string[]) => {
    if (!draftNorms || phrase.length < 2) return 0;
    let c = 0;
    for (let i = 0; i <= draftNorms.length - phrase.length; i++) {
      let ok = true;
      for (let k = 0; k < phrase.length; k++) {
        if (tokenRelation(draftNorms[i + k], phrase[k]) === 0) { ok = false; break; }
      }
      if (ok) { c++; i += phrase.length - 1; }
    }
    return c;
  };

  type MatchPair = { i: number; j: number; len1: number; len2: number; matched: number; phraseNorms: string[] };
  const raw: MatchPair[] = [];
  const used = new Set<number>();

  for (let i = 0; i < n; i++) {
    if (!norms[i] || used.has(i)) continue;
    let best: MatchPair | null = null;
    const maxJ = Math.min(n - 2, i + 45);
    for (let j = i + 3; j <= maxJ; j++) {
      if (words[j].start - words[i].end > 25_000_000) break;
      if (tokenRelation(norms[i], norms[j]) === 0) continue;
      // Extend match allowing at most 1 skipped filler/inserted word inside the phrase.
      let a = i, b = j, matched = 0, content = 0;
      const pNorms: string[] = [];
      while (a < j && b < n) {
        if (tokenRelation(norms[a], norms[b]) > 0) {
          matched++;
          if (!STOP.has(norms[a])) content++;
          pNorms.push(norms[a]);
          a++; b++;
        } else if (b + 1 < n && a + 1 < j && tokenRelation(norms[a], norms[b + 1]) > 0 && tokenRelation(norms[a + 1], norms[b + 2] ?? "") > 0) {
          b++;
        } else if (a + 1 < j && b + 1 < n && tokenRelation(norms[a + 1], norms[b]) > 0 && tokenRelation(norms[a + 2] ?? "", norms[b + 1]) > 0) {
          a++;
        } else break;
      }
      const gapWords = j - a;
      const strong =
        (matched >= 4 && content >= 2) ||
        (matched >= 5 && content >= 1) ||
        (matched >= 4 && content >= 1 && gapWords <= 3) ||
        (matched >= 3 && content >= 2 && gapWords <= 3);
      if (strong && (!best || matched > best.matched)) {
        best = { i, j, len1: a - i, len2: b - j, matched, phraseNorms: pNorms };
      }
    }
    if (best) {
      raw.push(best);
      for (let k = best.i; k < best.i + best.len1; k++) used.add(k);
      i = best.i + best.len1 - 1;
    }
  }

  // Chain consecutive retakes (Take 1 -> Take 2 -> Take 3) into one RepeatedLine.
  const groups: { starts: { startIdx: number; matchEnd: number }[]; phraseNorms: string[] }[] = [];
  for (const r of raw) {
    const prev = groups.at(-1);
    const last = prev?.starts.at(-1);
    if (prev && last && Math.abs(r.i - last.startIdx) <= 2 && r.matched >= 4) {
      prev.starts.push({ startIdx: r.j, matchEnd: r.j + r.len2 });
    } else if (prev && last && r.i < last.matchEnd + 2) {
      // Overlapping detection inside the same repeat group: skip duplicate.
      continue;
    } else {
      groups.push({
        phraseNorms: r.phraseNorms,
        starts: [
          { startIdx: r.i, matchEnd: r.i + r.len1 },
          { startIdx: r.j, matchEnd: r.j + r.len2 },
        ],
      });
    }
  }

  const out: RepeatedLine[] = [];
  for (const g of groups) {
    // If the draft itself repeats this phrase as many times as spoken, it's scripted repetition, not a retake.
    if (draftNorms && countInDraft(g.phraseNorms) >= g.starts.length) continue;
    const takes: { start: number; end: number; text: string }[] = [];
    for (let t = 0; t < g.starts.length; t++) {
      const s = g.starts[t].startIdx;
      const limit = t + 1 < g.starts.length ? g.starts[t + 1].startIdx : Math.min(n, g.starts[t].matchEnd + 14);
      let e = g.starts[t].matchEnd;
      if (t + 1 < g.starts.length) {
        e = limit;
      } else {
        while (e < limit && !/[.?!]$/.test(words[e - 1].text)) e++;
      }
      e = Math.max(s + 1, Math.min(n, e));
      const slice = words.slice(s, e);
      takes.push({
        start: slice[0].start,
        end: Math.max(slice[0].start + 1, slice[slice.length - 1].end),
        text: slice.map((w) => w.text).join(" ").trim(),
      });
    }
    const phrase = words
      .slice(g.starts[0].startIdx, Math.min(n, g.starts[0].matchEnd))
      .map((w) => w.text)
      .join(" ")
      .replace(/[,;:]+$/, "")
      .trim();
    if (takes.length >= 2 && phrase) out.push({ text: phrase, takes });
  }
  return out;
}

const CONTRACTION_SECOND: Record<string, string> = {
  gonna: "to", wanna: "to", gotta: "to",
  im: "am", youre: "are", were: "are",
  ive: "have", youve: "have", weve: "have", havent: "not",
  dont: "not", doesnt: "not", didnt: "not", cant: "not", wont: "not",
  ill: "will", youll: "will", well: "will", itll: "will",
  id: "would", youd: "would",
  its: "is", thats: "is", theres: "is", heres: "is", whats: "is",
  names: "is", parts: "is", schedules: "is", everythings: "is", geminis: "is",
  lets: "us",
};

/** Builds clean word-level DiffOps for one matched part, preserving draft formatting on equal/delete. */
function buildPartDiff(draftText: string, partWords: Word[]): { diff: DiffOp[]; added: AddedLine[] } {
  const { tokens: dToks, tail } = tokenizeDraft(draftText, 0);
  const tToks = tokenizeTranscript(partWords);
  const pairs = globalAlign(dToks, tToks);

  type RawOp =
    | { op: "equal"; text: string; start: number; end: number; norm: string; tNorm?: string }
    | { op: "delete"; text: string; norm: string }
    | { op: "insert"; text: string; start: number; end: number; norm: string; wordIndex: number };

  const raw: RawOp[] = [];
  for (const { di, ti } of pairs) {
    if (di >= 0 && ti >= 0) {
      const d = dToks[di], t = tToks[ti];
      const rel = tokenRelation(d.norm, t.norm);
      if (rel > 0) {
        raw.push({ op: "equal", text: d.lead + d.raw, start: t.start, end: t.end, norm: d.norm, tNorm: t.norm });
      } else {
        raw.push({ op: "delete", text: d.lead + d.raw, norm: d.norm });
        const sep = /\n/.test(d.lead) ? d.lead : raw.length ? " " : "";
        raw.push({ op: "insert", text: sep + t.raw, start: t.start, end: t.end, norm: t.norm, wordIndex: t.wordIndex });
      }
    } else if (di >= 0) {
      const d = dToks[di];
      // Absorb the second word of a contracted spoken pair (e.g. "going" + "to" ↔ "gonna", "name" + "is" ↔ "name's").
      const prev = raw.at(-1);
      if (prev && prev.op === "equal" && prev.tNorm && CONTRACTION_SECOND[prev.tNorm] === d.norm) {
        prev.text += d.lead + d.raw;
        prev.tNorm = undefined;
      } else {
        raw.push({ op: "delete", text: d.lead + d.raw, norm: d.norm });
      }
    } else if (ti >= 0) {
      const t = tToks[ti];
      // Absorb the second spoken word when draft had the contraction (e.g. "we'll" ↔ "we" + "will").
      const prev = raw.at(-1);
      if (prev && prev.op === "equal" && CONTRACTION_SECOND[prev.norm] === t.norm) {
        prev.end = Math.max(prev.end, t.end);
      } else {
        raw.push({ op: "insert", text: (raw.length ? " " : "") + t.raw, start: t.start, end: t.end, norm: t.norm, wordIndex: t.wordIndex });
      }
    }
  }
  if (tail && raw.length) raw[raw.length - 1].text += tail;

  // Reorder adjacent delete/insert runs so deletes come before inserts (cleaner reading: "over 3" -> "4").
  const ordered: RawOp[] = [];
  for (let i = 0; i < raw.length; ) {
    if (raw[i].op === "equal") { ordered.push(raw[i++]); continue; }
    const dels: RawOp[] = [], ins: RawOp[] = [];
    while (i < raw.length && raw[i].op !== "equal") {
      if (raw[i].op === "delete") dels.push(raw[i]);
      else ins.push(raw[i]);
      i++;
    }
    ordered.push(...dels, ...ins);
  }

  // Coalesce adjacent ops of the same kind.
  const diff: DiffOp[] = [];
  for (const r of ordered) {
    const last = diff.at(-1);
    if (last && last.op === r.op) {
      last.text += r.text;
      if (last.op !== "delete" && r.op !== "delete") {
        last.end = Math.max(last.end ?? r.end, r.end);
      }
    } else if (r.op === "delete") {
      diff.push({ op: "delete", text: r.text });
    } else {
      diff.push({ op: r.op, text: r.text, start: r.start, end: r.end });
    }
  }

  // Detect new ad-libbed lines: contiguous inserted passages (>= 8 words and >= 4 content words),
  // bridging 1-word stop-word coincidences.
  const added: AddedLine[] = [];
  let runStart = -1, runEnd = -1, runCount = 0, runContent = 0;
  let runWords: { start: number; end: number; text: string }[] = [];
  const flushRun = () => {
    let words = runWords;
    // If an inserted passage starts with a 1–3 word sentence-ending fragment (e.g. "content skills.")
    // followed by a full new sentence, trim that fragment so the new line starts on the new sentence.
    for (let k = 0; k < Math.min(3, words.length - 8); k++) {
      if (/[.?!]$/.test(words[k].text)) {
        const rest = words.slice(k + 1);
        const restContent = rest.filter((w) => !STOP.has(normalizeToken(w.text))).length;
        if (rest.length >= 8 && restContent >= 4) {
          words = rest;
          break;
        }
      }
    }
    const count = words.length;
    const content = words.filter((w) => !STOP.has(normalizeToken(w.text))).length;
    if (count >= 8 && content >= 4 && words[0].start >= 0) {
      const start = words[0].start;
      const end = Math.max(start + 1, words[words.length - 1].end);
      added.push({
        start,
        end,
        text: words.map((w) => w.text).join(" ").replace(/\s+/g, " ").trim(),
      });
    }
    runStart = -1; runEnd = -1; runCount = 0; runContent = 0; runWords = [];
  };
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    if (r.op === "insert") {
      if (runStart < 0) runStart = r.start;
      runEnd = Math.max(runEnd, r.end);
      runCount++;
      if (!STOP.has(r.norm)) runContent++;
      runWords.push({ start: r.start, end: r.end, text: r.text.trim() });
    } else if (
      r.op === "equal" &&
      runCount >= 2 &&
      STOP.has(r.norm) &&
      i + 1 < raw.length &&
      raw[i + 1].op === "insert"
    ) {
      runEnd = Math.max(runEnd, r.end);
      runCount++;
      runWords.push({ start: r.start, end: r.end, text: r.text.trim() });
    } else if (r.op === "delete" && runCount > 0 && i + 1 < raw.length && raw[i + 1].op === "insert") {
      continue;
    } else {
      flushRun();
    }
  }
  flushRun();

  return { diff, added };
}

function overlapsRepeatTake(a: { start: number; end: number }, repeats: RepeatedLine[]): boolean {
  const dur = Math.max(1, a.end - a.start);
  let covered = 0;
  for (const r of repeats) {
    for (const take of r.takes) {
      const ov = Math.min(a.end, take.end) - Math.max(a.start, take.start);
      if (ov > 0) covered += ov;
    }
  }
  return covered / dur >= 0.45;
}

/** Shares a >= 3-word phrase (at least 1 content word) between two slices of transcript words. */
function sharesPhrase(a: Word[], b: Word[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const an = a.map((w) => normalizeToken(w.text));
  const bn = b.map((w) => normalizeToken(w.text));
  for (let i = 0; i <= an.length - 3; i++) {
    if (!an[i]) continue;
    for (let j = 0; j <= bn.length - 3; j++) {
      if (
        tokenRelation(an[i], bn[j]) > 0 &&
        tokenRelation(an[i + 1], bn[j + 1]) > 0 &&
        tokenRelation(an[i + 2], bn[j + 2]) > 0
      ) {
        if (!STOP.has(an[i]) || !STOP.has(an[i + 1]) || !STOP.has(an[i + 2])) return true;
      }
    }
  }
  return false;
}

/**
 * Globally aligns draft Page parts to the filmed video's transcript words.
 * Produces per-part source-time ranges (microseconds), word diffs, repeats, new lines and extraLines.
 * Preserves Stage 5 fields (`status`, `helper`, `notes`, `picks`, `graphics`) when `existing` is passed.
 */
export function matchPageToTranscript(
  drafts: DraftPart[],
  words: Word[],
  opts?: { existing?: Part[] },
): { parts: Part[]; extraLines: AddedLine[] } {
  const existingById = new Map((opts?.existing ?? []).map((p) => [p.id, p]));
  const preserve = (d: DraftPart) => {
    const prev = existingById.get(d.id);
    return {
      status: prev?.status ?? ("waiting" as PartStatus),
      ...(prev?.helper ? { helper: prev.helper } : {}),
      notes: prev?.notes ? [...prev.notes] : [],
      picks: prev?.picks ? prev.picks.map((p) => ({ ...p })) : [],
      graphics: prev?.graphics ? [...prev.graphics] : [],
      ...(prev?.placed ? { placed: structuredClone(prev.placed) } : {}),
    };
  };

  if (!drafts.length || !words.length) {
    return {
      parts: drafts.map((d) => ({
        id: d.id,
        from: d.from,
        ...(d.section ? { section: d.section } : {}),
        ...(d.name ? { name: d.name } : {}),
        source: null,
        diff: [],
        ...preserve(d),
      })),
      extraLines: [],
    };
  }

  const allDraft: DraftTok[] = [];
  const partDraftCount: number[] = drafts.map(() => 0);
  drafts.forEach((d, idx) => {
    const { tokens } = tokenizeDraft(d.text, idx);
    partDraftCount[idx] = tokens.length;
    allDraft.push(...tokens);
  });
  const trans = tokenizeTranscript(words);
  const aligned = globalAlign(allDraft, trans);

  // Collect matched transcript word indices per part.
  const matchedPerPart: { wi: number; di: number; content: boolean }[][] = drafts.map(() => []);
  const firstDraftPosPerPart: number[] = drafts.map(() => 0);
  {
    let off = 0;
    for (let i = 0; i < drafts.length; i++) { firstDraftPosPerPart[i] = off; off += partDraftCount[i]; }
  }
  for (const { di, ti } of aligned) {
    if (di < 0 || ti < 0) continue;
    const d = allDraft[di], t = trans[ti];
    if (tokenRelation(d.norm, t.norm) > 0) {
      matchedPerPart[d.partIndex].push({ wi: t.wordIndex, di, content: !STOP.has(d.norm) });
    }
  }

  // Decide which parts genuinely matched and trim stray edge outliers.
  const spans: ({ start: number; end: number } | null)[] = drafts.map((_, pIdx) => {
    const hits = matchedPerPart[pIdx];
    const total = partDraftCount[pIdx];
    if (!hits.length || !total) return null;

    // Trim isolated single-word outliers > 25 transcript words away from the main cluster.
    let lo = 0, hi = hits.length - 1;
    while (lo < hi && hits[lo + 1].wi - hits[lo].wi > 25 && (!hits[lo].content || hi - lo > 4)) lo++;
    while (hi > lo && hits[hi].wi - hits[hi - 1].wi > 25 && (!hits[hi].content || hi - lo > 4)) hi--;
    const core = hits.slice(lo, hi + 1);
    const contentHits = core.filter((h) => h.content).length;
    const minHits = Math.min(total, Math.max(2, Math.ceil(total * 0.25)));
    if (core.length < minHits) return null;
    if (total >= 4 && contentHits < Math.max(1, Math.ceil(core.length * 0.15))) return null;
    const spanWords = core[core.length - 1].wi - core[0].wi + 1;
    if (spanWords > Math.max(120, total * 6) && core.length < total * 0.4) return null;
    return { start: core[0].wi, end: core[core.length - 1].wi };
  });

  // Pull leading/trailing substituted boundary words (e.g. "needs." -> "brand." or "But" -> "So")
  // and false-start / retake repeats that sit in the gap between consecutive matched parts.
  const matchedIndices = spans.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  for (let k = 0; k < matchedIndices.length; k++) {
    const idx = matchedIndices[k];
    const span = spans[idx]!;
    const prevEnd = k > 0 ? spans[matchedIndices[k - 1]]!.end : -1;
    const nextStart = k + 1 < matchedIndices.length ? spans[matchedIndices[k + 1]]!.start : words.length;

    // Leading substituted words: if draft part started with skipped words right before first match.
    const hits = matchedPerPart[idx].filter((h) => h.wi >= span.start && h.wi <= span.end);
    const leadDeleted = hits.length ? hits[0].di - firstDraftPosPerPart[idx] : 0;
    if (leadDeleted > 0 && leadDeleted <= 4 && span.start > prevEnd + 1) {
      let pull = 0;
      while (
        pull < leadDeleted &&
        span.start - 1 - pull > prevEnd &&
        words[span.start - pull].start - words[span.start - 1 - pull].end <= 1_500_000
      ) pull++;
      span.start -= pull;
    }
    // Trailing substituted words: if draft part ended with skipped words right after last match.
    const lastDraftOfPart = firstDraftPosPerPart[idx] + partDraftCount[idx] - 1;
    const trailDeleted = hits.length ? lastDraftOfPart - hits[hits.length - 1].di : 0;
    if (trailDeleted > 0 && trailDeleted <= 6 && span.end + 1 < nextStart) {
      let pull = 0;
      while (
        pull < trailDeleted &&
        span.end + 1 + pull < nextStart &&
        words[span.end + 1 + pull].start - words[span.end + pull].end <= 1_500_000
      ) {
        pull++;
        if (/[.?!]$/.test(words[span.end + pull].text)) break;
      }
      span.end += pull;
    }
  }

  // Gap absorption for repeated opening / closing takes between adjacent matched parts.
  const extraLines: AddedLine[] = [];
  const checkGap = (gapStart: number, gapEnd: number, prevIdx: number | null, nextIdx: number | null) => {
    if (gapEnd < gapStart) return;
    const gap = words.slice(gapStart, gapEnd + 1);
    if (nextIdx !== null) {
      const nextSpan = spans[nextIdx]!;
      const head = words.slice(nextSpan.start, Math.min(nextSpan.end + 1, nextSpan.start + 25));
      if (sharesPhrase(gap, head)) {
        nextSpan.start = gapStart;
        return;
      }
    }
    if (prevIdx !== null) {
      const prevSpan = spans[prevIdx]!;
      const tail = words.slice(Math.max(prevSpan.start, prevSpan.end - 24), prevSpan.end + 1);
      if (sharesPhrase(gap, tail)) {
        prevSpan.end = gapEnd;
        return;
      }
    }
    if (gap.length >= 8) {
      extraLines.push({
        start: gap[0].start,
        end: Math.max(gap[0].start + 1, gap[gap.length - 1].end),
        text: gap.map((w) => w.text).join(" ").trim(),
      });
    }
  };

  if (matchedIndices.length) {
    checkGap(0, spans[matchedIndices[0]]!.start - 1, null, matchedIndices[0]);
    for (let k = 0; k + 1 < matchedIndices.length; k++) {
      const a = matchedIndices[k], b = matchedIndices[k + 1];
      checkGap(spans[a]!.end + 1, spans[b]!.start - 1, a, b);
    }
    const last = matchedIndices[matchedIndices.length - 1];
    checkGap(spans[last]!.end + 1, words.length - 1, last, null);
  }

  // Build final Part objects with per-part diff, repeats and added lines.
  const parts: Part[] = drafts.map((d, idx) => {
    const base = preserve(d);
    const span = spans[idx];
    if (!span) {
      return {
        id: d.id,
        from: d.from,
        ...(d.section ? { section: d.section } : {}),
        ...(d.name ? { name: d.name } : {}),
        source: null,
        diff: [],
        ...base,
      };
    }
    const slice = words.slice(span.start, span.end + 1);
    const source = {
      start: slice[0].start,
      end: Math.max(slice[0].start + 1, slice[slice.length - 1].end),
    };
    const draftNorms = tokenizeDraft(d.text, idx).tokens.map((t) => t.norm);
    const repeats = detectRepeats(slice, draftNorms);
    const { diff, added: rawAdded } = buildPartDiff(d.text, slice);
    const added = rawAdded.filter((a) => !overlapsRepeatTake(a, repeats));
    return {
      id: d.id,
      from: d.from,
      ...(d.section ? { section: d.section } : {}),
      ...(d.name ? { name: d.name } : {}),
      source,
      diff,
      ...(repeats.length ? { repeats } : {}),
      ...(added.length ? { added } : {}),
      ...base,
    };
  });

  return { parts, extraLines };
}

export type PartsSummary = {
  total: number;
  matched: number;
  unmatched: number;
  changed: number;
  repeats: number;
  newLines: number;
};

/** Counts for the Page summary line and agent reads. */
export function summarizeParts(file: Pick<PartsFile, "parts" | "extraLines">): PartsSummary {
  let matched = 0, unmatched = 0, changed = 0, repeats = 0, newLines = file.extraLines?.length ?? 0;
  for (const p of file.parts) {
    if (p.source) {
      matched++;
      if (p.diff.some((d) => d.op !== "equal")) changed++;
    } else {
      unmatched++;
    }
    repeats += p.repeats?.length ?? 0;
    newLines += p.added?.length ?? 0;
  }
  return { total: file.parts.length, matched, unmatched, changed, repeats, newLines };
}
