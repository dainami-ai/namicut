import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";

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
};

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
  return out;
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
    await atomic(path.join(dir, FILE), saved);
    return saved;
  });
}

/** Applies a version-checked transform to `parts.nami.json` (used by agent writes in Stage 5). */
export function editParts(dir: string, fn: (current: PartsFile) => PartsBody, version: number): Promise<PartsFile> {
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
    await atomic(path.join(dir, FILE), saved);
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
