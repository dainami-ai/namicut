import { newId } from "./ids";
import { placeRecordingLayout } from "./recording-layout";
/**
 * Scenes and takes on the timeline. Pure helpers used by the reducer in index.ts.
 * A scene's span is the time range of the clips of its active take instance (`scene.instanceId`).
 * Option A: a take that leaves the timeline keeps its own cuts in `take.edit` and gets them back.
 */
import type { Caption, Clip, Comment, LayoutSegment, Project, Scene, Take, TakeEdit } from "./index";
import type { Block, Page } from "./page";

const clone = <T>(v: T): T => structuredClone(v);
const uid = newId;
const end = (v: { start: number; duration: number }) => v.start + v.duration;

/** Clips of the scene's active take instance. */
export function sceneClips(p: Project, scene: Scene): Clip[] {
  return scene.instanceId ? p.clips.filter((c) => c.instanceId === scene.instanceId) : [];
}
export type Span = { start: number; end: number };
export function sceneSpan(p: Project, scene: Scene): Span | null {
  const clips = sceneClips(p, scene);
  if (!clips.length) return null;
  return { start: Math.min(...clips.map((c) => c.start)), end: Math.max(...clips.map(end)) };
}
export function activeTake(p: Project, scene: Scene): Take | undefined {
  return p.takes.find((t) => t.id === scene.selectedTakeId && t.sceneId === scene.id);
}

/** Old projects: pick each scene's active take and its timeline instance (in memory; saved on the next edit). */
export function inferSceneLinks(p: Project) {
  for (const scene of p.scenes || []) {
    const takes = p.takes.filter((t) => t.sceneId === scene.id);
    const groups = (take: Take) => {
      const byInstance = new Map<string, number>();
      for (const c of p.clips)
        if (c.assetId && c.instanceId && take.assetIds.includes(c.assetId))
          byInstance.set(c.instanceId, Math.min(byInstance.get(c.instanceId) ?? Infinity, c.start));
      return [...byInstance].sort((a, b) => a[1] - b[1]);
    };
    if (!scene.selectedTakeId) {
      const first = takes
        .map((t) => ({ t, at: groups(t)[0]?.[1] ?? Infinity }))
        .filter((v) => v.at < Infinity)
        .sort((a, b) => a.at - b.at)[0];
      if (first) scene.selectedTakeId = first.t.id;
    }
    if (!scene.instanceId) {
      const take = takes.find((t) => t.id === scene.selectedTakeId);
      const first = take && groups(take)[0];
      if (first) scene.instanceId = first[0];
    }
  }
}

/** Drops saved take edits that no longer fit their recording (they then start uncut). Never blocks opening. */
export function cleanTakeEdits(p: Project) {
  const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  for (const take of p.takes) {
    const e = take.edit;
    if (e === undefined) continue;
    let good = !!e && typeof e === "object" && ok(e.length) && e.length > 0 &&
      Array.isArray(e.clips) && e.clips.length > 0 && Array.isArray(e.layouts) && Array.isArray(e.captions);
    if (good)
      for (const c of e.clips) {
        const a = p.assets.find((a) => a.id === c.assetId);
        if (!a || !take.assetIds.includes(a.id) || !p.tracks.some((t) => t.id === c.trackId) ||
          !ok(c.start) || !ok(c.in) || !ok(c.duration) || c.duration <= 0 ||
          (a.kind !== "image" && c.in + Math.round(c.duration * (c.speed ?? 1)) > a.duration + 1)) { good = false; break; }
      }
    if (good) good = e.layouts.every((l) => ok(l.start) && ok(l.duration) && l.duration > 0) &&
      e.captions.every((c) => ok(c.start) && ok(c.duration) && c.duration > 0);
    if (!good) {
      console.warn(`NamiCut: the saved cuts of "${take.name}" no longer fit its recording; it starts uncut.`);
      delete take.edit;
    }
  }
}

/** Split any layout section that crosses `t`, so sections are wholly before or after it. */
export function splitLayoutsAt(p: Project, t: number) {
  const out: LayoutSegment[] = [];
  for (const l of p.layouts || []) {
    if (l.start < t && end(l) > t) {
      out.push({ ...l, duration: t - l.start });
      out.push({ ...clone(l), id: uid(), start: t, duration: end(l) - t });
    } else out.push(l);
  }
  if (p.layouts) p.layouts = out;
}

