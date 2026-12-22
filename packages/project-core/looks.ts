import type { Clip, Project, Rect } from "./index";
import type { ClipEffect } from "./effects";
import type { Mask } from "./masks";

/**
 * Background presets and saved looks. Both only write a clip's effects and masks (plus, for Replace, one clip on
 * the lane just behind it), so every look stays hand-editable. The Background tile shown is read back from the
 * clip's data: a clip edited by hand matches no tile.
 */
export type BackgroundStyle = "none" | "blur" | "replace" | "remove";
export const BACKGROUND_STYLES: BackgroundStyle[] = ["none", "blur", "replace", "remove"];
export const BACKGROUND_BLUR = 20;

export type Look = { name: string; masks?: Mask[]; effects?: ClipEffect[]; rect?: Rect; freePlacement?: boolean; appearance?: Clip["appearance"] };
/** In a saved look, a file mask on the clip's own cut-out is stored as this id and resolves per clip. */
export const OWN_CUTOUT = "@cut-out";
const FAST_CUTOUT = "@fast-cut-out";
/** Effects a look carries. Zoom, slide and fade are moments of one clip, not its look. */
const LOOK_EFFECTS = ["blur", "colour", "crop"];

type Fail = (message: string) => never;
const copy = <T>(v: T): T => structuredClone(v);

/** The see-through copy made for this source (Make cut-out), newest first. */
export function cutoutOf(p: Project, assetId?: string, fast = false) {
  const source = p.assets.find((a) => a.id === assetId);
  if (!source) return undefined;
  const dot = source.name.lastIndexOf(".");
  const name = `${dot > 0 ? source.name.slice(0, dot) : source.name} · cut-out.webm`;
  const candidates = p.assets.filter(a => a.path?.startsWith("media/cut-outs/") && a.path.startsWith("media/cut-outs/fast-") === fast);
  const exact = candidates.filter(a => a.cutoutFor === assetId).at(-1);
  if (exact) return exact;
  // Legacy files have no source id. A duplicate name cannot identify the right person.
  if (p.assets.some(a => a.id !== assetId && a.name === source.name)) return undefined;
  return candidates.filter(a => !a.cutoutFor && a.name === name).at(-1);
}

const isFileMask = (m: Mask, mode: Mask["mode"]) => m.source.kind === "file" && m.mode === mode && !m.softness && !m.grow;
const end = (c: Clip) => c.start + c.duration;
/** Picture lanes behind `trackId`, nearest first (lanes are stored back to front). */
const lanesBehind = (p: Project, trackId: string) =>
  p.tracks.slice(0, p.tracks.findIndex((t) => t.id === trackId)).filter((t) => t.kind !== "audio").reverse();
/** A matching span alone never identifies a generated backdrop. */
export function backdropOf(p: Project, clip: Clip) {
  const behind = new Set(lanesBehind(p, clip.trackId).map((t) => t.id));
  return p.clips.find((c) => c.backdropFor === clip.id && behind.has(c.trackId) && !!c.assetId);
}

/** Which Background tile this clip's data matches, or null when it was edited by hand. */
export function backgroundOf(p: Project, clip: Clip): BackgroundStyle | null {
  const masks = clip.masks ?? [], blurs = (clip.effects ?? []).filter((e) => e.type === "blur");
  if (!masks.length && !blurs.length) return "none";
  if (!masks.length && blurs.length === 1 && blurs[0].masks?.length === 1 && isFileMask(blurs[0].masks[0], "cut") && !blurs[0].keys) return "blur";
  if (masks.length === 1 && isFileMask(masks[0], "keep") && !blurs.length) return backdropOf(p, clip) ? "replace" : "remove";
  return null;
}

/**
 * Sets a clip's Background (mutates `p`, a working copy; one command = one undo step). Clears the clip's masks, its
 * blur effects and a Replace backdrop, then writes the preset. Blur, Remove and Replace need the source's cut-out.
 */
