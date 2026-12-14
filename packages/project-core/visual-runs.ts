import type { Clip, Project } from "./index";

/** Preview key per media clip: back-to-back splits of one file (same track, continuous source, same speed)
 * share the first clip's id, so the viewer keeps one decoder playing instead of loading a new one at each split. */
export function visualRunKeys(project: Project): Map<string, string> {
  const keys = new Map<string, string>();
  const byTrack = new Map<string, Clip[]>();
  for (const c of project.clips) if (c.assetId) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) || []), c]);
  for (const clips of byTrack.values()) {
    clips.sort((a, b) => a.start - b.start);
    clips.forEach((c, i) => {
      const prev = clips[i - 1], rate = c.speed ?? 1;
      const continues = !!prev && prev.assetId === c.assetId && (prev.speed ?? 1) === rate &&
        prev.start + prev.duration === c.start && Math.abs(prev.in + Math.round(prev.duration * rate) - c.in) <= 1;
      keys.set(c.id, continues ? keys.get(prev.id)! : c.id);
    });
  }
  return keys;
}
