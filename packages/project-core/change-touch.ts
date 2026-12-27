import type { Command, Project } from "./index";
import { apply } from "./index";

/**
 * What one change touched: which objects (by kind and id), which timeline seconds, and where a
 * cut or insert moved the timeline (ripple). Clips, captions and other timed items that only slid
 * because of that ripple are not counted as touched.
 */
export type TouchKind =
  | "clip" | "layout" | "zoom" | "motion" | "caption" | "word" | "comment" | "review" | "removedMedia"
  | "track" | "asset" | "scene" | "take" | "spacing" | "setting" | "order";
export type TouchedObject = { kind: TouchKind; id: string };
export type Touches = {
  objects: TouchedObject[];
  /** Timeline microseconds this change affected, in the timeline before the change. */
  range?: { start: number; end: number };
  /** The timeline moved from `at` by `delta` microseconds (negative = shorter). */
  ripple?: { at: number; delta: number };
  /** A project-wide setting changed (canvas, layout/zoom/cursor/caption style, background, guidance). */
  wholeVideo: boolean;
};

/** Any other top-level field (canvas, layout/zoom/cursor style, captionsEnabled, library, ...) is a setting.
 * Every setting but the video's name changes the whole video. */
const IGNORED = new Set(["schemaVersion", "id", "revision", "createdAt", "updatedAt"]);
const COLLECTIONS: Record<string, TouchKind> = {
  clips: "clip", layouts: "layout", zooms: "zoom", motions: "motion", captions: "caption", transcript: "word",
  comments: "comment", reviews: "review", removedMedia: "removedMedia", tracks: "track", assets: "asset",
  scenes: "scene", takes: "take",
};
/** Collections placed on the timeline, with the field that holds their start. Zooms and words use source time. */
const TIMED: Record<string, "start" | "time"> = { clips: "start", layouts: "start", captions: "start", comments: "time", reviews: "time" };

type Item = { id: string; [key: string]: any };
type Span = { start: number; end: number };

function span(kind: string, item: Item): Span | undefined {
  const field = TIMED[kind];
  if (!field) return undefined;
  const start = item[field];
  if (typeof start !== "number") return undefined;
  const end = typeof item.duration === "number" ? start + item.duration : typeof item.end === "number" ? item.end : start;
  return { start, end: Math.max(start, end) };
}

/** The part of a timed item's span that really changed: a tail trim only touches the tail. */
function changedSpan(kind: string, a: Item, b: Item): Span | undefined {
  const x = span(kind, a), y = span(kind, b);
  if (!x || !y) return x || y;
  if (x.start === y.start && a.in === b.in && x.end !== y.end) return { start: Math.min(x.end, y.end), end: Math.max(x.end, y.end) };
  if (x.end === y.end && x.start !== y.start && a.in !== b.in) return { start: Math.min(x.start, y.start), end: Math.max(x.start, y.start) };
  return { start: Math.min(x.start, y.start), end: Math.max(x.end, y.end) };
}

function onlySlid(kind: string, a: Item, b: Item) {
  const field = TIMED[kind];
  if (!field || a[field] === b[field]) return false;
  return JSON.stringify({ ...a, [field]: 0 }) === JSON.stringify({ ...b, [field]: 0 });
}

/** Ids of a list in stored order. */
export const idsOf = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((x) => x && typeof x.id === "string").map((x) => x.id) : [];
/** The ids of `a` that are also in `b`, in `a`'s order: compares order without counting added or removed items. */
export const sharedOrder = (a: string[], b: string[]) => {
  const keep = new Set(b);
  return a.filter((id) => keep.has(id));
};
/** Collections whose stored order means something (the lane stack), touched as `order:<field>`. */
export const ORDERED = new Set(["tracks"]);

function byId(list: unknown): Map<string, Item> {
  const m = new Map<string, Item>();
  if (Array.isArray(list)) for (const x of list) if (x && typeof x === "object" && typeof (x as Item).id === "string") m.set((x as Item).id, x as Item);
  return m;
}

