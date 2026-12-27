import type { Project, Clip, Caption, LayoutSegment, Comment } from "./index";
import { untagNeedsSync, type PinnedChange } from "./pinned";
import { layoutJoint, rippleSection } from "./gestures";
import { newId } from "./ids";

/** Only the removed fragments are retained, never a snapshot of the whole project. */
export type RemovedMedia = {
  id: string;
  at: number;
  duration: number;
  ripple: boolean;
  joinConflict?: boolean;
  parentId?: string;
  parentOffset?: number;
  clips: Clip[];
  captions: Caption[];
  layouts: LayoutSegment[];
  comments: Comment[];
  /** Pinned graphics, overlays and layout sections the cut moved or shrank (not removed): their geometry before
   * (`start` relative to `at`, may be negative) and right after the cut. Bring back puts them back. */
  pinned?: PinnedRestore[];
};
export type PinnedRestore = PinnedChange & { after: { start: number; in?: number; duration: number } };
const clone = <T>(v: T): T => structuredClone(v);
const id = newId;

/** `pinned` clips and (with `pinLayouts`) layout sections are kept whole: only ones fully inside the cut are stored,
 * with their own IDs; the caller records any it moves or shrinks in `pinned`. */
export function rememberCut(p: Project, start: number, end: number, ripple: boolean,
  pinned: (c: Clip) => boolean = () => false, pinLayouts = false): RemovedMedia {
  const length = end - start;
  const record: RemovedMedia = {
    id: id(), at: start, duration: length, ripple, clips: [], captions: [], layouts: [], comments: [],
  };
  const bindings = new Map<string, string>();
  const links = new Map<string, string>();
  for (const c of p.clips) {
    const a = Math.max(start, c.start), b = Math.min(end, c.start + c.duration);
    if (b <= a) continue;
    if (pinned(c)) {
      if (c.start >= start && c.start + c.duration <= end)
        record.clips.push({ ...clone(c), start: c.start - start });
      continue;
    }
    const fragment = clone(c);
    fragment.id = id();
    bindings.set(c.id, fragment.id);
    if (c.linkId) {
      if (!links.has(c.linkId)) links.set(c.linkId, id());
      fragment.linkId = links.get(c.linkId);
    }
    fragment.start = a - start;
    fragment.in += Math.round((a - c.start) * (c.speed ?? 1));
    fragment.duration = b - a;
    record.clips.push(fragment);
  }
  record.captions = (p.captions || []).flatMap(c => {
    const a = Math.max(start, c.start), b = Math.min(end, c.start + c.duration);
    return b > a ? [{
      ...clone(c), id: id(), start: a - start, duration: b - a,
      clipId: c.clipId ? bindings.get(c.clipId) : undefined,
    }] : [];
  });
  record.layouts = (p.layouts || []).flatMap(l => {
    const a = Math.max(start, l.start), b = Math.min(end, l.start + l.duration);
    if (b <= a) return [];
    if (pinLayouts) return l.start >= start && l.start + l.duration <= end ? [{ ...clone(l), start: l.start - start }] : [];
    return [{ ...clone(l), id: id(), start: a - start, duration: b - a }];
  });
  record.comments = p.comments.filter(c => c.time >= start && c.time < end)
    .map(c => ({ ...clone(c), time: c.time - start }));
  const records = p.removedMedia ??= [];
  // Array order disambiguates adjacent holes collapsed onto exactly the same join.
  const insertion = records.findIndex(r => !r.parentId && r.at > start);
  for (const r of records) {
    if (r.parentId) continue;
    if (r.at > start && r.at < end) {
      r.parentId = record.id;
      r.parentOffset = r.at - start;
      r.at = start;
    } else if (ripple && r.at >= end) r.at -= length;
  }
  records.splice(insertion < 0 ? records.length : insertion, 0, record);
  return record;
}

