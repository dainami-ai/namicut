import type { Project, Command } from "./index";
import type { CursorFileV2, CursorStyle } from "./cursor-data";
import type { ScreenLookValue } from "./screen-look";
import { clipSourceEnd, toTimeline, toSource, screenClips, MIN_ZOOM, type AutoCandidate } from "./zooms";

/** A single page, a constant decoded picture and one pointer. All times are media µs.
 * Result markers are editorial observations, never inferred from a button press. */
export type DemoEvent = { type: "move" | "down" | "up" | "scroll" | "result"; t: number; x: number; y: number };
export type DemoInput = {
  version: 1;
  clock: "media-us";
  sha256: string;
  width: number;
  height: number;
  baked: boolean;
  automated: boolean;
  events: DemoEvent[];
};
export type DemoInfo = {
  request: string;
  fingerprint: string;
  revision: number;
  automated: boolean;
  moves: number;
  clicks: number;
  baked: boolean;
  markers: DemoEvent[];
  omitted?: { start: number; end: number }[];
};

export class DemoError extends Error {}
function requireDemo(ok: unknown, why: string): asserts ok {
  if (!ok) throw new DemoError(why);
}
const time = (n: number) => Number.isSafeInteger(n) && n >= 0;
const point = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
const exact = (o: object, keys: string[]) =>
  o &&
  typeof o === "object" &&
  Object.getPrototypeOf(o) === Object.prototype &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => Object.hasOwn(o, k));
const validEvent = (e: DemoEvent, duration: number) =>
  exact(e, ["type", "x", "y", "t"]) &&
  ["down", "up", "move", "scroll", "result"].includes(e.type) &&
  time(e.t) &&
  e.t < duration &&
  point(e.x) &&
  point(e.y);

export function validateDemoInfo(info: DemoInfo, duration: number) {
  const hash = (s: string) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
  requireDemo(
    info &&
      hash(info.request) &&
      hash(info.fingerprint) &&
      time(info.revision) &&
      typeof info.automated === "boolean" &&
      typeof info.baked === "boolean" &&
      time(info.moves) &&
      time(info.clicks) &&
      Array.isArray(info.markers) &&
      info.markers.length <= 4096 &&
      info.markers.every(
        (e, i) =>
          validEvent(e, duration) &&
          ["down", "scroll", "result"].includes(e.type) &&
          (!i || e.t >= info.markers[i - 1].t),
      ) &&
      info.clicks === info.markers.filter((e) => e.type === "down").length &&
      (!info.omitted ||
        (Array.isArray(info.omitted) &&
          info.omitted.every((r) => time(r.start) && time(r.end) && r.start < r.end && r.end <= duration))),
    "Invalid browser recording metadata",
  );
}

export function demoCursor(
  input: DemoInput,
  media: { width?: number; height?: number; duration: number; sha256: string },
) {
  requireDemo(
    exact(input, ["version", "clock", "width", "height", "sha256", "baked", "automated", "events"]) &&
      input.version === 1 &&
      input.clock === "media-us" &&
      typeof input.baked === "boolean" &&
      typeof input.automated === "boolean",
    "Expected a version 1 single-page recording in media microseconds",
  );
  requireDemo(
    input.width === media.width && input.height === media.height && input.sha256 === media.sha256,
    "Recording identity or decoded dimensions differ. Check display scaling, then retry or import video only.",
  );
  requireDemo(
    Array.isArray(input.events) && input.events.length > 0 && input.events.length <= 100_000,
    "Expected 1–100000 pointer events",
  );
  const file: CursorFileV2 = {
    version: 2,
    baked: input.baked,
    end: media.duration,
    area: { x: 0, y: 0, width: input.width, height: input.height },
    moves: [],
    clicks: [],
    keys: [],
  };
  const markers: DemoEvent[] = [];
  let last = -1;
  for (const e of input.events) {
    requireDemo(
      validEvent(e, media.duration) && e.t >= last,
      "Invalid browser event, coordinate or timestamp. Retry with corrected data or video only.",
    );
    const { type, t, x, y } = e;
    last = t;
    if (type === "move" || type === "up" || type === "down") file.moves.push({ t, x, y });
    if (type === "down" || type === "up") file.clicks.push({ t, x, y, type, button: "left" });
    if (type === "down" || type === "result" || type === "scroll") markers.push({ t, x, y, type });
  }
  requireDemo(markers.length <= 4096 && file.moves.length, "Expected pointer positions and at most 4096 actions");
  return { file, markers };
}