export function touches(before: Project, after: Project, exactMoves = false): Touches {
  const objects: TouchedObject[] = [];
  const spans: Span[] = [];
  const slid: { kind: string; a: Item; b: Item }[] = [];
  let wholeVideo = false;
  let clipBoundaryChanged = false;
  const b = before as any, f = after as any;
  for (const key of new Set([...Object.keys(b), ...Object.keys(f)])) {
    if (IGNORED.has(key)) continue;
    const kind = COLLECTIONS[key];
    if (!kind) {
      if (key === "transcriptSpacing") {
        const x = b[key] || {}, y = f[key] || {};
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) objects.push({ kind: "spacing", id: k });
        continue;
      }
      if (JSON.stringify(b[key]) === JSON.stringify(f[key])) continue;
      objects.push({ kind: "setting", id: key });
      if (key !== "name") wholeVideo = true;
      continue;
    }
    if (b[key] === f[key]) continue;
    if (ORDERED.has(key)) {
      const ia = idsOf(b[key]), ib = idsOf(f[key]);
      if (JSON.stringify(sharedOrder(ia, ib)) !== JSON.stringify(sharedOrder(ib, ia))) objects.push({ kind: "order", id: key });
    }
    const x = byId(b[key]), y = byId(f[key]);
    for (const [id, a] of x) {
      const n = y.get(id);
      if (!n) {
        if (key === "clips") clipBoundaryChanged = true;
        objects.push({ kind, id });
        const s = span(key, a);
        if (s) spans.push(s);
        continue;
      }
      if (a === n) continue;
      if (key === "clips" && (a.in !== n.in || a.duration !== n.duration)) clipBoundaryChanged = true;
      const sa = JSON.stringify(a), sb = JSON.stringify(n);
      if (sa === sb) continue;
      if (onlySlid(key, a, n)) slid.push({ kind: key, a, b: n });
      else {
        objects.push({ kind, id });
        const s = changedSpan(key, a, n);
        if (s) spans.push(s);
      }
    }
    for (const [id, n] of y) {
      if (x.has(id)) continue;
      if (key === "clips") clipBoundaryChanged = true;
      objects.push({ kind, id });
      const s = span(key, n);
      if (s) spans.push(s);
    }
  }
  // Property edits alongside explicit moves are not ripple cuts.
  let ripple: Touches["ripple"];
  if (!exactMoves && slid.length && (clipBoundaryChanged || objects.some(o => o.kind === "removedMedia"))) {
    let at = Infinity, last = slid[0];
    for (const s of slid) {
      const field = TIMED[s.kind];
      const delta = s.b[field] - s.a[field];
      at = Math.min(at, s.a[field] + Math.min(delta, 0));
      if (s.a[field] >= last.a[TIMED[last.kind]]) last = s;
    }
    if (spans.length) at = Math.min(at, Math.min(...spans.map((s) => s.start)));
    const lf = TIMED[last.kind];
    ripple = { at: Math.max(0, at), delta: last.b[lf] - last.a[lf] };
  }
  // A batch can cut several gaps. Keep the trailing ripple for stale-edit
  // checks, but save exact positions for items that moved by a different amount.
  for (const s of slid) {
    const field = TIMED[s.kind];
    if (ripple && s.b[field] - s.a[field] === ripple.delta) continue;
    objects.push({ kind: COLLECTIONS[s.kind], id: s.a.id });
    spans.push(changedSpan(s.kind, s.a, s.b)!);
  }
  const range = spans.length
    ? { start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) }
    : undefined;
  return { objects, ...(range ? { range } : {}), ...(ripple ? { ripple } : {}), wholeVideo };
}

/** The saved before/after of only the objects a change touched (settings by key), for later undo. */
export function touchedValues(project: Project, t: Touches, other?: Project) {
  const out: Record<string, Record<string, unknown>> = {};
  const p = project as any;
  const field = Object.fromEntries(Object.entries(COLLECTIONS).map(([k, v]) => [v, k]));
  for (const o of t.objects) {
    const bucket = (out[o.kind] ??= {});
    if (o.kind === "setting") bucket[o.id] = p[o.id] ?? null;
    else if (o.kind === "spacing") bucket[o.id] = p.transcriptSpacing?.[o.id] ?? null;
    else if (o.kind === "order") bucket[o.id] = idsOf(p[o.id]);
    else bucket[o.id] = (p[field[o.kind]] as Item[] | undefined)?.find((x) => x.id === o.id) ?? null;
  }
  // Keep the original slots for removed items. In particular, grouped redo
  // must not append an earlier zoom after a later overlapping one.
  if (other) {
    const all = other as any;
    for (const f of new Set(t.objects.map(o => field[o.kind]).filter(Boolean))) {
      const here = idsOf(p[f]), there = new Set(idsOf(all[f]));
      if (here.some(id => !there.has(id))) (out.order ??= {})[f] = here;
    }
  }
  // A lane that comes back (undo of a delete, redo of an add) needs its old place: keep the lane order with it.
  for (const f of ORDERED)
    if (t.objects.some((o) => field[o.kind] === f)) (out.order ??= {})[f] ??= idsOf(p[f]);
  return out;
}