export function applyBackground(p: Project, clipId: string, style: BackgroundStyle, opts: { grow?: number; softness?: number; amount?: number; mediaId?: string; cutoutId?: string }, uid: () => string, fail: Fail) {
  const clip = p.clips.find((c) => c.id === clipId);
  if (!clip?.assetId || clip.motionId || clip.sourceStream === "audio") fail("Background goes on a picture clip");
  if (!BACKGROUND_STYLES.includes(style)) fail("Background is none, blur, replace or remove");
  const source = p.assets.find((a) => a.id === clip.assetId)!;
  if (source.kind === "audio") fail("Background goes on a picture clip");
  let cut = "";
  if (style !== "none") {
    cut = opts.cutoutId ?? cutoutOf(p, clip.assetId)?.id ?? "";
    if (!p.assets.some((a) => a.id === cut && a.kind === "video")) fail("Make the cut-out first: editor_cutout {assetId}");
  }
  const media = style === "replace" ? p.assets.find((a) => a.id === opts.mediaId && (a.kind === "image" || a.kind === "video")) : undefined;
  if (style === "replace" && !media) fail("Replace needs a picture or video from this project (mediaId)");
  const amount = opts.amount ?? BACKGROUND_BLUR;
  if (!(amount >= 0 && amount <= 100)) fail("Blur amount is 0..100");

  const backdrop = backdropOf(p, clip);
  if (backdrop) p.clips = p.clips.filter((c) => c !== backdrop);
  delete clip.masks;
  clip.effects = (clip.effects ?? []).filter((e) => e.type !== "blur");
  if (!clip.effects.length) delete clip.effects;
  const file = (mode: Mask["mode"]): Mask => ({ id: uid(), mode, softness: opts.softness ?? 0, grow: opts.grow ?? 0, source: { kind: "file", assetId: cut } });

  if (style === "blur")
    (clip.effects ||= []).push({ id: uid(), type: "blur", from: 0, to: Math.max(source.duration, clip.in + 1), params: { amount }, masks: [file("cut")] });
  if (style === "remove" || style === "replace") clip.masks = [file("keep")];
  if (style === "replace") {
    // The lane just behind; a new lane only when that one is taken here.
    const near = lanesBehind(p, clip.trackId)[0];
    const taken = !near || p.clips.some((c) => c.trackId === near.id && c.start < end(clip) && end(c) > clip.start);
    let lane = near?.id;
    if (taken) {
      lane = uid();
      p.tracks.splice(p.tracks.findIndex((t) => t.id === clip.trackId), 0, { id: lane, name: "Background", kind: "video" });
    }
    p.clips.push({ id: uid(), backdropFor: clip.id, linkId: null, instanceId: uid(), trackId: lane!, assetId: media!.id, name: media!.name, start: clip.start, in: 0,
      duration: media!.kind === "video" ? Math.min(clip.duration, media!.duration) : clip.duration,
      rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 0, muted: true });
  }
}

/** Saves a clip's look under `name` (replacing a look of that name). */
export function lookSave(p: Project, clipId: string, name: string, fail: Fail) {
  const clip = p.clips.find((c) => c.id === clipId);
  if (!clip?.assetId || clip.motionId) fail("Save a look from a picture clip");
  if (!name?.trim() || name.length > 80) fail("Name the look");
  const own = cutoutOf(p, clip.assetId)?.id, fast = cutoutOf(p, clip.assetId, true)?.id;
  const store = (m: Mask): Mask => {
    if (m.source.kind !== "file" || (m.source.assetId !== own && m.source.assetId !== fast)) return copy(m);
    return { ...copy(m), source: { ...m.source, assetId: m.source.assetId === fast ? FAST_CUTOUT : OWN_CUTOUT } };
  };
  const effects = (clip.effects ?? []).filter((e) => LOOK_EFFECTS.includes(e.type))
    .map((e) => ({ ...copy(e), from: e.from - clip.in, to: e.to - clip.in, ...(e.masks ? { masks: e.masks.map(store) } : {}) }));
  const look: Look = { name: name.trim(), rect: copy(clip.rect), ...(clip.freePlacement ? { freePlacement: true } : {}),
    ...(clip.masks?.length ? { masks: clip.masks.map(store) } : {}),
    ...(effects.length ? { effects } : {}),
    ...(clip.appearance ? { appearance: copy(clip.appearance) } : {}) };
  p.looks = [...(p.looks ?? []).filter((l) => l.name !== look.name), look];
}

