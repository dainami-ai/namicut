import type { Project, Rect } from "./index";
import {
  PART_STATUSES,
  cleanPlacement,
  partIdForFrom,
  validateParts,
  type CropRect,
  type Part,
  type PartPick,
  type PartPlacement,
  type PartStatus,
  type PartsBody,
  type PartsFile,
} from "./parts";

/**
 * Stage 5 pure helpers for Edit from Page: lock-free part proposal updates, progress summary,
 * source-to-timeline range mapping, Review-note routing, pick timing math, and the Start-edit instruction.
 */

export type PartWriteOp =
  | {
      op: "update";
      id: string;
      status?: PartStatus;
      helper?: string | null;
      notes?: string[];
      addNotes?: string[];
      picks?: PartPick[];
      graphics?: string[];
      name?: string;
      section?: string;
      /** Set by the lead's placement (null clears it). */
      placed?: PartPlacement | null;
    }
  | {
      op: "propose";
      id?: string;
      name: string;
      section?: string;
      source?: { start: number; end: number } | null;
      status?: PartStatus;
      helper?: string;
      notes?: string[];
      picks?: PartPick[];
      graphics?: string[];
    };

export type PartsProgress = {
  total: number;
  placed: number;
  working: number;
  needsUser: number;
  waiting: number;
  /** Distinct helper names currently marked Working on at least one part. */
  helpers: string[];
  picksCount: number;
  graphicsCount: number;
};

export type MappedSegment = { start: number; end: number; clipId: string };
export type MappedRange = { start: number; end: number; segments: MappedSegment[] };

export type RoutedReview = {
  id: string;
  text: string;
  time: number;
  end?: number;
  status: string;
};

/** Applies one or more part updates/proposals atomically while preserving match data (source, diff, repeats, added). */
export function applyPartsOps(file: PartsFile, ops: PartWriteOp[], defaultHelper?: string): PartsBody {
  if (!Array.isArray(ops) || ops.length === 0) throw new Error("Provide at least one part update in ops");
  if (ops.length > 200) throw new Error("Up to 200 part edits per write");
  const parts = file.parts.map((p) => ({
    ...p,
    notes: [...p.notes],
    picks: p.picks.map((k) => ({ ...k, ...(k.crop ? { crop: { ...k.crop } } : {}) })),
    graphics: [...p.graphics],
  }));

  for (const op of ops) {
    if (!op || typeof op !== "object") throw new Error("Invalid part edit");
    if (op.op === "update") {
      const idx = parts.findIndex((p) => p.id === op.id);
      if (idx < 0) throw new Error(`Part not found: ${String(op.id)}`);
      const cur = parts[idx];
      const next: Part = { ...cur };
      if (op.status !== undefined) {
        if (!PART_STATUSES.includes(op.status))
          throw new Error(`Part status must be one of: ${PART_STATUSES.join(", ")}`);
        next.status = op.status;
      }
      if (op.helper === null || op.helper === "") delete next.helper;
      else if (op.helper !== undefined) next.helper = op.helper;
      else if (op.status === "working" && !next.helper && defaultHelper) next.helper = defaultHelper;

      if (op.notes !== undefined) next.notes = [...op.notes];
      if (op.addNotes !== undefined) {
        if (!Array.isArray(op.addNotes)) throw new Error("addNotes must be a list of strings");
        next.notes = [...next.notes, ...op.addNotes];
      }
      if (op.picks !== undefined) next.picks = op.picks.map((k) => ({ ...k, ...(k.crop ? { crop: { ...k.crop } } : {}) }));
      if (op.graphics !== undefined) next.graphics = [...op.graphics];
      if (op.placed === null) delete next.placed;
      else if (op.placed !== undefined) next.placed = cleanPlacement(op.placed);
      if (op.name !== undefined) {
        if (op.name === "") delete next.name;
        else next.name = op.name;
      }
      if (op.section !== undefined) {
        if (op.section === "") delete next.section;
        else next.section = op.section;
      }
      parts[idx] = next;
    } else if (op.op === "propose") {
      const from = { proposed: true as const };
      const id = op.id ?? partIdForFrom(from);
      if (parts.some((p) => p.id === id)) throw new Error(`Part already exists: ${id}`);
      const part: Part = {
        id,
        from,
        ...(op.section ? { section: op.section } : {}),
        ...(op.name ? { name: op.name } : {}),
        source: op.source ?? null,
        diff: [],
        status: op.status ?? "waiting",
        ...(op.helper ? { helper: op.helper } : op.status === "working" && defaultHelper ? { helper: defaultHelper } : {}),
        notes: op.notes ? [...op.notes] : [],
        picks: op.picks ? op.picks.map((k) => ({ ...k, ...(k.crop ? { crop: { ...k.crop } } : {}) })) : [],
        graphics: op.graphics ? [...op.graphics] : [],
      };
      parts.push(part);
    } else {
      throw new Error(`Unknown part edit: ${String((op as any).op)}`);
    }
  }

  const body: PartsBody = {
    film: file.film,
    ...(file.matchedAt ? { matchedAt: file.matchedAt } : {}),
    parts,
    ...(file.extraLines?.length ? { extraLines: file.extraLines } : {}),
  };
  const checked = validateParts({ ...body, schemaVersion: 1, version: file.version, updatedAt: file.updatedAt });
  const { schemaVersion: _s, version: _v, updatedAt: _u, ...cleanBody } = checked;
  return cleanBody;
}