/** Everything that starts at or after `t` moves by `delta`. */
export function shiftFrom(p: Project, t: number, delta: number) {
  if (!delta) return;
  for (const c of p.clips) if (c.start >= t) c.start += delta;
  for (const l of p.layouts || []) if (l.start >= t) l.start += delta;
  for (const c of p.captions || []) if (c.start >= t) c.start += delta;
  for (const c of p.comments) if (c.time >= t) c.time += delta;
  shiftRemoved(removedFrom(p, (r) => r.at >= t), delta);
}
type Removed = NonNullable<Project["removedMedia"]>;
/** Outer deleted sections picked by their place, with the sections nested inside them (which follow their parent). */
function removedFrom(p: Project, pick: (r: Removed[number]) => boolean): Removed {
  const records = p.removedMedia || [], out = records.filter((r) => !r.parentId && pick(r));
  for (let i = 0; i < out.length; i++) for (const r of records) if (r.parentId === out[i].id) out.push(r);
  return out;
}
/** A deleted section's fragments, pinned items and comments are relative to its `at`: moving it moves only `at`. */
function shiftRemoved(records: Removed, delta: number) {
  for (const r of records) r.at += delta;
}

type Moved = { clips: Clip[]; layouts: LayoutSegment[]; captions: Caption[]; comments: Comment[]; removed: Removed };
/** Takes out everything wholly inside [s, e) (layouts must be split at both edges first). Times become relative to s
 * (a deleted section's own contents stay relative to its `at`). */
function extract(p: Project, s: number, e: number): Moved {
  const inside = (a: number, b: number) => a >= s && b <= e;
  const clips = p.clips.filter((c) => inside(c.start, end(c)));
  const ids = new Set(clips.map((c) => c.id));
  const layouts = (p.layouts || []).filter((l) => inside(l.start, end(l)));
  const captions = (p.captions || []).filter((c) => (c.clipId && ids.has(c.clipId)) || (!c.clipId && inside(c.start, end(c))));
  const comments = p.comments.filter((c) => c.time >= s && c.time < e);
  const removed = removedFrom(p, (r) => r.at >= s && r.at < e);
  p.clips = p.clips.filter((c) => !clips.includes(c));
  if (p.layouts) p.layouts = p.layouts.filter((l) => !layouts.includes(l));
  if (p.captions) p.captions = p.captions.filter((c) => !captions.includes(c));
  p.comments = p.comments.filter((c) => !comments.includes(c));
  if (p.removedMedia) p.removedMedia = p.removedMedia.filter((r) => !removed.includes(r));
  for (const c of clips) c.start -= s;
  for (const l of layouts) l.start -= s;
  for (const c of captions) c.start -= s;
  for (const c of comments) c.time -= s;
  shiftRemoved(removed, -s);
  return { clips, layouts, captions, comments, removed };
}
function place(p: Project, m: Moved, at: number) {
  for (const c of m.clips) p.clips.push({ ...c, start: c.start + at });
  if (m.layouts.length) (p.layouts ||= []).push(...m.layouts.map((l) => ({ ...l, start: l.start + at })));
  if (m.captions.length) (p.captions ||= []).push(...m.captions.map((c) => ({ ...c, start: c.start + at })));
  p.comments.push(...m.comments.map((c) => ({ ...c, time: c.time + at })));
  shiftRemoved(m.removed, at);
  if (m.removed.length) (p.removedMedia ||= []).push(...m.removed);
}

/** Early sequential recordings predate recordingChunk. Keep their default labels on the clips. */
export function showTimelineSceneLabel(project: Project, scene: Scene) {
  if (scene.recordingChunk !== undefined) return !scene.recordingChunk;
  if (scene.board || scene.script || scene.onScreen || !/^Clip [1-9]\d*$/.test(scene.name)) return true;
  return !activeTake(project, scene)?.capture;
}

export function nextRecordingName(p: Project) {
  return `Clip ${new Set(p.takes.map(t => t.sceneId)).size + 1}`;
}

export function sceneSpans(p: Project) {
  return (p.scenes || []).flatMap((scene) => {
    const span = sceneSpan(p, scene);
    return span ? [{ scene, ...span }] : [];
  });
}
function assertNoOverlap(p: Project) {
  const spans = sceneSpans(p).sort((a, b) => a.start - b.start);
  for (let i = 1; i < spans.length; i++)
    if (spans[i].start < spans[i - 1].end) throw new Error("Scenes overlap on the timeline — separate them first");
}
/** Where a scene with no span goes: before the next scene (in order) that is on the timeline, else at the end. */
export function orderPosition(p: Project, scene: Scene, timelineEnd: number) {
  const scenes = p.scenes || [];
  for (const next of scenes.slice(scenes.indexOf(scene) + 1)) {
    const span = sceneSpan(p, next);
    if (span) return span.start;
  }
  return timelineEnd;
}

