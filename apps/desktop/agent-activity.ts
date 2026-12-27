import type { Project } from "../../packages/project-core/index";
import type { Receipt } from "../../packages/project-core/change-touch";

/** One thing an agent changed: an object by id, or a span of timeline seconds. */
export type ActivityTarget = {
  kind: "clip" | "layout" | "zoom" | "motion" | "caption" | "word" | "range";
  id?: string;
  /** Timeline microseconds (range, and where a deleted object was). */
  start?: number;
  end?: number;
  /** Deleted object: its lane, for the short ghost. */
  trackId?: string;
  gone?: boolean;
};

const COLLECTION = { clip: "clips", layout: "layouts", zoom: "zooms", motion: "motions", caption: "captions", word: "transcript" } as const;
type Lit = keyof typeof COLLECTION;
const MAX = 40;
const find = (project: Project | null | undefined, kind: Lit, id: string) =>
  ((project as any)?.[COLLECTION[kind]] as { id: string }[] | undefined)?.find((x) => x.id === id) as any;

/**
 * What an agent's write changed, from its own receipts (never a diff of the whole project, which
 * would also catch other agents' edits that landed at the same time). Deleted timed objects carry
 * where they were, so the light can leave a short ghost.
 */
export function changedTargets(receipts: Receipt[], before: Project | null | undefined, after: Project | null | undefined): ActivityTarget[] {
  const out: ActivityTarget[] = [];
  const seen = new Set<string>();
  let start = Infinity, end = -Infinity;
  for (const r of receipts) {
    for (const o of r.touches.objects) {
      if (!(o.kind in COLLECTION) || out.length >= MAX) continue;
      const kind = o.kind as Lit, key = kind + ":" + o.id;
      if (seen.has(key)) continue;
      seen.add(key);
      if (find(after, kind, o.id)) out.push({ kind, id: o.id });
      else {
        const old = find(before, kind, o.id);
        if (old && typeof old.start === "number" && typeof old.duration === "number" && kind !== "zoom" && kind !== "word")
          out.push({ kind, id: o.id, start: old.start, end: old.start + old.duration, trackId: kind === "clip" ? old.trackId : kind === "layout" ? "layouts" : "captions", gone: true });
      }
    }
    if (r.touches.range) { start = Math.min(start, r.touches.range.start); end = Math.max(end, r.touches.range.end); }
  }
  if (Number.isFinite(start)) out.push({ kind: "range", start, end: Math.max(start, end) });
  return out;
}

/** Clips a change touched (for Jump): clip-like targets still on the timeline, and where the change starts. */
export function jumpFocus(targets: ActivityTarget[]) {
  const range = targets.find((t) => t.kind === "range");
  return {
    clipIds: targets.filter((t) => !t.gone && t.id && (t.kind === "clip" || t.kind === "layout" || t.kind === "caption")).map((t) => t.id!),
    start: range?.start ?? -1,
  };
}
