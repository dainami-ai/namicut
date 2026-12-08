import type { Caption, Clip, LayoutSegment, Project } from "./index";

/**
 * Graphics, overlays, captions and layout sections are pinned to the main footage (camera, else screen) at their
 * start point, in source time, like zooms. The pin is read from the footage under the item at edit time, so nothing
 * extra is stored and old projects open with identical timing. Items over a time with no footage keep clock time.
 */
export type Pin = { clipId: string; assetId: string; instanceId?: string; source: number };

const FOOTAGE = ["camera", "video"];
const rate = (c: Clip) => c.speed ?? 1;
const sourceEnd = (c: Clip) => c.in + Math.round(c.duration * rate(c));

/** Clips on graphics/overlay lanes follow the footage. */
export function pinnedClip(p: Pick<Project, "tracks">, c: Clip) {
  return p.tracks.find((t) => t.id === c.trackId)?.kind === "motion";
}

/** The main footage at a timeline time: the camera first, else the screen. */
export function footageAt(p: Pick<Project, "clips">, t: number): Clip | undefined {
  for (const track of FOOTAGE) {
    const c = p.clips
      .filter((c) => c.trackId === track && c.assetId && !c.motionId && c.start <= t && t < c.start + c.duration)
      .sort((a, b) => b.start - a.start)[0];
    if (c) return c;
  }
}

export function pinAt(p: Pick<Project, "clips">, t: number): Pin | undefined {
  const c = footageAt(p, t);
  if (!c) return;
  return { clipId: c.id, assetId: c.assetId!, instanceId: c.instanceId, source: c.in + Math.round((t - c.start) * rate(c)) };
}

/** Where a pin is on the timeline now: its own clip (or a piece split from it), else the same recording occurrence. */
export function placePin(p: Pick<Project, "clips">, pin: Pin, lineage?: Map<string, string[]>, near = 0): number | undefined {
  const holds = (c: Clip) =>
    FOOTAGE.includes(c.trackId) && c.assetId === pin.assetId && c.in <= pin.source && pin.source < sourceEnd(c);
  const ids = new Set([pin.clipId, ...(lineage?.get(pin.clipId) || [])]);
  let options = p.clips.filter((c) => ids.has(c.id) && holds(c));
  if (!options.length) options = p.clips.filter((c) => holds(c) && c.instanceId === pin.instanceId);
  if (!options.length) return;
  const at = (c: Clip) => c.start + Math.round((pin.source - c.in) / rate(c));
  options.sort((a, b) => Math.abs(at(a) - near) - Math.abs(at(b) - near));
  return at(options[0]);
}

type Before = { clips: Clip[]; captions?: Caption[]; layouts?: LayoutSegment[] };

/**
 * After an edit that moved, retimed or reordered footage, move every pinned item with its words. Items the edit moved
 * itself, items over no footage and items whose words left the timeline stay where they are. Layout sections only
 * follow when they still do not overlap; otherwise they keep clock time.
 */
export function followFootage(before: Before, p: Project, lineage?: Map<string, string[]>) {
  const moved = (pin: Pin) => {
    const old = before.clips.find((c) => c.id === pin.clipId);
    const now = p.clips.find((c) => c.id === pin.clipId);
    return !old || !now || now.start !== old.start || now.in !== old.in || rate(now) !== rate(old);
  };
  const target = (t: number) => {
    const pin = pinAt(before, t);
    if (!pin || !moved(pin)) return;
    return placePin(p, pin, lineage, t);
  };
  for (const c of p.clips) {
    if (!pinnedClip(p, c)) continue;
    const old = before.clips.find((o) => o.id === c.id);
    if (!old || old.start !== c.start || old.trackId !== c.trackId) continue;
    const t = target(old.start);
    if (t !== undefined) c.start = t;
  }
  for (const cue of p.captions || []) {
    if (cue.clipId) continue; // cues bound to a clip already follow its source range
    const old = before.captions?.find((o) => o.id === cue.id);
    if (!old || old.start !== cue.start) continue;
    const t = target(old.start);
    if (t !== undefined) cue.start = t;
  }
  if (!p.layouts?.length) return;
  const next = p.layouts.map((l) => {
    const old = before.layouts?.find((o) => o.id === l.id);
    if (!old || old.start !== l.start) return l;
    const t = target(old.start);
    return t === undefined ? l : { ...l, start: t };
  });
  const sorted = [...next].sort((a, b) => a.start - b.start);
  if (sorted.every((l, i) => i === 0 || sorted[i - 1].start + sorted[i - 1].duration <= l.start)) p.layouts = next;
}