export function rememberClipRemoval(p: Project, ids: Set<string>) {
  const clips=p.clips.filter(c=>ids.has(c.id));
  if(!clips.length)return;
  const scope:Project={...p,clips,captions:(p.captions||[]).filter(c=>!!c.clipId&&ids.has(c.clipId)),
    layouts:[],comments:[],removedMedia:[]};
  rememberCut(scope,Math.min(...clips.map(c=>c.start)),Math.max(...clips.map(c=>c.start+c.duration)),false);
  (p.removedMedia??=[]).push(...scope.removedMedia!);
  p.removedMedia.sort((a,b)=>a.at-b.at);
}

function bindCaptions(p: Project, lineage: Map<string, string[]>) {
  for (const cue of p.captions || []) {
    if (!cue.clipId) continue;
    const candidates = lineage.get(cue.clipId) || [cue.clipId];
    const owner = p.clips.find(c => candidates.includes(c.id)
      && c.start <= cue.start && c.start + c.duration > cue.start);
    if (owner) cue.clipId = owner.id;
  }
}

/** Insert time without reverting any unrelated edit made since the deletion. */
export function restoreMedia(p: Project, cutId: string) {
  const records = p.removedMedia || [], index = records.findIndex(r => r.id === cutId);
  const r = records[index];
  if (!r) throw new Error("Deleted section not found");
  if (r.parentId) throw new Error("Restore the surrounding deleted section first");
  if (r.joinConflict) throw new Error("The two sides of this cut were moved apart. Align them before restoring this section");
  for (const c of r.clips) {
    if (!p.tracks.some(t => t.id === c.trackId)) throw new Error("Restore its track before restoring this section");
    if (c.assetId && !p.assets.some(a => a.id === c.assetId)) throw new Error("Original source is unavailable");
    if (c.motionId && !p.motions.some(m => m.id === c.motionId)) throw new Error("Original overlay is unavailable");
  }
  const at = r.at, length = r.duration;
  const lineage = new Map<string, string[]>(), links = new Map<string, string>();
  // Pinned items go back only while they are still where the cut left them; later edits to them are kept.
  const same = (item: { start: number; duration: number; in?: number }, g: PinnedRestore["after"]) =>
    item.start === at + g.start && item.duration === g.duration && (g.in === undefined || item.in === g.in);
  const back = new Map((r.pinned || []).filter(o => {
    const item = o.kind === "clip" ? p.clips.find(c => c.id === o.id) : p.layouts?.find(l => l.id === o.id);
    return item && same(item, o.after);
  }).map(o => [o.id, o]));
  const graphicLane = (c: Clip) => p.tracks.find(t => t.id === c.trackId)?.kind === "motion";
  if (r.ripple) {
    p.clips = p.clips.flatMap(c => {
      if (c.start >= at) return [{ ...c, start: c.start + length }];
      if (c.start + c.duration <= at) return [c];
      // A graphic or overlay kept whole across the join is never split.
      if (graphicLane(c)) return [c];
      if (c.linkId && !links.has(c.linkId)) links.set(c.linkId, id());
      const right = { ...clone(c), id: id(), start: at + length,
        in: c.in + Math.round((at - c.start) * (c.speed ?? 1)),
        duration: c.start + c.duration - at,
        linkId: c.linkId ? links.get(c.linkId) : c.linkId };
      lineage.set(c.id, [c.id, right.id]);
      return [{ ...c, duration: at - c.start }, right];
    });
    p.captions = (p.captions || []).flatMap(c => {
      if (c.start >= at) return [{ ...c, start: c.start + length }];
      if (c.start + c.duration <= at) return [c];
      return [{ ...c, duration: at - c.start }, {
        ...clone(c), id: id(), start: at + length, duration: c.start + c.duration - at,
      }];
    });
    p.layouts = (p.layouts || []).flatMap(l => {
      if (l.start >= at) return [{ ...l, start: l.start + length }];
      if (l.start + l.duration <= at || back.has(l.id)) return [l];
      // The part that comes back brings no layout of its own: the section around it grows instead of leaving a hole.
      if (!r.layouts.length) return [{ ...l, duration: l.duration + length }];
      return [{ ...l, duration: at - l.start }, {
        ...clone(l), id: id(), start: at + length, duration: l.start + l.duration - at,
      }];
    });
    p.comments = p.comments.map(c => ({ ...c, time: c.time >= at ? c.time + length : c.time }));
    for (const [i, other] of records.entries())
      if (!other.parentId && other.id !== r.id && (other.at > at || (other.at === at && i > index)))
        other.at += length;
    bindCaptions(p, lineage);
  } else {
    // A gap may have been filled by a later edit. Never overwrite that work.
    for (const saved of r.clips)
      if (p.clips.some(c => c.trackId === saved.trackId && !back.has(c.id) && !(graphicLane(c) && c.start < at)
        && c.start < at + saved.start + saved.duration && c.start + c.duration > at + saved.start))
        throw new Error("This gap contains newer media. Move it before restoring the deleted section");
    if (r.layouts.some(saved => p.layouts?.some(l => !back.has(l.id) &&
      l.start < at + saved.start + saved.duration && l.start + l.duration > at + saved.start)))
      throw new Error("This gap contains a newer layout");
  }
  for (const o of back.values()) {
    const item = o.kind === "clip" ? p.clips.find(c => c.id === o.id) : p.layouts!.find(l => l.id === o.id);
    if (!item) continue;
    item.start = at + o.start;
    item.duration = o.duration;
    if (o.in !== undefined) (item as Clip).in = o.in;
  }
  p.clips.push(...r.clips.map(c => ({ ...clone(c), start: at + c.start })));
  (p.captions ||= []).push(...r.captions.map(c => ({
    ...clone(c), start: at + c.start,
    text: c.wordIds ? c.wordIds.map(w => p.transcript.find(t => t.id === w)?.text || "").join(" ").trim() || c.text : c.text,
  })));
  (p.layouts ||= []).push(...r.layouts.map(l => ({ ...clone(l), start: at + l.start })));
  for (const original of r.comments) {
    const comment = p.comments.find(c => c.id === original.id);
    if (comment && comment.time === at + (r.ripple ? length : 0)) comment.time = at + original.time;
  }
  for (const child of records)
    if (child.parentId === r.id) {
      child.at = at + (child.parentOffset || 0);
      delete child.parentId; delete child.parentOffset;
    }
  untagNeedsSync(p, r.id);
  p.removedMedia = records.filter(c => c.id !== r.id);
}