export function browserInfo(p: Project, assetId: string) {
  return p.takes.find((t) => t.capture?.clock === "browser" && t.capture.sources[0]?.assetId === assetId)?.capture
    ?.browser;
}

/** Stable source index plus clip identity distinguishes repeated placements. */
export function demoActions(
  p: Project,
  assetId: string,
  options: { clipId?: string; index?: number; offset?: number; limit?: number } = {},
) {
  const { clipId, index, offset = 0, limit = 50 } = options;
  const info = browserInfo(p, assetId);
  requireDemo(
    info &&
      time(offset) &&
      time(limit) &&
      limit >= 1 &&
      limit <= 100 &&
      (index === undefined || (time(index) && index < info.markers.length)),
    "Invalid recording or action page",
  );
  const rows = [];
  let skip = offset;
  const visible = p.tracks.find((t) => t.id === "video")?.hidden ? [] : screenClips(p);
  for (const c of visible) {
    if (c.assetId !== assetId || (clipId !== undefined && c.id !== clipId)) continue;
    const end = clipSourceEnd(c);
    for (let i = index ?? 0; i < (index === undefined ? info.markers.length : index + 1); i++) {
      const e = info.markers[i];
      if (e.t < c.in || e.t >= end) continue;
      if (skip) {
        skip--;
        continue;
      }
      if (rows.length === limit) return { rows, next: offset + limit };
      rows.push({
        ...e,
        index: i,
        clipId: c.id,
        assetId,
        timeline: Math.min(c.start + c.duration - 1, toTimeline(c, e.t)),
        evidence: e.type === "result" ? "annotated" : "observed",
      });
    }
  }
  return { rows, next: null };
}

