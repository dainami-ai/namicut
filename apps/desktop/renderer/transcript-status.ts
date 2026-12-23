import { laneRole, timelineTranscript, type Project } from "../../../packages/project-core/index";
import { transcriptBindings } from "../../../packages/project-core/speech";
import { speechSources, noSpeech } from "../../../packages/project-core/speech-policy";
import type { TranscriptionQueueState } from "./transcription-ui";
import { recordingAudio } from "./timeline-view";

export function transcriptSources(project: Project) {
  const dialogue = new Set(speechSources(project));
  const recorded = new Set(project.transcript.map((w) => w.assetId));
  const bindings = transcriptBindings(project);
  const placed = new Map(project.clips.map(c => [c.id,c.assetId]));
  const counts = new Map<string, number>();
  for (const w of timelineTranscript(project)) {
    const id = placed.get(w.clipId) ?? w.assetId;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const starts = new Map<string, number>();
  const audible = new Set<string>();
  const muted = new Set(project.tracks.filter((t) => t.muted).map((t) => t.id));
  for (const c of project.clips) {
    if (!c.assetId || c.sourceStream === "picture") continue;
    starts.set(c.assetId, Math.min(starts.get(c.assetId) ?? Infinity, c.start));
    if (!muted.has(c.trackId) && !c.muted && c.volume > 0) audible.add(c.assetId);
  }
  const removed = new Set(project.removedMedia?.flatMap((m) => m.clips.map((c) => c.assetId)));
  return project.assets
    .filter((a) => a.hasAudio && (starts.has(a.id) || removed.has(a.id)))
    .map((a) => ({
      id: a.id,
      transcriptId: bindings.get(a.id) ?? a.id,
      name: a.name.replace(/\.[^.]+$/, ""),
      start: starts.get(a.id),
      count: counts.get(a.id) ?? 0,
      silent: noSpeech(a),
      transcribed: recorded.has(bindings.get(a.id) ?? a.id),
      audible: audible.has(a.id),
      eligible: dialogue.has(a.id),
    }))
    .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
}

export function sourceStatus(
  source: ReturnType<typeof transcriptSources>[number],
  queue: TranscriptionQueueState,
  excluded: string[],
  modelReady: boolean,
): SourceStatus {
  const id = source.transcriptId;
  if (queue.active?.assetId === id) return "working";
  if (queue.queued.some((q) => q.assetId === id)) return "queued";
  if (excluded.includes(source.id) || excluded.includes(id)) return "skipped";
  if (queue.errors[id]) return "failed";
  if (!source.audible) return source.start == null ? "removed" : "muted";
  if (source.count) return "ready";
  if (source.silent) return "silent";
  if (source.transcribed) return "empty";
  if (!source.eligible) return "other";
  return modelReady ? "missing" : "setup";
}

export type SourceStatus = keyof typeof statusLabels;
export const statusLabels = {
  working: "Transcribing",
  queued: "Queued",
  skipped: "Skipped",
  failed: "Needs attention",
  muted: "Muted",
  removed: "Removed from timeline",
  ready: "Transcript ready",
  silent: "No speech detected",
  empty: "No words in this edit",
  other: "Other audio",
  missing: "No transcript yet",
  setup: "Model needed",
};

export function projectStatus(states: SourceStatus[]) {
  return (
    [
      "working",
      "queued",
      "failed",
      "setup",
      "missing",
      "ready",
      "silent",
      "empty",
      "skipped",
      "other",
      "muted",
      "removed",
    ] as const
  ).find((k) => states.includes(k));
}

type Row = ReturnType<typeof transcriptSources>[number] & { status: SourceStatus };

/** Where a sound sits: the lane the timeline shows it on (linked mic sound sits on its picture's lane). */
function soundLanes(project: Project) {
  const attached = recordingAudio(project);
  const clips = new Map(project.clips.map((c) => [c.id, c]));
  const lane = new Map<string, string>();
  const placed = [...project.clips, ...(project.removedMedia ?? []).flatMap((m) => m.clips)];
  for (const c of placed) {
    if (!c.assetId || c.sourceStream === "picture" || lane.has(c.assetId)) continue;
    lane.set(c.assetId, clips.get(attached.owner.get(c.id) ?? "")?.trackId ?? c.trackId);
  }
  return lane;
}

/** Details dropdown: one group per timeline lane, in timeline order. Music and sound-effect
 * lanes, and lanes with no speech on them, start folded unless something there needs a look. */
export function laneGroups<T extends Row>(project: Project, rows: readonly T[]) {
  const lanes = soundLanes(project);
  const groups = project.tracks
    .map((t) => ({ id: t.id, name: t.name, other: t.kind === "audio" && laneRole(t) !== "voice", rows: rows.filter((r) => lanes.get(r.id) === t.id) }))
    .filter((g) => g.rows.length);
  const lost = rows.filter((r) => !groups.some((g) => g.rows.includes(r)));
  if (lost.length) groups.push({ id: "", name: "Other", other: false, rows: lost });
  return groups.map(({ other, ...g }) => ({
    ...g,
    folded:
      (other || g.rows.every((r) => !r.eligible && !r.count)) &&
      !g.rows.some((r) => ["working", "queued", "failed"].includes(r.status)),
  }));
}

/** The one-line right side of a Details row: a state word, a button, or both. */
export function rowState(row: Row, queue: TranscriptionQueueState): {
  word?: string;
  action?: "transcribe" | "retry" | "cancel" | "include";
} {
  switch (row.status) {
    case "ready":
    case "empty":
      return { word: "Done" };
    case "silent":
      return { word: "No speech" };
    case "working":
      return { word: queue.active?.percent != null ? `Transcribing · ${queue.active.percent}%` : "Transcribing", action: "cancel" };
    case "queued":
      return { word: "Queued", action: "cancel" };
    case "failed":
      return { word: queue.errors[row.id] === "Cancelled" ? "Cancelled" : "Couldn't transcribe", action: "retry" };
    case "skipped":
      return { word: "Skipped", action: "include" };
    case "muted":
      return { word: "Muted" };
    case "removed":
      return { word: "Removed" };
    default:
      return { action: "transcribe" };
  }
}

/** Footer line. A broken speech tool is one line for the app; nothing else is counted next to it. */
export function footerState(rows: readonly Row[], queue: TranscriptionQueueState) {
  if (queue.problem) return { dot: "failed" as const, text: "Speech tools not working", problem: true };
  const status = projectStatus(rows.map((r) => r.status));
  const count = (s: SourceStatus) => rows.filter((r) => r.status === s).length;
  const percent = queue.active?.percent;
  const text =
    status === "working" && percent != null
      ? `Transcribing · ${percent}%`
      : status === "missing"
        ? `${count("missing")} to transcribe`
        : status === "failed"
          ? `${count("failed")} couldn't transcribe`
          : status
            ? statusLabels[status]
            : "No timeline audio";
  return { dot: status, text, problem: false };
}

/** Lane menu: Transcribe lane shows when the lane holds sound, and sends the sounds
 * that have no words yet (and were not found silent) to the queue. */
export function laneTranscription(project: Project, trackId: string, excluded: readonly string[] = []) {
  const lanes = soundLanes(project);
  const bindings = transcriptBindings(project);
  const words = new Set(project.transcript.map((w) => w.assetId));
  const sounds = project.assets.filter(
    (a) => a.hasAudio && lanes.get(a.id) === trackId && !excluded.includes(a.id) && project.clips.some((c) => c.assetId === a.id),
  );
  return { show: sounds.length > 0, todo: sounds.filter((a) => !words.has(bindings.get(a.id) ?? a.id) && !noSpeech(a)).map((a) => a.id) };
}

/** Clip menu label for its sound. */
export function clipTranscribeLabel(project: Project, assetId: string, queue: TranscriptionQueueState) {
  assetId = transcriptBindings(project).get(assetId) ?? assetId;
  if (queue.active?.assetId === assetId || queue.queued.some((q) => q.assetId === assetId)) return "Cancel transcription";
  return project.transcript.some((w) => w.assetId === assetId) ? "Transcribe again" : "Transcribe";
}