/** Reorder a scene and move its whole span (clips, sections, overlays, captions, comments inside it). */
export function moveScene(p: Project, sceneId: string, index: number) {
  const scenes = p.scenes || [];
  const scene = scenes.find((s) => s.id === sceneId);
  if (!scene) throw new Error("Scene not found");
  if (!Number.isInteger(index) || index < 0 || index >= scenes.length) throw new Error("Invalid scene position");
  const from = scenes.indexOf(scene);
  if (from === index) return;
  assertNoOverlap(p);
  const span = sceneSpan(p, scene);
  scenes.splice(from, 1);
  scenes.splice(index, 0, scene);
  if (!span) return;
  const length = span.end - span.start;
  splitLayoutsAt(p, span.start);
  splitLayoutsAt(p, span.end);
  const moved = extract(p, span.start, span.end);
  shiftFrom(p, span.end, -length);
  let at: number | undefined;
  for (const next of scenes.slice(index + 1)) {
    const s = sceneSpan(p, next);
    if (s) { at = s.start; break; }
  }
  if (at === undefined) {
    const before = scenes.slice(0, index).map((s) => sceneSpan(p, s)).filter((s): s is Span => !!s);
    at = before.length ? Math.max(...before.map((s) => s.end)) : span.start;
  }
  splitLayoutsAt(p, at);
  shiftFrom(p, at, length);
  place(p, moved, at);
}

/** The take's clips as they come from the recorder, placed from `at` (sources keep their capture offsets). */
function fullTake(p: Project, take: Take, at: number, makeClip: (assetId: string, start: number) => Clip) {
  const assets = take.assetIds.map((id) => p.assets.find((a) => a.id === id)).filter((a): a is NonNullable<typeof a> => !!a);
  const min = Math.min(...assets.map((a) => a.offset || 0));
  return assets.map((a) => makeClip(a.id, at + (a.offset || 0) - min));
}
function takeLength(p: Project, take: Take, makeClip: (assetId: string, start: number) => Clip) {
  const clips = fullTake(p, take, 0, makeClip);
  return clips.length ? Math.max(...clips.map(end)) : 0;
}

/**
 * Use this take: the scene keeps its place; the old take's clips, sections and captions inside the span are saved
 * into the old take (option A) and replaced by the new take's own saved edit, or the full take; everything after
 * moves by the length difference.
 */