/** Summarizes part statuses, active working helpers, and total picks/graphics for the Page progress card. */
export function summarizePartsProgress(file: Pick<PartsFile, "parts">): PartsProgress {
  let placed = 0, working = 0, needsUser = 0, waiting = 0, picksCount = 0, graphicsCount = 0;
  const helpers = new Set<string>();
  for (const p of file.parts) {
    if (p.status === "placed") placed++;
    else if (p.status === "working") {
      working++;
      if (p.helper) helpers.add(p.helper);
    } else if (p.status === "needs-user") needsUser++;
    else waiting++;
    picksCount += p.picks.length;
    graphicsCount += p.graphics.length;
  }
  return {
    total: file.parts.length,
    placed,
    working,
    needsUser,
    waiting,
    helpers: [...helpers],
    picksCount,
    graphicsCount,
  };
}

/** Maps a source time range (microseconds of `assetId`) through live timeline clips, accounting for cuts and speed. */
export function sourceRangeToTimeline(
  project: Pick<Project, "clips">,
  assetId: string,
  range: { start: number; end: number },
): MappedRange | null {
  if (!assetId || range.end <= range.start) return null;
  const segments: MappedSegment[] = [];
  const clips = project.clips
    .filter((c) => c.assetId === assetId && c.duration > 0)
    .sort((a, b) => a.start - b.start);

  for (const c of clips) {
    const speed = c.speed && c.speed > 0 ? c.speed : 1;
    const clipSrcStart = c.in;
    const clipSrcEnd = c.in + c.duration * speed;
    const lo = Math.max(range.start, clipSrcStart);
    const hi = Math.min(range.end, clipSrcEnd);
    if (hi <= lo) continue;
    const start = Math.max(c.start, Math.min(c.start + c.duration, c.start + Math.round((lo - clipSrcStart) / speed)));
    const end = Math.max(start, Math.min(c.start + c.duration, c.start + Math.round((hi - clipSrcStart) / speed)));
    if (end > start) segments.push({ start, end, clipId: c.id });
  }
  if (!segments.length) return null;
  return {
    start: segments[0].start,
    end: segments[segments.length - 1].end,
    segments,
  };
}

/** Routes open/prepared Review notes whose timeline time falls inside a part's mapped range to that part. */
export function routeReviewsToParts(
  project: Pick<Project, "clips" | "reviews">,
  file: Pick<PartsFile, "film" | "parts">,
): Record<string, RoutedReview[]> {
  const out: Record<string, RoutedReview[]> = {};
  if (!file.film || !project.reviews?.length || !file.parts.length) return out;
  const active = project.reviews.filter((r) => r.status === "open" || r.status === "prepared");
  if (!active.length) return out;

  const mapped = file.parts
    .map((part) => ({
      part,
      range: part.source ? sourceRangeToTimeline(project, file.film!, part.source) : null,
    }))
    .filter((x): x is { part: Part; range: MappedRange } => x.range !== null);

  for (const note of active) {
    const t0 = note.current?.time ?? note.time;
    const t1 = note.end !== undefined && note.end > t0 ? note.end : t0;
    const targets: string[] = [];
    for (const { part, range } of mapped) {
      const hit =
        t1 > t0
          ? range.segments.some((s) => s.start < t1 && s.end > t0)
          : range.segments.some((s) => t0 >= s.start && t0 < s.end);
      if (hit) targets.push(part.id);
    }
    // Fall back to inclusive end boundary for point notes sitting right on a part's final microsecond.
    if (!targets.length && t1 === t0) {
      const edge = mapped.find(({ range }) => range.segments.some((s) => t0 === s.end));
      if (edge) targets.push(edge.part.id);
    }
    for (const partId of targets) {
      (out[partId] ||= []).push({
        id: note.id,
        text: note.text,
        time: t0,
        ...(note.end !== undefined ? { end: note.end } : {}),
        status: note.status,
      });
    }
  }
  return out;
}