export type PinnedChange = { kind: "clip" | "layout"; id: string; start: number; in?: number; duration: number };

/**
 * How a ripple/non-ripple cut changes a pinned graphic or overlay that crosses it. Graphics are never sliced and keep
 * their full length (they are animations); an overlay shrinks to one piece. Fully cut items are removed.
 * Returns null for the classic slice (overlays in a non-ripple cut).
 */
export function cutPinnedClip(c: Clip, start: number, end: number, ripple: boolean): Clip[] | null {
  const ce = c.start + c.duration, shift = ripple ? end - start : 0;
  if (c.start >= start && ce <= end) return [];
  if (c.motionId) return c.start < start ? [c] : [{ ...c, start: end - shift }];
  if (!ripple) return null;
  if (c.start < start) return [{ ...c, duration: c.duration - (Math.min(ce, end) - start) }];
  return [{ ...c, start, in: c.in + Math.round((end - c.start) * rate(c)), duration: ce - end }];
}

/** A ripple cut shrinks a layout section that crosses it to one piece instead of two identical halves. */
export function cutPinnedLayout(l: LayoutSegment, start: number, end: number): LayoutSegment[] {
  const le = l.start + l.duration, shift = end - start;
  if (le <= start) return [l];
  if (l.start >= end) return [{ ...l, start: l.start - shift }];
  if (l.start >= start && le <= end) return [];
  if (l.start < start) return [{ ...l, duration: l.duration - (Math.min(le, end) - start) }];
  return [{ ...l, start, duration: le - end }];
}

/** A graphic a cut keeps at full length must not run into the next item on its lane: trim its tail to end where the
 * next one starts. Only graphics this cut moved or kept are trimmed; Bring back restores the full length. */
export function trimPinnedTails(p: Project, plans: Map<string, Clip[]>, start: number, end: number, ripple: boolean) {
  const shift = ripple ? end - start : 0;
  const placed = (c: Clip): Clip | undefined =>
    plans.has(c.id) ? plans.get(c.id)![0] : c.start >= end ? { ...c, start: c.start - shift } : c;
  for (const [id, plan] of plans) {
    const g = plan[0];
    if (!g?.motionId) continue;
    let next = Infinity;
    for (const o of p.clips) {
      if (o.id === id || o.trackId !== g.trackId) continue;
      const at = placed(o)?.start;
      if (at !== undefined && at > g.start && at < next) next = at;
    }
    if (g.start + g.duration > next) plan[0] = { ...g, duration: next - g.start };
  }
}

/** A ripple cut that starts strictly inside a graphic tags it "needs sync" (where the cut was and how long it was). */
export function tagNeedsSync(p: Project, plans: Map<string, Clip[]>, start: number, end: number, cutId: string) {
  for (const c of p.clips) {
    const g = plans.get(c.id)?.[0];
    if (!g?.motionId || !(c.start < start && start < c.start + c.duration)) continue;
    plans.get(c.id)![0] = { ...g, needsSync: [...(g.needsSync || []), { at: start - c.start, duration: end - start, cutId }] };
  }
}

/** Bring back of a cut clears the needs-sync tags that cut made. */
export function untagNeedsSync(p: Project, cutId: string) {
  for (const c of p.clips) {
    if (!c.needsSync) continue;
    const left = c.needsSync.filter((n) => n.cutId !== cutId);
    if (left.length) c.needsSync = left;
    else delete c.needsSync;
  }
}

/** The main footage track: camera when the project has camera footage, else the screen track. Trims there ripple. */
export function mainFootageTrack(p: Pick<Project, "clips">) {
  return p.clips.some((c) => c.trackId === "camera" && c.assetId && !c.motionId) ? "camera" : "video";
}