const key = (o: TouchedObject) => `${o.kind}:${o.id}`;

/** Why a change made on an older revision would clash with one made since: same object, or a ripple at/before its seconds. */
export function clash(mine: Touches, theirs: Touches): { objects: TouchedObject[]; ripple?: boolean } | null {
  const seen = new Set(theirs.objects.map(key));
  const objects = mine.objects.filter((o) => seen.has(key(o)));
  const ripple = !!(theirs.ripple && mine.range && theirs.ripple.at < mine.range.end);
  return objects.length || ripple ? { objects, ...(ripple ? { ripple } : {}) } : null;
}

/** Who made a change. Agents keep their session, app name, numbered label ("Codex 2") and colour index. */
export type ChangeOwner =
  | { kind: "user" }
  | { kind: "agent"; sessionId?: string; client: string; label?: string; color?: number; team?: string; helper?: string };

/** A change as the stale-edit check sees it. Every revision bump (commit, undo, redo) gets one. */
export type Receipt = {
  id: string;
  revision: number;
  kind: "commit" | "undo" | "redo";
  at: string;
  owner: ChangeOwner;
  summary: string;
  touches: Touches;
  /** The agent call that made it (in memory only), so the call can return its changeId. */
  callId?: string;
  /** Set on an undo or redo of earlier changes (by receipt or the plain history): which changes it took back or put back. */
  action?: "undo" | "redo";
  targets?: string[];
  /** Clean up: its files went to the Trash, so neither it nor any change before it can be undone or redone. */
  final?: true;
};

/** Receipts kept in memory and in the change list. */
export const RECEIPT_LIMIT = 500;
export const newChangeId = () => "c_" + globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 10);

const USER_SUMMARIES: Record<string, string> = {
  guidanceSelect: "Selected project style",
  applyWalkthrough: "Applied a walkthrough",
  rename: "Renamed the video",
  split: "Split a clip",
  cutWords: "Cut words",
  cutRange: "Cut a section",
  remove: "Removed a clip",
  patch: "Adjusted a clip",
  speedRamp: "Speed ramp",
  speed: "Changed clip speed",
  duplicate: "Duplicated a clip",
  insert: "Added a clip",
  import: "Imported media",
  motion: "Added a graphic",
  graphicStyle: "Restyled matching graphics",
  motionUpdate: "Changed a graphic",
  motionSourceUpdate: "Updated a graphic's source",
  captions: "Made captions",
  caption: "Edited a caption",
  removeCaption: "Removed a caption",
  canvas: "Changed the canvas",
  transcript: "Updated the transcript",
  wordText: "Corrected a word",
  restoreMedia: "Restored a removed section",
  reviewDeleteComment: "Deleted an earlier note",
  reviewBatch: "Saved a review pass",
  reviewDelete: "Deleted review notes",
  reviewSave: "Saved a review note",
  reviewStatus: "Updated a review note",
  placePart: "Placed a part",
  forgetAssets: "Cleaned up unused files",
  adjustAdd: "Added an adjustment",
  effectAdd: "Added an effect",
  effectUpdate: "Changed an effect",
  effectRemove: "Removed an effect",
  maskAdd: "Added a mask",
  maskUpdate: "Changed a mask",
  maskRemove: "Removed a mask",
  background: "Changed the background",
  gradeSave: "Saved a grade",
  gradeApply: "Applied a grade",
  gradeRemove: "Removed a grade",
  sound: "Changed sound", audioApply: "Used processed voice",
  lookSave: "Saved a look",
  lookApply: "Applied a look",
};