/** Propose separately held views. Smooth zoom blocks use the existing spring between adjacent targets. */
export function demoFocus(
  p: Project,
  assetId: string,
  index: number,
  options: { clipId?: string; level?: number; lead?: number; hold?: number; resultIndex?: number; skip?: boolean } = {},
) {
  const { level = 1.65, lead = 450_000, hold = 2_000_000, resultIndex } = options;
  requireDemo(
    time(lead) && time(hold) && hold > 0 && Number.isFinite(level) && level >= 1.1 && level <= 4,
    "Invalid zoom timing or level",
  );
  const found = demoActions(p, assetId, { index, clipId: options.clipId });
  const candidates: AutoCandidate[] = [];
  if (found.rows.length !== 1) return { candidates, occurrences: found, reason: "Choose one visible occurrence" };
  const first = found.rows[0];
  const clip = p.clips.find((c) => c.id === first.clipId)!;
  const result =
    resultIndex === undefined ? undefined : demoActions(p, assetId, { clipId: clip.id, index: resultIndex }).rows[0];
  if (resultIndex !== undefined)
    requireDemo(result?.type === "result" && result.t > first.t, "Choose a later visible result on this clip");
  const start = Math.max(clip.in, first.t - lead),
    end = Math.min(clipSourceEnd(clip), (result ?? first).t + hold);
  const fallback = (reason: string) => ({ candidates, reason });
  if (options.skip) return fallback("Keep the full screen");
  if (end - start < MIN_ZOOM || end - (result ?? first).t < 400_000)
    return fallback("Keep the wide shot or record more time to show the outcome");
  const add = (e: DemoEvent, a: number, b: number) =>
    candidates.push({
      assetId,
      start: a,
      end: b,
      level,
      focus: { kind: "point", x: e.x, y: e.y },
      animation: "smooth",
      origin: "auto",
    });
  if (result && result.t - start >= MIN_ZOOM && end - result.t >= MIN_ZOOM) {
    add(first, start, result.t);
    add(result, result.t, end);
  } else if (result) {
    const dx = Math.abs(result.x - first.x),
      dy = Math.abs(result.y - first.y);
    const fit = Math.min(level, 0.8 / Math.max(dx, dy));
    if (fit < 1.1) return fallback("Keep the wide shot to show both the action and result");
    add({ ...first, x: (first.x + result.x) / 2, y: (first.y + result.y) / 2 }, start, end);
    candidates[0].level = fit;
  } else add(first, start, end);
  // Regenerating one view must never wipe unrelated auto blocks. Round the
  // timeline interval outward so a retimed minimum-length hold survives.
  const speed = clip.speed ?? 1;
  const range = {
    start: clip.start + Math.floor((start - clip.in) / speed),
    end: Math.min(clip.start + clip.duration, clip.start + Math.ceil((end - clip.in) / speed)),
  };
  const source = { start: toSource(clip, range.start), end: toSource(clip, range.end) };
  if (
    screenClips(p).some(
      (c) =>
        c.id !== clip.id &&
        (overlaps(span(c), range) || (c.assetId === assetId && c.in < source.end && clipSourceEnd(c) > source.start)),
    ) ||
    p.zooms?.some(
      (z) =>
        z.assetId === assetId &&
        z.origin === "auto" &&
        overlaps(z, source) &&
        (z.start < source.start || z.end > source.end),
    )
  )
    return { candidates: [], reason: "Review overlapping auto zooms or shared placements first" };
  const command: Command = { type: "zoomAuto", candidates, range };
  return { candidates, command, revision: p.revision, reason: "Review the proposed framing" };
}

type Span = { start: number; end: number };
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const span = (c: { start: number; duration: number }) => ({ start: c.start, end: c.start + c.duration });

/** Source-time idle intervals must be confirmed by the editor. Absence of clicks alone
 * is not evidence that a page has finished loading or a narrator has stopped speaking. */
export function planDemoPace(p: Project, clipId: string, idle: Span[], protect: Span[] = [], margin = 750_000) {
  const clip = screenClips(p).find((c) => c.id === clipId);
  const asset = p.assets.find((a) => a.id === clip?.assetId);
  const info = asset && browserInfo(p, asset.id);
  requireDemo(clip && asset && info, "Choose a browser recording on the timeline");
  requireDemo(
    idle.length <= 200 &&
      protect.length <= 200 &&
      time(margin) &&
      [...idle, ...protect].every((r) => time(r.start) && time(r.end) && r.end > r.start && r.end <= asset.duration),
    "Invalid source intervals",
  );
  const guard = [
    ...protect,
    ...p.transcript.filter(w => w.assetId === asset.id),
    ...info.markers.map((e) => ({ start: e.t, end: e.t + 1 })),
    ...(p.zooms ?? []).filter((z) => z.assetId === asset.id && z.origin === "manual"),
  ];
  const blocked = [...(p.captions ?? []), ...p.clips.filter((c) => c.id !== clip.id)].map(span);
  const cuts: Span[] = [];
  const skipped: { range: Span; reason: string }[] = [];
  for (const r of [...idle].sort((a, b) => a.start - b.start)) {
    const start = r.start + margin,
      end = r.end - margin;
    const skip = (reason: string) => skipped.push({ range: r, reason });
    if (end <= start || start < clip.in || end > clipSourceEnd(clip)) {
      skip("Outside this placement or shorter than the margins.");
      continue;
    }
    if (asset.hasAudio && !clip.muted && clip.sourceStream !== "picture") {
      skip("Protecting the original sound.");
      continue;
    }
    if (guard.some((g) => overlaps(g, { start, end }))) {
      skip("Overlaps a marker, instruction, manual zoom or protected interval.");
      continue;
    }
    const cut = { start: toTimeline(clip, start), end: toTimeline(clip, end) };
    if (cut.end <= cut.start || blocked.some((g) => overlaps(g, cut))) {
      skip("Check the duration and overlapping captions, narration or layers.");
      continue;
    }
    requireDemo(!cuts.some((g) => overlaps(g, cut)), "Overlapping idle intervals");
    cuts.push(cut);
  }
  const command: Command | null = cuts.length
    ? {
        type: "batch",
        commands: cuts
          .slice()
          .reverse()
          .map((c) => ({ type: "cutRange", ...c, ripple: true })),
      }
    : null;
  return { revision: p.revision, cuts, skipped, command };
}