export function useTakeInPlace(p: Project, take: Take, makeClip: (assetId: string, start: number) => Clip, timelineEnd: number) {
  const scene = (p.scenes || []).find((s) => s.id === take.sceneId);
  if (!scene) throw new Error("Scene not found");
  if (take.archived) throw new Error("Restore this take first");
  const span = sceneSpan(p, scene);
  if (span && sceneSpans(p).some(other => other.scene.id !== scene.id && other.start < span.end && span.start < other.end))
    throw new Error("This recording overlaps another chunk. Separate the chunks before replacing a take.");
  if (span && scene.selectedTakeId === take.id) throw new Error("This take is already in the video");
  let pattern: LayoutSegment[] = [], looks: Clip[] = [];
  let at: number, oldLength = 0;
  if (span) {
    at = span.start;
    oldLength = span.end - span.start;
    splitLayoutsAt(p, span.start);
    splitLayoutsAt(p, span.end);
    const ids = new Set(sceneClips(p, scene).map((c) => c.id));
    const clips = p.clips.filter((c) => ids.has(c.id));
    const layouts = (p.layouts || []).filter((l) => l.start >= span.start && end(l) <= span.end);
    const captions = (p.captions || []).filter((c) => (c.clipId && ids.has(c.clipId)) || (!c.clipId && c.instanceId === scene.instanceId));
    const rel = <T extends { start: number }>(v: T) => ({ ...clone(v), start: v.start - span.start });
    const edit: TakeEdit = { length: oldLength, clips: clips.map(rel), layouts: layouts.map(rel), captions: captions.map(rel), savedAt: new Date().toISOString() };
    const old = activeTake(p, scene);
    if (old) old.edit = edit;
    pattern = edit.layouts.filter(l=>!l.recordingLayoutId);
    looks = edit.clips;
    p.clips = p.clips.filter((c) => !ids.has(c.id));
    if (p.layouts) p.layouts = p.layouts.filter((l) => !layouts.includes(l));
    if (p.captions) p.captions = p.captions.filter((c) => !captions.includes(c));
  } else {
    at = orderPosition(p, scene, timelineEnd);
    splitLayoutsAt(p, at);
  }
  const saved = take.edit;
  const newLength = saved ? saved.length : takeLength(p, take, makeClip);
  if (!newLength) throw new Error("This take has no media");
  const delta = newLength - oldLength;
  // Things inside the span that aren't the take's (overlays, notes) keep their offset, clamped to the new length.
  if (span) {
    const clamp = (t: number) => at + Math.min(t - at, Math.max(0, newLength - 1));
    for (const c of p.clips) if (c.start >= span.start && c.start < span.end) c.start = clamp(c.start);
    for (const c of p.captions || []) if (c.start >= span.start && c.start < span.end) c.start = clamp(c.start);
    for (const c of p.comments) if (c.time >= span.start && c.time < span.end) c.time = clamp(c.time);
    const after = span.end;
    // Move what comes after; the clamped items now sit before `after` only if they were inside.
    for (const c of p.clips) if (c.start >= after) c.start += delta;
    for (const l of p.layouts || []) if (l.start >= after) l.start += delta;
    for (const c of p.captions || []) if (c.start >= after) c.start += delta;
    for (const c of p.comments) if (c.time >= after) c.time += delta;
    shiftRemoved(removedFrom(p, (r) => r.at >= after), delta);
  } else shiftFrom(p, at, newLength);
  const taken = new Set([...p.clips.map((c) => c.id), ...(p.layouts || []).map((l) => l.id), ...(p.captions || []).map((c) => c.id)]);
  const fresh = (id: string) => (taken.has(id) ? uid() : id);
  if (saved) {
    const clipIds = new Map(saved.clips.map((c) => [c.id, fresh(c.id)]));
    p.clips.push(...saved.clips.map((c) => ({ ...clone(c), id: clipIds.get(c.id)!, start: c.start + at })));
    if (saved.layouts.length) (p.layouts ||= []).push(...saved.layouts.map((l) => ({ ...clone(l), id: fresh(l.id), start: l.start + at })));
    if (saved.captions.length)
      (p.captions ||= []).push(...saved.captions.map((c) => ({ ...clone(c), id: fresh(c.id), clipId: c.clipId && (clipIds.get(c.clipId) ?? c.clipId), start: c.start + at })));
    scene.instanceId = saved.clips[0].instanceId || uid();
    delete take.edit;
  } else {
    const instanceId = uid();
    for (const c of fullTake(p, take, at, makeClip)) {
      const look = looks.find((v) => v.trackId === c.trackId);
      p.clips.push({
        ...c, instanceId, linkId: instanceId,
        ...(look ? { rect: clone(look.rect), fit: look.fit, volume: look.volume, muted: look.muted,
          ...(look.appearance ? { appearance: clone(look.appearance) } : {}), ...(look.crop ? { crop: clone(look.crop) } : {}) } : {}),
      });
    }
    // The scene's layout pattern, clamped to the new length; the last section reaches the new end.
    const sections = pattern.filter((l) => l.start < newLength).map((l) => ({ ...clone(l), id: uid(), start: l.start + at,
      duration: Math.min(l.duration, newLength - l.start) }));
    const last = sections.sort((a, b) => a.start - b.start).at(-1);
    if (last && newLength > oldLength && Math.max(...pattern.map(end)) >= oldLength) last.duration = at + newLength - last.start;
    if (sections.length) (p.layouts ||= []).push(...sections);
    placeRecordingLayout(p,take.recordingLayoutId,p.clips.filter(c=>c.instanceId===instanceId),at,at+newLength);
    scene.instanceId = instanceId;
  }
  scene.selectedTakeId = take.id;
}

/** Insert a new recording at its scene's place (before the next scene on the timeline, else at the end). */
export function insertTakeAt(p: Project, scene: Scene, take: Take, clips: Clip[], timelineEnd: number) {
  const at = orderPosition(p, scene, timelineEnd);
  const length = Math.max(...clips.map(end));
  splitLayoutsAt(p, at);
  shiftFrom(p, at, length);
  for (const c of clips) p.clips.push({ ...c, start: c.start + at, instanceId: take.id, linkId: take.id });
  scene.selectedTakeId = take.id;
  scene.instanceId = take.id;
  placeRecordingLayout(p,take.recordingLayoutId,clips,at,at+length);
}

// ——— Page scene board ———

