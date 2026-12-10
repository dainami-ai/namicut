import type { Asset, Clip, Project } from "./index";
import { blockText, cellAt, type Block, type Page } from "./page";
import type { Part, PartPick, PartsFile } from "./parts";
import { clipSourceEnd, toTimeline } from "./zooms";

/**
 * Pure source-to-timeline mapping and display helpers for Page parts in the editor.
 * Read-only: never mutates the project, Page, or `parts.nami.json`.
 */

export type PartPiece = {
  part: Part;
  clipId: string;
  /** Mapped timeline start in integer microseconds. */
  start: number;
  /** Mapped timeline end in integer microseconds. */
  end: number;
  /** Clamped source start in integer microseconds of `PartsFile.film`. */
  sourceStart: number;
  /** Clamped source end in integer microseconds of `PartsFile.film`. */
  sourceEnd: number;
  /** Zero-based index among this part's pieces on the timeline. */
  pieceIndex: number;
  /** Total number of pieces this part maps to on the timeline. */
  pieceCount: number;
};

export type PartDisplay = {
  /** Short label for the timeline Parts lane (section name, else first words). */
  label: string;
  /** Section name, if any. */
  section: string;
  /** True when this part starts a new section relative to the previous part. */
  showSection: boolean;
  /** Clean single-line script snippet for compact rows. */
  snippet: string;
  /** Non-script note lines from the Page (e.g. B-roll notes). */
  pageNotes: string[];
  /** File basenames attached to this part's row/block on the Page. */
  attachedFiles: string[];
};

export type PartPickSummary = {
  assetName: string;
  range: string;
  details: string[];
};

export type PartGraphicInfo = {
  id: string;
  name: string;
  duration: number | null;
};

const SCRIPT_HEADER = /^(script|spoken|vo|voice\s*over|lines?)$/i;
const SECTION_HEADER = /^(section|scene|part|chapter)$/i;