/** Speaker clips: picture clips on the camera lane. */
export const speakerClips = (p: Project) => p.clips.filter((c) => c.trackId === "camera" && c.assetId && !c.motionId && c.sourceStream !== "audio");

/** Applies a saved look to clips (ids) or to every speaker clip. Zoom, slide and fade effects on the clips stay. */
export function lookApply(p: Project, name: string, target: { clipIds?: string[]; speakers?: boolean }, uid: () => string, fail: Fail) {
  const look = p.looks?.find((l) => l.name === name);
  if (!look) fail("Look not found");
  const clips = target.speakers ? speakerClips(p) : (target.clipIds ?? []).map((id) => p.clips.find((c) => c.id === id) ?? fail("Clip not found"));
  if (!clips.length) fail("Choose clips for the look");
  for (const clip of clips) {
    if (!clip.assetId || clip.motionId) fail("Looks go on picture clips");
    const resolve = (m: Mask): Mask => {
      if (m.source.kind !== "file" || ![OWN_CUTOUT, FAST_CUTOUT].includes(m.source.assetId)) return { ...copy(m), id: uid() };
      const cut = cutoutOf(p, clip.assetId, m.source.assetId === FAST_CUTOUT)?.id ?? fail("Make the cut-out first: editor_cutout {assetId}");
      return { ...copy(m), id: uid(), source: { ...m.source, assetId: cut } };
    };
    const kept = (clip.effects ?? []).filter((e) => !LOOK_EFFECTS.includes(e.type));
    const added = (look.effects ?? []).map((e) => ({ ...copy(e), id: uid(), from: e.from + clip.in, to: e.to + clip.in, ...(e.masks ? { masks: e.masks.map(resolve) } : {}) }));
    const effects = [...kept, ...added].sort((a, b) => a.from - b.from);
    if (effects.length) clip.effects = effects; else delete clip.effects;
    if (look.masks?.length) clip.masks = look.masks.map(resolve); else delete clip.masks;
    if (look.freePlacement) clip.freePlacement = true; else delete clip.freePlacement;
    if (look.rect) clip.rect = copy(look.rect);
    if (look.appearance) clip.appearance = copy(look.appearance); else delete clip.appearance;
  }
}

export function looksGuide() {
  return "Background (one undo step, writes only effects and masks): {type:background, clipId, style:none|blur|replace|remove, amount?:0..100 (blur), softness?:0..1 (alpha transition), grow?:-0.5..0.5 (alpha bias), mediaId? (replace: a picture or video placed on the lane just behind)}. " +
    "Blur, Remove and Replace use the source's cut-out: run editor_cutout {assetId} first and wait for ready. " +
    "Saved looks: {type:lookSave, clipId, name} keeps the clip's masks, blur/colour/crop effects, box and shape; {type:lookApply, name, clipIds?:[…] | speakers:true} puts it on clips (a file mask on the clip's own cut-out follows each clip's source). " +
    "Lanes by role: sound lanes are voice, music or sfx. Import or insert sound with role:voice|music|sfx and it lands on that role's lane (made when missing). Only voice lanes and footage are checked for speech. " +
    "Graphics without a trackId reuse a free overlay lane and get a new lane only when they overlap. Lanes are never removed for being empty; removeTrack removes one on purpose.";
}
