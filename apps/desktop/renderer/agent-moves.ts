import type { Project } from "../../../packages/project-core/index";

/**
 * What an edit did to the timeline, read from the project before and after it. It does not matter how the edit was
 * made (an agent's connection, the command line tool, an undo): if blocks changed, there is something to play.
 */
export type Job = "Cuts" | "B-roll" | "Graphics" | "Captions" | "Layout" | "Sound" | "Effects";
export type Act = {
  kind: "add" | "cut" | "remove" | "trim" | "move" | "change";
  /** The blocks it plays on. A picture and its linked sound go together, picture first. A cut has both halves. */
  ids: string[];
  /** Track id, "captions", "layouts" or "zooms". */
  lane: string;
  /** Where the block is now, timeline µs (a removed one: where it was; a cut: the cut). Zooms sit in source time: null. */
  start: number | null;
  end: number | null;
  /** Move: where it started before. Trim: how long it was. */
  was?: number;
  /** Trim: the edge that moved. */
  edge?: "start" | "end";
  /** Cut or trim: footage taken out there, µs. It closes. */
  gone?: number;
  job: Job;
};
export type Moves = {
  acts: Act[];
  /** Blocks carried along by an edit before them: how far from their new place they were, µs. */
  slides: Map<string, number>;
  /** Transcript words that changed. */
  words: string[];
};

type Block = { id: string; start: number; duration?: number; end?: number; in?: number; speed?: number; trackId?: string; assetId?: string; motionId?: string; linkId?: string | null };
type Item = { id: string; lane: string; start: number; duration: number; in: number; speed: number; source?: string; link: string; value: Block; job: Job; back: boolean };
const LANES = { captions: "captions", layouts: "layouts", zooms: "zooms" } as const;
const PLACE = new Set(["start", "duration", "in", "trackId", "captionLineage", "needsSync"]);
const end = (i: Item) => i.start + i.duration;

function collect(p: Project, list: readonly Block[], of: "clips" | keyof typeof LANES): Map<string, Item> {
  const kinds = new Map(p.tracks.map((t) => [t.id, t.kind]));
  return new Map(list.map((v) => {
    const track = v.trackId ?? "", sound = of === "clips" && kinds.get(track) === "audio";
    const job: Job = of === "captions" ? "Captions" : of !== "clips" ? "Layout" : v.motionId ? "Graphics" : sound ? "Sound" : kinds.get(track) === "motion" ? "B-roll" : "Cuts";
    return [v.id, { id: v.id, lane: of === "clips" ? track : LANES[of], start: v.start, duration: of === "zooms" ? v.end! - v.start : v.duration!, in: v.in ?? 0, speed: v.speed ?? 1,
      source: of === "clips" ? v.assetId ?? v.motionId : of, link: v.linkId || v.id, value: v, job, back: sound }];
  }));
}
/** Something other than its place changed (unchanged parts are the very same objects, see same-parts.ts). */
const restyled = (a: Record<string, unknown>, b: Record<string, unknown>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !PLACE.has(k) && a[k] !== b[k]);

