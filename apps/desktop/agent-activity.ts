import type { Project } from "../../packages/project-core/index";
import type { Receipt } from "../../packages/project-core/change-touch";

/** One thing the agent light marks: an object by id, or a span of timeline seconds. */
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

/** What a read tool is looking at, when it targets something: a frame's time, a graphic, a source's clips, a span. */
export function readingTargets(method: string, args: any, project: Project | null | undefined): ActivityTarget[] {
  const frame = project ? Math.round(1_000_000 / (project.canvas?.fps || 30)) : 33_333;
  if ((method === "inspectFrame") && typeof args?.time === "number")
    return [{ kind: "range", start: args.time, end: args.time + frame }];
  if (method === "reviewResult" && typeof args?.noteId === "string") {
    const note = project?.reviews?.find((n) => n.id === args.noteId) as any;
    const t = note?.current?.time;
    return typeof t === "number" ? [{ kind: "range", start: t, end: t + frame }] : [];
  }
  if (method === "motionSource" && typeof args?.id === "string" && find(project, "motion", args.id)) return [{ kind: "motion", id: args.id }];
  if (method === "sourceFrames" && typeof args?.assetId === "string")
    return (project?.clips ?? []).filter((c) => c.assetId === args.assetId).slice(0, 8).map((c) => ({ kind: "clip" as const, id: c.id }));
  if (typeof args?.start === "number" && typeof args?.end === "number" && args.end > args.start)
    return [{ kind: "range", start: args.start, end: args.end }];
  return [];
}

/** Clips a change touched (for Jump): clip-like targets still on the timeline, and where the change starts. */
export function jumpFocus(targets: ActivityTarget[]) {
  const range = targets.find((t) => t.kind === "range");
  return {
    clipIds: targets.filter((t) => !t.gone && t.id && (t.kind === "clip" || t.kind === "layout" || t.kind === "caption")).map((t) => t.id!),
    start: range?.start ?? -1,
  };
}