/** The sentence shown for a change: the agent's own summary, else a plain default. */
export function changeSummary(change: { kind?: string; command?: string; meta?: { summary?: string } }) {
  const own = change.meta?.summary?.replace(/\s+/g, " ").trim().slice(0, 200);
  if (own) return own;
  if (change.kind === "undo") return "Undo";
  if (change.kind === "redo") return "Redo";
  const type = change.command || "";
  if (USER_SUMMARIES[type]) return USER_SUMMARIES[type];
  if (type.startsWith("layout")) return "Changed the layout";
  if (type.startsWith("track") || type === "overlayTrack" || type === "removeTrack" || type === "moveTrack") return "Changed a track";
  return "Edited the video";
}

export const NOUNS: Record<TouchKind, string> = {
  clip: "clip", layout: "layout section", zoom: "zoom", motion: "graphic", caption: "caption", word: "word",
  comment: "comment", review: "review note", removedMedia: "removed section", track: "track", asset: "media file",
  scene: "scene", take: "take", spacing: "transcript spacing", setting: "setting", order: "lane order",
};
export const clock = (us: number) => {
  const s = Math.max(0, Math.round(us / 100_000) / 10), m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
};
export const ago = (at: string, now: number) => {
  const s = Math.max(0, Math.round((now - Date.parse(at)) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
export const ownerName = (o: ChangeOwner) => (o.kind === "user" ? "The user" : o.label || o.client || "An agent");

/** A refused out-of-date write: what changed since the revision the caller read. */
export class ChangedError extends Error {
  readonly code = "changed";
  constructor(
    message: string,
    readonly changes: { changeId: string; who: string; summary: string; ago: string }[],
  ) {
    super(message);
  }
}

/**
 * Lets a write made on an older revision through when nothing since then touched the same objects and no ripple
 * since then landed at or before its seconds. Returns the revision to apply on, or throws ChangedError.
 * Called inside the project's write queue, so nothing commits in between.
 * `own`: revisions the writer had already applied on its side when it made this edit.
 */
export function rebase(project: Project, receipts: Receipt[], command: Command, revision: number, now = Date.now(), own?: ReadonlySet<number>): number {
  if (!Number.isInteger(revision) || revision >= project.revision) return revision;
  if (command.type === "graphicStyle") throw new Error("Project changed. Check graphic matches again.");
  if (command.type === "applyWalkthrough") throw new Error("Project changed. Review the walkthrough cues again.");
  const since = receipts.filter((r) => r.revision > revision && r.revision <= project.revision);
  if (since.length !== project.revision - revision || new Set(since.map((r) => r.revision)).size !== since.length)
    throw new Error(`Project changed: expected revision ${revision}, current ${project.revision}. Read it again before editing.`);
  const others = own ? since.filter((r) => !own.has(r.revision)) : since;
  if (!others.length) return project.revision;
  const dry = apply(project, command, project.revision);
  if (dry === project) return project.revision;
  const mine = touches(project, dry);
  const hits = others.flatMap((r) => {
    const c = clash(mine, r.touches);
    return c ? [{ r, c }] : [];
  });
  if (!hits.length) return project.revision;
  const lines = hits.map(({ r, c }) => {
    const what = c.objects.length
      ? `changed the same ${[...new Set(c.objects.map((o) => (o.kind === "setting" ? `setting "${o.id}"` : NOUNS[o.kind])))].join(", ")}`
      : `moved the timeline at ${clock(r.touches.ripple!.at)} (${r.touches.ripple!.delta > 0 ? "+" : "-"}${(Math.abs(r.touches.ripple!.delta) / 1e6).toFixed(1)} s), before the seconds you edit`;
    return `${ownerName(r.owner)} ${what} ${ago(r.at, now)}: "${r.summary}" (${r.id}).`;
  });
  throw new ChangedError(
    `Not applied: the video changed since revision ${revision} and those changes clash with this edit. ${lines.join(" ")} Read again (editor_state) and retry.`,
    hits.map(({ r }) => ({ changeId: r.id, who: ownerName(r.owner), summary: r.summary, ago: ago(r.at, now) })),
  );
}