export type BoardRow = { rowId: string; number: string; spoken: string; onScreen: string; name?: string };
export type SceneBoard = { blockId: string; rows: BoardRow[]; nameColumn: boolean };
const SPOKEN = /^(spoken|script|voiceover|voice over|line|lines)$/i;
/** Row ids of a table's data rows. Tables made before row ids existed use positional ids until their first edit. */
export function tableRowIds(b: Block): string[] {
  const n = (b.rows?.length ?? 0) - (b.header ? 1 : 0);
  return b.rowIds?.length === n ? b.rowIds : Array.from({ length: Math.max(0, n) }, (_, i) => `r${i + 1}`);
}
/** The first table whose header has a Spoken (or Script/Voiceover/Line) column. */
export function sceneBoard(page: Page | null | undefined): SceneBoard | null {
  for (const b of page?.blocks || []) {
    if (b.type !== "table" || !b.header || !b.rows?.length) continue;
    const head = b.rows[0].map((h) => h.trim());
    const spoken = head.findIndex((h) => SPOKEN.test(h));
    if (spoken < 0) continue;
    const col = (re: RegExp) => head.findIndex((h) => re.test(h));
    const num = col(/^(#|no\.?|number|scene #)$/i), screen = col(/^(on screen|onscreen|screen|visual|visuals|shot)$/i),
      name = col(/^(scene|name|title)$/i);
    const ids = tableRowIds(b);
    return {
      blockId: b.id,
      nameColumn: name >= 0,
      rows: b.rows.slice(1).map((r, i) => ({
        rowId: ids[i], number: (num >= 0 ? r[num].trim() : "") || String(i + 1), spoken: r[spoken].trim(),
        onScreen: screen >= 0 ? r[screen].trim() : "", ...(name >= 0 ? { name: r[name].trim() } : {}),
      })),
    };
  }
  return null;
}

/** Bring scenes in line with the board. Creates scenes for new rows, refreshes text, never deletes. Returns true if anything changed. */
export function syncScenes(p: Project, board: SceneBoard): boolean {
  const before = JSON.stringify(p.scenes);
  const scenes = (p.scenes ||= []);
  const linked = (rowId: string) => scenes.find((s) => s.board?.blockId === board.blockId && s.board.rowId === rowId);
  // First sync: adopt existing scenes by position when they fit (row 1 ↔ scene 1).
  if (!scenes.some((s) => s.board?.blockId === board.blockId) && scenes.length <= board.rows.length) {
    const free = scenes.filter((s) => !s.board);
    if (free.length === scenes.length)
      free.forEach((s, i) => {
        s.board = { blockId: board.blockId, rowId: board.rows[i].rowId };
        // The quick-recording scene takes its row's number.
        if (/^(Recording|Scene \d+)$/.test(s.name)) s.name = `Scene ${board.rows[i].number}`;
      });
  }
  board.rows.forEach((row, i) => {
    let scene = linked(row.rowId);
    if (!scene) {
      scene = { id: uid(), name: (row.name || `Scene ${row.number}`).slice(0, 80), board: { blockId: board.blockId, rowId: row.rowId } };
      const prev = board.rows.slice(0, i).reverse().map((r) => linked(r.rowId)).find(Boolean);
      const next = board.rows.slice(i + 1).map((r) => linked(r.rowId)).find(Boolean);
      const at = prev ? scenes.indexOf(prev) + 1 : next ? scenes.indexOf(next) : scenes.length;
      scenes.splice(at, 0, scene);
    }
    if (row.name && row.name.slice(0, 80) !== scene.name) scene.name = row.name.slice(0, 80);
    if (row.spoken) scene.script = row.spoken; else delete scene.script;
    if (row.onScreen) scene.onScreen = row.onScreen; else delete scene.onScreen;
  });
  return JSON.stringify(p.scenes) !== before;
}
/** Scenes linked to a row that is no longer on the board. */
export function offBoard(scene: Scene, board: SceneBoard | null) {
  return !!scene.board && (!board || board.blockId !== scene.board.blockId || !board.rows.some((r) => r.rowId === scene.board!.rowId));
}

/** For agents (editor_state): each scene with its board link, line, active take, span and takes. */
export function scenesOverview(p: Project) {
  return (p.scenes || []).map((scene) => ({
    id: scene.id, name: scene.name, board: scene.board ?? null, script: scene.script ?? "", onScreen: scene.onScreen ?? "",
    selectedTakeId: scene.selectedTakeId ?? null, span: sceneSpan(p, scene),
    takes: p.takes.filter((t) => t.sceneId === scene.id).map((t) => ({
      id: t.id, name: t.name, archived: !!t.archived, active: t.id === scene.selectedTakeId && !!sceneSpan(p, scene), hasOwnCuts: !!t.edit,
    })),
  }));
}
