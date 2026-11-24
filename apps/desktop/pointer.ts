import { timelineWords, type Project } from "../../packages/project-core/index";

/**
 * What the user is pointing at in a video, so they can say "fix this" in their agent's chat.
 * The renderer sends its selection; agents read it with editor_pointer. Nothing is pushed to agents.
 */
export type PointerParts = { clips: boolean; time: boolean; words: boolean; notes: boolean; frame: boolean };
export type Pointer = {
  projectId: string;
  clipIds: string[];
  /** Timeline word keys (`<clipId>-<wordId>`), as the transcript and timeline select them. */
  wordKeys: string[];
  noteIds: string[];
  playhead: number;
  parts: PointerParts;
  at: number;
};
export const DEFAULT_PARTS: PointerParts = { clips: true, time: true, words: true, notes: true, frame: false };

const ids = (v: unknown, max = 200) =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 200))].slice(0, max) : [];

/** Validates what the renderer sends. Unknown fields are dropped. */
export function readPointer(value: unknown, now = Date.now()): Pointer {
  const v = (value ?? {}) as Record<string, unknown>;
  if (typeof v.projectId !== "string" || !v.projectId) throw new Error("Pointer needs a projectId");
  const p = (v.parts ?? {}) as Record<string, unknown>;
  const part = (k: keyof PointerParts) => (typeof p[k] === "boolean" ? (p[k] as boolean) : DEFAULT_PARTS[k]);
  const playhead = typeof v.playhead === "number" && Number.isFinite(v.playhead) && v.playhead >= 0 ? Math.round(v.playhead) : 0;
  return {
    projectId: v.projectId,
    clipIds: ids(v.clipIds),
    wordKeys: ids(v.wordKeys, 2000),
    noteIds: ids(v.noteIds),
    playhead,
    parts: { clips: part("clips"), time: part("time"), words: part("words"), notes: part("notes"), frame: part("frame") },
    at: now,
  };
}

export type ResolvedPointer = {
  projectId: string;
  empty: boolean;
  clips?: { id: string; name: string; track: string; start: number; end: number }[];
  range?: { start: number; end: number };
  words?: { text: string; start: number; end: number; count: number };
  notes?: { id: string; text: string; time: number; end?: number; status: string; drawing: boolean }[];
  frameTime?: number;
};

/** Turns ids into names, times and text against the current project. Gone items are skipped. */
export function resolvePointer(project: Project, pointer: Pointer): ResolvedPointer {
  const out: ResolvedPointer = { projectId: project.id, empty: true };
  const { parts } = pointer;
  const tracks = new Map(project.tracks.map((t) => [t.id, t.name]));
  const clips = pointer.clipIds
    .map((id) => project.clips.find((c) => c.id === id))
    .filter((c): c is Project["clips"][number] => !!c)
    .map((c) => ({ id: c.id, name: c.name, track: tracks.get(c.trackId) || "", start: c.start, end: c.start + c.duration }))
    .sort((a, b) => a.start - b.start);
  const keys = new Set(pointer.wordKeys);
  const words = keys.size
    ? [...new Set(project.transcript.map((w) => w.assetId))]
        .flatMap((assetId) => timelineWords(project, assetId))
        .filter((w) => keys.has(w.key))
        .sort((a, b) => a.start - b.start)
    : [];
  const notes = (project.reviews ?? [])
    .filter((n) => pointer.noteIds.includes(n.id))
    .map((n) => ({ id: n.id, text: n.text, time: n.current?.time ?? n.time, ...(n.end ? { end: n.end } : {}), status: n.status, drawing: (n.marks?.length ?? 0) > 0 }));

  if (parts.clips && clips.length) out.clips = clips;
  if (parts.words && words.length)
    out.words = { text: words.map((w) => w.text).join(" ").slice(0, 2000), start: words[0].start, end: words.at(-1)!.end, count: words.length };
  if (parts.notes && notes.length) out.notes = notes;
  if (parts.time) {
    const spans = [...(parts.clips ? clips : []), ...(out.words ? [out.words] : [])];
    if (spans.length) out.range = { start: Math.min(...spans.map((s) => s.start)), end: Math.max(...spans.map((s) => s.end)) };
  }
  if (parts.frame) out.frameTime = pointer.playhead;
  out.empty = !out.clips && !out.words && !out.notes && out.frameTime === undefined;
  return out;
}

/** The chip text: "clip · 0:14–0:17 · 6 words · 1 note". */
export function pointerLabel(r: ResolvedPointer) {
  const bits: string[] = [];
  if (r.clips?.length === 1) bits.push(`“${r.clips[0].name}”`);
  else if (r.clips?.length) bits.push(`${r.clips.length} clips`);
  if (r.range) bits.push(`${clock(r.range.start)}–${clock(r.range.end)}`);
  if (r.words) bits.push(`${r.words.count} word${r.words.count === 1 ? "" : "s"}`);
  if (r.notes?.length) bits.push(`${r.notes.length} note${r.notes.length === 1 ? "" : "s"}`);
  if (r.frameTime !== undefined) bits.push("frame");
  return bits.join(" · ");
}

export function clock(us: number) {
  const s = Math.max(0, us) / 1e6, m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${r.toFixed(1).padStart(4, "0")}`;
}