export function planMoves(before: Project, after: Project): Moves {
  const acts: Act[] = [], slides = new Map<string, number>(), words: string[] = [];
  const add = (i: Item, act: Partial<Act> & Pick<Act, "kind">) => {
    const zoom = i.lane === "zooms", start = zoom ? null : i.start, stop = zoom ? null : end(i);
    // A picture and its linked sound are one edit.
    const twin = i.value.linkId && acts.find((a) => a.kind === act.kind && a.start === (act.start ?? start) && links.get(a) === i.link);
    if (twin) { i.back ? twin.ids.push(...(act.ids ?? [i.id])) : twin.ids.unshift(...(act.ids ?? [i.id])); if (!i.back) { twin.lane = i.lane; twin.job = act.job ?? i.job; } return; }
    const made: Act = { ids: [i.id], lane: i.lane, start, end: stop, job: i.job, ...act };
    acts.push(made);
    links.set(made, i.link);
  };
  const links = new Map<Act, string>();
  const redrawn = new Set<string>();
  if (before.motions !== after.motions) {
    const previous = new Map(before.motions.map(m => [m.id, m]));
    for (const m of after.motions) if (previous.has(m.id) && previous.get(m.id) !== m) redrawn.add(m.id);
  }

  for (const of of ["clips", "captions", "layouts", "zooms"] as const) {
    const old = before[of] ?? [], now = after[of] ?? [];
    if (old === now && !(of === "clips" && redrawn.size)) continue;
    const a = collect(before, old, of), b = collect(after, now, of);
    const fresh = [...b.values()].filter((i) => !a.has(i.id)).sort((x, y) => x.start - y.start);
    const removed = [...a.values()].filter((i) => !b.has(i.id));
    const moved: Item[] = [];
    // Pieces of a clip that was cut: the first keeps its id, the rest are new and follow it.
    const pieces = new Map<string, Item>(), ends = new Map<string, Item>();
    for (const i of b.values()) {
      const o = a.get(i.id);
      if (o && o.lane === i.lane && i.duration < o.duration) { pieces.set(i.id, o); ends.set(i.lane + ":" + end(i), i); }
    }
    const cut = new Set<string>(), halves = new Set<string>();
    if (of !== "captions" && of !== "zooms") for (const i of fresh) {
      const left = ends.get(i.lane + ":" + i.start), whole = left && pieces.get(left.id);
      if (!left || !whole || left.source !== i.source || (of === "layouts" ? end(whole) <= i.start : i.in < left.in + left.duration * left.speed - 2000 || i.in >= whole.in + whole.duration * whole.speed)) continue;
      const gone = of === "layouts" ? 0 : Math.max(0, (i.in - left.in - left.duration * left.speed) / left.speed);
      halves.add(i.id).add(left.id);
      cut.add(i.id);
      pieces.set(i.id, whole);
      ends.set(i.lane + ":" + end(i), i);
      if (of === "clips") { const d = whole.start + (i.in - whole.in) / whole.speed - i.start; if (Math.abs(d) > 2000) slides.set(i.id, d); }
      add(i, { kind: "cut", ids: [left.id, i.id], start: i.start, end: i.start, job: i.job, ...(gone > 2000 ? { gone } : {}) });
    }
    // Everything made again (captions from a new transcript): only what is there now plays.
    if (!(removed.length > 12 && fresh.length > 12)) for (const i of removed) add(i, { kind: "remove" });
    for (const i of fresh) if (!cut.has(i.id)) add(i, { kind: "add" });
    for (const i of b.values()) {
      const o = a.get(i.id);
      if (!o || (o.value === i.value && !(i.value.motionId && redrawn.has(i.value.motionId)))) continue;
      const looks = restyled(o.value, i.value);
      if (of === "zooms") { add(i, { kind: "change" }); continue; }
      if (o.lane !== i.lane) add(i, { kind: "add" });
      else if (Math.abs(o.duration - i.duration) > 2000 && !halves.has(i.id)) {
        const head = of === "clips" ? Math.abs(o.in - i.in) > 2000 : Math.abs(end(o) - end(i)) <= 2000, gone = o.duration - i.duration;
        add(i, { kind: "trim", was: o.duration, edge: head ? "start" : "end", ...(gone > 0 ? { gone } : {}) });
        // Its front was cut and it stayed in place: what is left comes back from where it was.
        const d = o.start + (head ? gone : 0) - i.start;
        if (Math.abs(d) > 2000) slides.set(i.id, d);
      } else if (Math.abs(o.start - i.start) > 2000) moved.push(i);
      if ((i.value.motionId && redrawn.has(i.value.motionId)) || (looks.length && !halves.has(i.id) && looks.some((k) => k !== "linkId" && k !== "instanceId")))
        add(i, { kind: "change", job: looks.includes("effects") ? "Effects"
          : of === "clips" && looks.some(k => k === "denoise" || k === "volume" || k === "muted") ? "Sound" : i.job });
    }
    if (of === "zooms") continue;
    // Without a cut or trim to follow, even a group moved together needs its own cursor.
    const ripple = acts.some(x => x.kind === "cut" || x.kind === "trim" || x.kind === "remove" || x.kind === "add");
    for (const i of moved) {
      if (ripple) slides.set(i.id, a.get(i.id)!.start - i.start);
      else add(i, { kind: "move", was: a.get(i.id)!.start });
    }
  }
  if (before.transcript !== after.transcript) {
    const old = new Map((before.transcript ?? []).map((w) => [w.id, w]));
    for (const w of after.transcript ?? []) { const o = old.get(w.id); if (o && o !== w && o.text !== w.text) words.push(w.id); }
  }
  acts.sort((x, y) => (x.start ?? 0) - (y.start ?? 0));
  return { acts, slides, words };
}

export type CursorPoint = { x: number; y: number; at: number; press?: boolean };

/** Block animations can overlap. Leave the cursor time to reach the next block before its animation starts. */
export function traceBlock(points: CursorPoint[], start: CursorPoint, end: CursorPoint) {
  const previous = points.at(-1), press = points.at(-2);
  if (previous && press && previous.at > start.at) previous.at = press.at + (start.at - press.at) * .6;
  points.push(start, end);
}