export type ReplaceDemoStep = { type: "replaceDemoStep"; clipId: string; from: string; assetId: string; fit: boolean; preserveText?: boolean };
/** Swap one whole screen clip. Split a longer source at the two step boundaries first.
 * A fit preserves the timeline and retimes only the replacement picture and its pointer. */
export function planDemoStep(p: Project, clipId: string, assetId: string, fit = false, preserveText = false) {
  const c = screenClips(p).find((c) => c.id === clipId);
  const old = p.assets.find((a) => a.id === c?.assetId),
    next = p.assets.find((a) => a.id === assetId);
  requireDemo(
    c && old && next && old.id !== next.id && browserInfo(p, old.id) && browserInfo(p, next.id),
    "Choose a screen step and another imported browser take",
  );
  requireDemo(old.width && old.height && next.width && next.height && next.width * old.height === next.height * old.width,
    "Different aspect ratio. Recapture at the original aspect ratio or reframe manually.");
  requireDemo(!screenClips(p).some((v) => v.assetId === next.id), "Use a spare take so source zooms remain isolated");
  const speed = next.duration / c.duration;
  const other = p.clips.filter((v) => v.id !== clipId && overlaps(span(c), span(v))).map((v) => v.id);
  const captions = (p.captions ?? []).filter((v) => overlaps(span(c), span(v)));
  const attached = (p.captions ?? []).filter(v => v.clipId === c.id ||
    (!v.clipId && v.assetId === old.id && overlaps(span(c), span(v))));
  const end = clipSourceEnd(c);
  const words = p.transcript.filter(w => w.assetId === old.id && w.start < end && w.end > c.in);
  requireDemo(!(old.hasAudio || next.hasAudio) || c.muted || c.sourceStream === "picture",
    "Review speech alignment. Replace only a silent or separated picture step.");
  requireDemo(!p.transcript.some(w => w.assetId === next.id), "Use a spare without competing text.");
  if (words.length || attached.length) {
    requireDemo(!old.hasAudio && !next.hasAudio, "Review speech alignment before replacing this step");
    requireDemo(preserveText === true, "Review the instructions. Set preserveText true only if the same words apply.");
    const ids = new Set(words.map(w => w.id));
    requireDemo(!p.clips.some(layer => layer.bindings?.some(b =>
      b.kind === "word" && b.instanceId === c.instanceId && b.wordId && ids.has(b.wordId))),
      "Review word-linked motion before replacing this step.");
    requireDemo(words.every(w => w.start >= c.in && w.end <= end) &&
      attached.every(v => v.clipId === c.id && v.assetId === old.id && v.start >= c.start &&
        v.start + v.duration <= c.start + c.duration && v.wordIds?.length && v.wordIds.every(id => ids.has(id))),
      "Split between instructions. Review crossing words or unbound captions first.");
  }
  requireDemo(
    !(c.effects?.length || c.masks?.length) || (speed === 1 && !c.in && (c.speed ?? 1) === 1),
    "Review source-timed effects and masks before retiming this step",
  );
  const manual = (p.zooms ?? []).filter(z => z.assetId === old.id && z.origin === "manual" && z.start < end && z.end > c.in);
  const command: ReplaceDemoStep | null =
    speed === 1 || (fit && speed >= 0.25 && speed <= 4)
      ? { type: "replaceDemoStep", clipId, from: old.id, assetId, fit, ...(preserveText && { preserveText }) }
      : null;
  return {
    revision: p.revision,
    command,
    speed,
    resized: old.width !== next.width,
    instructionCount: words.length,
    reviewZoomIds: manual.map(z => z.id),
    ...(speed !== 1 && { timing: speed < .25 || speed > 4 ? "Outside 0.25–4×. Trim or recapture." :
      "Trim or recapture for natural speed. Use fit only after reviewing the timing." }),
    naturalDelta: next.duration - c.duration,
    protectedClips: other,
    protectedCaptions: captions.map((v) => v.id),
    range: span(c),
  };
}