/** Follow a join when its neighboring media moves. If the edges no longer
 * agree, preserve both edits and reject restoration rather than guessing. */
export function relocateDeletedJoins(p: Project, before: Clip[]) {
  if (!p.removedMedia?.length) return;
  // Long edits hold hundreds of deleted sections and clips: look each clip up once instead of once per section.
  const source = (c: Clip) => JSON.stringify([c.assetId, c.motionId, c.instanceId]);
  const now = new Map(p.clips.map(c => [c.id, c]));
  const kept = new Map<string, { old: Clip; after: Clip }[]>();
  for (const old of before) {
    const after = now.get(old.id);
    if (!after) continue;
    const key = source(old), rows = kept.get(key);
    if (rows) rows.push({ old, after }); else kept.set(key, [{ old, after }]);
  }
  for (const r of p.removedMedia) {
    if (r.parentId) continue;
    const positions: number[] = [];
    for (const saved of r.clips) {
      const rate = saved.speed ?? 1;
      for (const { old, after } of kept.get(source(saved)) ?? []) {
        if (saved.start === 0 && Math.abs(old.start + old.duration - r.at) <= 2
          && Math.abs(old.in + Math.round(old.duration * (old.speed ?? 1)) - saved.in) <= 2
          && Math.abs(after.in + Math.round(after.duration * (after.speed ?? 1)) - saved.in) <= 2)
          positions.push(after.start + after.duration);
        if (saved.start + saved.duration === r.duration && Math.abs(old.start - r.at) <= 2
          && Math.abs(old.in - saved.in - Math.round(saved.duration * rate)) <= 2
          && after.in === old.in)
          positions.push(after.start);
      }
    }
    if (positions.length) {
      r.joinConflict = Math.max(...positions) - Math.min(...positions) > 2;
      if (!r.joinConflict) r.at = Math.min(...positions);
    }
  }
}

