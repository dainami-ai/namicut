import { duration, linkedClips, type Command, type Project } from "./index";

export type TimelineGap = { start: number; end: number };

const DEFAULT_MIN_GAP_US = 10_000;

/** Main picture lanes where deleting a clip closes the timeline gap instead of leaving a hole. */
export function isMainPictureTrack(trackId: string): boolean {
  return trackId === "camera" || trackId === "video";
}

/**
 * Resolve the edit command for deleting a selected clip in the editor UI.
 * Main picture clips (camera/screen, or clips linked to them) ripple-cut their span
 * across linked tracks in one undo step; overlays, graphics and unlinked audio clips
 * keep plain non-rippling removal.
 */
export function deleteClipCommand(project: Project, clipId: string): Command | null {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip) return null;
  const group = linkedClips(project, clip);
  const ripples = group.some((c) => !c.motionId && isMainPictureTrack(c.trackId));
  if (!ripples) return { type: "remove", id: clip.id };
  const start = Math.min(...group.map((c) => c.start));
  const end = Math.max(...group.map((c) => c.start + c.duration));
  if (end <= start) return { type: "remove", id: clip.id };
  return { type: "cutRange", start, end, ripple: true };
}

/**
 * Empty gaps on a primary picture track that can be selected and closed.
 * When camera clips exist, gaps are tracked on the camera lane so sparse screen B-roll
 * spaces over continuous camera footage are not misreported as holes.
 */
export function trackGaps(
  project: Project,
  trackId: string,
  minGap = DEFAULT_MIN_GAP_US,
): TimelineGap[] {
  if (!isMainPictureTrack(trackId)) return [];
  if (trackId === "video" && project.clips.some((c) => c.trackId === "camera")) return [];
  const clips = project.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.start - b.start);
  if (!clips.length) return [];
  const gaps: TimelineGap[] = [];
  let cursor = 0;
  for (const clip of clips) {
    if (clip.start - cursor >= minGap) gaps.push({ start: cursor, end: clip.start });
    cursor = Math.max(cursor, clip.start + clip.duration);
  }
  // Sound that outlasts every picture plays over an empty background.
  const total = duration(project);
  const covered = project.clips.some((c) => (c.motionId || project.tracks.find((t) => t.id === c.trackId)?.kind !== "audio") &&
    c.start + c.duration > cursor);
  if (!covered && total - cursor >= minGap) gaps.push({ start: cursor, end: total });
  return gaps;
}

/** Return the closable gap under `at` (microseconds) on `trackId`, if any. */
export function findTrackGapAt(
  project: Project,
  trackId: string,
  at: number,
  minGap = DEFAULT_MIN_GAP_US,
): TimelineGap | null {
  const direct = trackGaps(project, trackId, minGap).find((g) => at >= g.start && at < g.end);
  if (direct) return direct;
  if (trackId === "video" && !project.clips.some((c) => c.trackId === "video" && at >= c.start && at < c.start + c.duration)) {
    const camGap = trackGaps(project, "camera", minGap).find((g) => at >= g.start && at < g.end);
    if (camGap && !project.clips.some((c) => c.trackId === "video" && c.start < camGap.end && c.start + c.duration > camGap.start))
      return camGap;
  }
  return null;
}
