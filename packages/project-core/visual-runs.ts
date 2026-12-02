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

/**
 * Upcoming video clips on visible tracks starting within `lookaheadUs` of `time` whose visual run
 * is not already active. Mounting them warm (paused at `clip.in`) avoids decoder cold-start flashes
 * at real cuts. Bounded to 1 per track (2 if the first upcoming clip is shorter than 1.5 s).
 */
export function upcomingVideoClips(
  project: Project,
  time: number,
  runKeys: Map<string, string>,
  lookaheadUs = 2_500_000,
): Clip[] {
  const videoAssets = new Set(project.assets.filter((a) => a.kind === "video").map((a) => a.id));
  if (!videoAssets.size) return [];
  const hiddenTracks = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const activeRunsByTrack = new Map<string, Set<string>>();
  const candidatesByTrack = new Map<string, Clip[]>();

  for (const c of project.clips) {
    if (!c.assetId || !videoAssets.has(c.assetId) || hiddenTracks.has(c.trackId)) continue;
    const rk = runKeys.get(c.id) ?? c.id;
    if (time >= c.start && time < c.start + c.duration) {
      let set = activeRunsByTrack.get(c.trackId);
      if (!set) activeRunsByTrack.set(c.trackId, (set = new Set()));
      set.add(rk);
    } else if (c.start > time && c.start <= time + lookaheadUs) {
      let list = candidatesByTrack.get(c.trackId);
      if (!list) candidatesByTrack.set(c.trackId, (list = []));
      list.push(c);
    }
  }

  const picked: Clip[] = [];
  for (const track of project.tracks) {
    const candidates = candidatesByTrack.get(track.id);
    if (!candidates?.length) continue;
    candidates.sort((a, b) => a.start - b.start);
    const activeRuns = activeRunsByTrack.get(track.id);
    const seen = new Set<string>();
    const trackPicked: Clip[] = [];
    for (const c of candidates) {
      const rk = runKeys.get(c.id) ?? c.id;
      if (activeRuns?.has(rk) || seen.has(rk)) continue;
      seen.add(rk);
      trackPicked.push(c);
      const limit = trackPicked[0].duration < 1_500_000 ? 2 : 1;
      if (trackPicked.length >= limit) break;
    }
    picked.push(...trackPicked);
  }
  return picked;
}