/** Clips on the timeline carrying `assetId`, preferring video tracks if any exist so audio duplicates never double pieces. */
function filmClips(project: Pick<Project, "clips" | "tracks">, assetId: string): Clip[] {
  const matching = project.clips.filter((c) => c.assetId === assetId && c.sourceStream !== "audio");
  if (!matching.length) return [];
  const trackKind = new Map(project.tracks.map((t) => [t.id, t.kind]));
  const video = matching.filter((c) => trackKind.get(c.trackId) === "video");
  return (video.length ? video : matching).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/**
 * Maps every matched part's source range on `partsFile.film` to its timeline pieces through
 * the existing `clipSourceEnd` / `toTimeline` mapping (survives cuts, trims, splits and speed changes).
 */
export function partTimelinePieces(
  project: Pick<Project, "clips" | "tracks">,
  partsFile: Pick<PartsFile, "film" | "parts">,
): PartPiece[] {
  if (!partsFile.film || !partsFile.parts.length) return [];
  const clips = filmClips(project, partsFile.film);
  if (!clips.length) return [];

  const order = new Map(partsFile.parts.map((p, i) => [p.id, i]));
  const out: PartPiece[] = [];

  for (const part of partsFile.parts) {
    if (!part.source) continue;
    const { start: srcStart, end: srcEnd } = part.source;
    const raw: Omit<PartPiece, "pieceIndex" | "pieceCount">[] = [];

    for (const c of clips) {
      const a = c.in;
      const b = clipSourceEnd(c);
      if (srcEnd <= a || srcStart >= b) continue;
      const s0 = Math.max(a, srcStart);
      const s1 = Math.min(b, srcEnd);
      if (s1 <= s0) continue;
      const start = Math.max(c.start, toTimeline(c, s0));
      const end = Math.min(c.start + c.duration, toTimeline(c, s1));
      if (end > start) {
        raw.push({ part, clipId: c.id, start, end, sourceStart: s0, sourceEnd: s1 });
      }
    }

    raw.sort((x, y) => x.start - y.start || x.end - y.end);
    for (let i = 0; i < raw.length; i++) {
      out.push({ ...raw[i], pieceIndex: i, pieceCount: raw.length });
    }
  }

  return out.sort(
    (a, b) => a.start - b.start || a.end - b.end || (order.get(a.part.id) ?? 0) - (order.get(b.part.id) ?? 0),
  );
}

/** Returns the mapped part piece covering timeline `time` (µs), or null in gaps. */
export function activePartAt(pieces: readonly PartPiece[], time: number): PartPiece | null {
  for (const piece of pieces) {
    if (time >= piece.start && time < piece.end) return piece;
  }
  const last = pieces[pieces.length - 1];
  if (last && time === last.end) return last;
  return null;
}

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function firstWords(text: string, maxWords = 6): string {
  const clean = collapse(text);
  if (!clean) return "";
  const words = clean.split(" ");
  if (words.length <= maxWords) return clean;
  return `${words.slice(0, maxWords).join(" ")}…`;
}

function fileBasename(p: string): string {
  const base = p.split("/").pop() || p;
  return base;
}

function tableColumns(rows: string[][]) {
  const header = rows[0] ?? [];
  let scriptCol = header.findIndex((h) => SCRIPT_HEADER.test(h.trim()));
  let sectionCol = header.findIndex((h) => SECTION_HEADER.test(h.trim()));
  if (scriptCol < 0) scriptCol = header.length > 1 ? 1 : 0;
  if (sectionCol < 0 && scriptCol > 0) sectionCol = 0;
  return { scriptCol, sectionCol };
}

function diffFallbackText(part: Part): string {
  const draft = part.diff
    .filter((d) => d.op === "equal" || d.op === "delete")
    .map((d) => d.text)
    .join("");
  if (draft.trim()) return draft;
  return part.diff.map((d) => d.text).join("");
}

function splitNoteLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Extracts display label, section, script snippet, Page notes and attached files for one part. */
export function partDisplay(part: Part, page: Page | null, prevSection?: string): PartDisplay {
  let section = part.section?.trim() || "";
  let scriptText = "";
  const pageNotes: string[] = [];
  const attachedFiles: string[] = [];

  if (page) {
    const from = part.from;
    if ("blockId" in from) {
      const b = page.blocks.find((x) => x.id === from.blockId);
      if (b?.type === "table" && b.rows?.length) {
        const hdr = b.header !== false ? 1 : 0;
        const dataCount = Math.max(0, b.rows.length - hdr);
        const ids =
          b.rowIds?.length === dataCount
            ? b.rowIds
            : Array.from({ length: dataCount }, (_, i) => `r${i + 1}`);
        const dataIdx = from.rowId ? ids.indexOf(from.rowId) : -1;
        const r = dataIdx >= 0 ? dataIdx + hdr : -1;
        if (r >= 0 && r < b.rows.length) {
          const { scriptCol, sectionCol } = tableColumns(b.rows);
          if (!section && sectionCol >= 0) {
            const anchor = cellAt(b, r, sectionCol);
            section = (b.rows[anchor.r]?.[anchor.c] ?? "").trim();
          }
          const scriptAnchor = cellAt(b, r, scriptCol);
          scriptText = (b.rows[scriptAnchor.r]?.[scriptAnchor.c] ?? "").trim();

          const seenAnchors = new Set<string>();
          for (let c = 0; c < b.rows[r].length; c++) {
            if (c === scriptCol || c === sectionCol) continue;
            const anchor = cellAt(b, r, c);
            const key = `${anchor.r}:${anchor.c}`;
            if (seenAnchors.has(key)) continue;
            seenAnchors.add(key);
            const val = (b.rows[anchor.r]?.[anchor.c] ?? "").trim();
            if (val) pageNotes.push(...splitNoteLines(val));
          }
          for (const f of b.files ?? []) {
            if (f.r === r) {
              for (const p of f.paths) attachedFiles.push(fileBasename(p));
            }
          }
        }
      } else if (b) {
        scriptText = blockText(b);
      }
    } else if ("headingId" in from) {
      const idx = page.blocks.findIndex((x) => x.id === from.headingId);
      if (idx >= 0) {
        const heading = page.blocks[idx];
        if (!section) section = (heading.text ?? "").trim();
        const body: Block[] = [];
        for (let i = idx + 1; i < page.blocks.length; i++) {
          if (page.blocks[i].type === "heading") break;
          body.push(page.blocks[i]);
        }
        for (const blk of body) {
          if (blk.type === "file" || blk.type === "image" || blk.type === "video") {
            if (blk.name || blk.path) attachedFiles.push(blk.name || fileBasename(blk.path || ""));
          } else {
            const t = blockText(blk).trim();
            if (!t) continue;
            if (!scriptText) scriptText = t;
            else pageNotes.push(...splitNoteLines(t));
          }
        }
      }
    }
  }

  if (!scriptText) scriptText = diffFallbackText(part);

  const snippet = collapse(scriptText);
  const showSection = Boolean(section) && section !== (prevSection ?? "");
  const label = showSection ? section : firstWords(snippet, 6) || part.name?.trim() || section || "Part";

  return { label, section, showSection, snippet, pageNotes, attachedFiles };
}

/** Formats integer microseconds as `m:ss` (or `h:mm:ss` for >= 1 hour). */
export function formatPartTime(us: number): string {
  const totalSec = Math.max(0, Math.floor(us / 1_000_000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatFactor(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return `${rounded}×`;
}

/** Formats a helper's pick proposal for compact display in the Parts view. */
export function formatPickSummary(
  pick: PartPick,
  assets: readonly Pick<Asset, "id" | "name">[],
): PartPickSummary {
  const asset = assets.find((a) => a.id === pick.assetId);
  const assetName = asset?.name || pick.assetId;
  const range = `${formatPartTime(pick.in)}–${formatPartTime(pick.out)}`;
  const details: string[] = [];
  if (pick.note?.trim()) details.push(pick.note.trim());
  else if (pick.crop) details.push("crop");
  if (pick.speed !== undefined && Math.abs(pick.speed - 1) > 0.01) details.push(formatFactor(pick.speed));
  if (pick.zoom !== undefined && pick.zoom > 1.01) details.push(`${formatFactor(pick.zoom)} zoom`);
  return { assetName, range, details };
}

/** Resolves graphic motion IDs listed on a part against the project's motions and timeline clips. */
export function resolvePartGraphics(
  part: Part,
  project: Pick<Project, "motions" | "clips">,
): PartGraphicInfo[] {
  return part.graphics.map((id) => {
    const motion = project.motions.find((m) => m.id === id);
    const clip = project.clips.find((c) => c.motionId === id);
    return {
      id,
      name: motion?.name || clip?.name || id,
      duration: clip?.duration ?? motion?.duration ?? null,
    };
  });
}

/**
 * Browser-safe helper: maps a source-time range (integer microseconds of `assetId`)
 * onto the current timeline, surviving cuts, trims and speed changes.
 * Returns null when none of the source range is currently on the timeline.
 */
export function mapSourceRangeToTimeline(
  project: Pick<Project, "clips">,
  assetId: string,
  range: { start: number; end: number },
): { start: number; end: number } | null {
  let lo = Infinity, hi = -Infinity;
  for (const c of project.clips as Clip[]) {
    if (c.assetId !== assetId || c.sourceStream === "audio") continue;
    const rate = c.speed ?? 1;
    const clipSrcStart = c.in;
    const clipSrcEnd = c.in + Math.round(c.duration * rate);
    const ovStart = Math.max(range.start, clipSrcStart);
    const ovEnd = Math.min(range.end, clipSrcEnd);
    if (ovEnd <= ovStart) continue;
    const tlStart = c.start + Math.round((ovStart - clipSrcStart) / rate);
    const tlEnd = c.start + Math.round((ovEnd - clipSrcStart) / rate);
    if (tlStart < lo) lo = tlStart;
    if (tlEnd > hi) hi = tlEnd;
  }
  if (!Number.isFinite(lo) || hi <= lo) return null;
  return { start: lo, end: hi };
}
