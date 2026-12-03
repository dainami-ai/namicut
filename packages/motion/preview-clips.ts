import { activeClips, type Clip, type Project } from "../project-core/index";

/** Retain the next two graphics plus any starting within 2.5 s (at most four ahead) and the last one. Active layers are never dropped. */
export function previewClips(project: Project, time: number, warm: boolean): Clip[] {
  const active = activeClips(project, time);
  if (!warm) return active;
  const ids = new Set(active.map(c => c.id));
  const candidates = project.clips.filter(c => c.motionId && !ids.has(c.id) &&
    !project.tracks.find(t => t.id === c.trackId)?.hidden);
  const upcoming = candidates.filter(c => c.start > time)
    .sort((a, b) => a.start - b.start).filter((c, i) => i < 2 || (i < 4 && c.start <= time + 2_500_000));
  const previous = candidates.filter(c => c.start + c.duration <= time)
    .sort((a, b) => b.start + b.duration - a.start - a.duration).slice(0, 1);
  const retained = new Set([...active, ...upcoming, ...previous].map(c => c.id));
  return project.clips.filter(c => retained.has(c.id)).sort((a, b) =>
    project.tracks.findIndex(t => t.id === a.trackId) - project.tracks.findIndex(t => t.id === b.trackId));
}

export function motionPreviewTime(clip: Clip, time: number): number {
  const relative = Math.max(0, Math.min(time - clip.start, Math.max(0, clip.duration - 1)));
  return (relative * (clip.speed ?? 1) + clip.in) / 1_000_000;
}