/** Converts a PartPick CropRect `{x,y,w,h}` to NamiCut's `Clip.crop` Rect `{x,y,width,height}`. */
export function cropToRect(crop: CropRect): Rect {
  return { x: crop.x, y: crop.y, width: crop.w, height: crop.h };
}

/**
 * Computes clip placement timing for a picked source range `[in, out]` against a spoken/target range.
 * When `speed` is omitted, fits the picked range to the target duration (clamped to NamiCut's 0.25×–4× range).
 */
export function computePickClipTiming(
  pick: Pick<PartPick, "in" | "out" | "speed">,
  target: { start: number; duration: number },
): { start: number; in: number; duration: number; speed: number } {
  const srcSpan = pick.out - pick.in;
  if (!Number.isFinite(srcSpan) || srcSpan <= 0) throw new Error("Pick out must be after in");
  if (!Number.isFinite(target.duration) || target.duration <= 0) throw new Error("Target duration must be positive");
  const rawSpeed = pick.speed ?? srcSpan / target.duration;
  const speed = Math.max(0.25, Math.min(4, Math.round(rawSpeed * 100) / 100));
  const maxDuration = Math.max(1, Math.floor(srcSpan / speed));
  const duration = Math.max(1, Math.min(Math.round(target.duration), maxDuration));
  return {
    start: Math.max(0, Math.round(target.start)),
    in: Math.max(0, Math.round(pick.in)),
    duration,
    speed,
  };
}

/** One ready-to-paste instruction for the user's connected agent ("Start edit…"). */
export function startEditInstruction(opts: {
  projectId: string;
  projectName: string;
  styleName?: string | null;
  total: number;
  waiting: number;
  needsUser: number;
}): string {
  const styleLine = opts.styleName
    ? `Use the project's pinned style "${opts.styleName}" (read its kit, open menu, sounds, screen look and tastes via editor_project_context). Treat counts, rhythms and sound placements as defaults you can override with a one-line reason.`
    : `Read editor_project_context for any pinned style or instructions. Treat style counts and rhythms as defaults you can override with a one-line reason.`;
  const counts = `${opts.total} parts total (${opts.waiting} waiting${opts.needsUser ? `, ${opts.needsUser} need user input` : ""}).`;
  return [
    `Edit "${opts.projectName}" (projectId: "${opts.projectId}") from its Page in NamiCut. ${counts}`,
    `1. Read editor_guide ("Edit from Page"), editor_page_read, editor_parts_read, and editor_project_context with projectId and editing "plan". Decide what viewers need to see or hear in each passage.`,
    `2. ${styleLine}`,
    `3. Work in parallel: split the remaining parts across helper sessions (each with its own NAMICUT_SESSION). Helpers only propose (no edit lock): search Materials with editor_source_search, inspect frames with editor_source_frames, use editing "design" for treatments, preserve clear footage and listening passages, and save picks, notes and status ("working", or "needs-user" with a clear question if something is missing) via editor_parts_write (retry with the new version if "Parts changed").`,
    `4. One lead session places each ready part in one undoable step via editor_part_place (picked source range + crop/speed/zoom, graphic from the style pack, sound, and screen look), uses editing "review" with editor_frame and editor_preview to check playback, and leaves status "placed".`,
    `5. If editor_parts_read shows open Review notes on a part, route those to that part's helper so only that part is redone. If NamiCut says "Stopped by the user in NamiCut", stop immediately and ask me.`,
  ].join("\n");
}