export function replaceDemoStep(p: Project, request: ReplaceDemoStep, uid: () => string) {
  const { assetId, clipId, fit } = request;
  const { command, speed } = planDemoStep(p, clipId, assetId, fit, request.preserveText);
  requireDemo(
    typeof fit === "boolean" && command && command.from === request.from,
    "Review the changed step and explicitly choose fit",
  );
  const clip = p.clips.find((c) => c.id === clipId)!;
  const sourceEnd = clipSourceEnd(clip);
  // The old source and its other placements keep their zooms. Carry point overrides
  // across in timeline time, without reusing the previous recording's click data.
  for (const z of [...(p.zooms ?? [])]) {
    if (z.assetId !== clip.assetId || z.origin !== "manual" || z.start >= sourceEnd || z.end <= clip.in) continue;
    const scale = speed / (clip.speed ?? 1);
    const start = Math.round((Math.max(clip.in, z.start) - clip.in) * scale);
    const end = Math.min(
      p.assets.find((a) => a.id === assetId)!.duration,
      Math.round((Math.min(sourceEnd, z.end) - clip.in) * scale),
    );
    requireDemo(
      end > start && !p.zooms!.some((o) => o.assetId === assetId && overlaps(o, { start, end })),
      "Review conflicting zooms before replacing this step",
    );
    p.zooms!.push({ ...structuredClone(z), id: uid(), assetId, start, end });
  }
  const replacement = p.assets.find((a) => a.id === assetId)!;
  if (command.preserveText) {
    // Clone source words so other placements and the original remain editable.
    const ids = new Map<string, string>();
    const map = (t: number) => Math.min(replacement.duration, Math.round((t - clip.in) * speed / (clip.speed ?? 1)));
    for (const w of p.transcript.slice()) {
      if (w.assetId !== clip.assetId || w.start >= sourceEnd || w.end <= clip.in) continue;
      const id = uid(), start = map(w.start), end = map(w.end);
      requireDemo(end > start, "Keep the original timing for very short words.");
      ids.set(w.id, id);
      p.transcript.push({ ...w, assetId, id, start, end });
    }
    for (const cue of p.captions ?? []) {
      if (cue.clipId !== clip.id || !overlaps(span(cue), span(clip))) continue;
      cue.assetId = assetId;
      cue.wordIds = cue.wordIds!.map(id => ids.get(id)!);
    }
  }
  if (!replacement.hasAudio) delete clip.sourceStream;
  if (!clip.demoJoin || clip.in || sourceEnd !== p.assets.find((a) => a.id === clip.assetId)!.duration)
    clip.demoJoin = { assetId: clip.assetId!, start: clip.in, end: sourceEnd };
  clip.assetId = assetId;
  clip.in = 0;
  clip.speed = speed;
}

/** Resolve authorized styles outside the engine. These are copied values, never live links.
 * Explicit zoom blocks and per-clip framing are independent of these project defaults. */
export function demoLookCommands(look: ScreenLookValue, cursor: Partial<CursorStyle>): Command[] {
  return [
    { type: "screenLook", value: structuredClone(look) },
    { type: "cursorStyle", value: structuredClone(cursor) },
  ];
}
