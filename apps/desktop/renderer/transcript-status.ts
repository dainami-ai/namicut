import { timelineTranscript, type Project } from "../../../packages/project-core/index";
import { speechSources, noSpeech } from "../../../packages/project-core/speech-policy";
import type { TranscriptionQueueState } from "./transcription-ui";

export function transcriptSources(project: Project) {
  const dialogue = new Set(speechSources(project));
  const recorded = new Set(project.transcript.map((w) => w.assetId));
  const counts = new Map<string, number>();
  for (const w of timelineTranscript(project)) counts.set(w.assetId, (counts.get(w.assetId) ?? 0) + 1);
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
      name: a.name.replace(/\.[^.]+$/, ""),
      start: starts.get(a.id),
      count: counts.get(a.id) ?? 0,
      silent: noSpeech(a),
      transcribed: recorded.has(a.id),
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
  const id = source.id;
  if (queue.active?.assetId === id) return "working";
  if (queue.queued.some((q) => q.assetId === id)) return "queued";
  if (excluded.includes(id)) return "skipped";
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