export function validateRemovedMedia(p: Project) {
  const records = p.removedMedia || [], ids = new Set<string>();
  const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!Array.isArray(records) || records.length > 100000) throw new Error("Invalid deleted sections");
  for (const r of records) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(r.id) || ids.has(r.id) || !integer(r.at)
      || !integer(r.duration) || r.duration <= 0 || typeof r.ripple !== "boolean")
      throw new Error("Invalid deleted section");
    ids.add(r.id);
    for (const rows of [r.clips, r.captions, r.layouts])
      if (!Array.isArray(rows) || rows.some(c => !integer(c.start) || !integer(c.duration)
        || c.duration <= 0 || c.start + c.duration > r.duration))
        throw new Error("Invalid removed media fragments");
    if (!Array.isArray(r.comments)) throw new Error("Invalid removed comments");
    if (r.pinned !== undefined && (!Array.isArray(r.pinned) || r.pinned.some(o => !o || !["clip", "layout"].includes(o.kind)
      || typeof o.id !== "string" || !Number.isSafeInteger(o.start) || !integer(o.duration) || o.duration <= 0
      || (o.in !== undefined && !integer(o.in)) || !o.after || !Number.isSafeInteger(o.after.start)
      || !integer(o.after.duration) || o.after.duration <= 0)))
      throw new Error("Invalid pinned restore");
    for (const c of r.clips)
      if (!integer(c.in) || !Number.isFinite(c.speed ?? 1) || (c.speed ?? 1) <= 0)
        throw new Error("Invalid removed source range");
    const visited = new Set([r.id]); let parent = r.parentId;
    while (parent) {
      const next = records.find(c => c.id === parent);
      if (!next || visited.has(parent)) throw new Error("Invalid deleted section ancestry");
      visited.add(parent); parent = next.parentId;
    }
    if (r.parentId && (!integer(r.parentOffset!) || r.parentOffset! > records.find(c => c.id === r.parentId)!.duration))
      throw new Error("Invalid nested deleted section");
  }
}

/** Layout sections once a clip edge at `at` opened `length` of time. */
export function openLayouts(p: Project, layouts: LayoutSegment[] | undefined, at: number, length: number, edge: "start" | "end") {
  const joint = layoutJoint(layouts, at, p.canvas.fps);
  return (layouts || []).map(l => rippleSection({ at, shift: length }, edge === "start" ? "left" : "right", joint, l));
}
/** Open `length` of time at `at` (a main-footage clip edge growing). Later items slide right; graphics and overlays
 * crossing `at` stay whole, the layout section on the growing clip's side grows, other footage crossing it splits.
 * `skip` clips are the growing clip and its linked sources (the caller sizes them). Cut records at the joint move with
 * it for a right edge ("end"); a left edge keeps the joint before the clip where it is. */
export function rippleInsert(p: Project, at: number, length: number, skip: Set<string>, edge: "start" | "end") {
  const lineage = new Map<string, string[]>(), links = new Map<string, string>();
  const graphicLane = (c: Clip) => p.tracks.find(t => t.id === c.trackId)?.kind === "motion";
  p.clips = p.clips.flatMap(c => {
    if (skip.has(c.id) || c.start + c.duration <= at) return [c];
    if (c.start >= at) return [{ ...c, start: c.start + length }];
    if (graphicLane(c)) return [c];
    if (c.linkId && !links.has(c.linkId)) links.set(c.linkId, id());
    const right = { ...clone(c), id: id(), start: at + length,
      in: c.in + Math.round((at - c.start) * (c.speed ?? 1)), duration: c.start + c.duration - at,
      linkId: c.linkId ? links.get(c.linkId) : c.linkId };
    lineage.set(c.id, [c.id, right.id]);
    return [{ ...c, duration: at - c.start }, right];
  });
  p.captions = (p.captions || []).map(c => c.start >= at ? { ...c, start: c.start + length } : c);
  p.layouts = openLayouts(p, p.layouts, at, length, edge);
  p.comments = p.comments.map(c => c.time >= at ? { ...c, time: c.time + length } : c);
  for (const r of p.removedMedia || [])
    if (!r.parentId && (r.at > at || (edge === "end" && r.at === at))) r.at += length;
  bindCaptions(p, lineage);
}
