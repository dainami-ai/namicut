import type { Asset, Project } from "./index";

export type ReplaceTarget = {
  assetId: string; name: string; kind: Asset["kind"];
  /** Track the linked piece sits on (e.g. "Speaker cutout"). */
  track: string;
  /** Pieces in the whole project that use this file. */
  pieces: number;
  /** Longest source time any piece needs (µs); a replacement must be at least this long. */
  needed: number;
  /** Transcript words that belong to this file. */
  words: number;
};

/** Files used by the selected piece and the pieces linked to it (camera, cutout, voice …). */
export function replaceTargets(p: Project, clipId: string): ReplaceTarget[] {
  const clip = p.clips.find(c => c.id === clipId);
  if (!clip?.assetId) return [];
  const group = clip.linkId ? p.clips.filter(c => c.linkId === clip.linkId) : [clip];
  const ids = [...new Set(group.map(c => c.assetId).filter((id): id is string => !!id))];
  const order: Record<Asset["kind"], number> = { video: 0, image: 1, audio: 2 };
  return ids.map(id => p.assets.find(a => a.id === id)).filter((a): a is Asset => !!a && a.kind !== "image")
    .sort((a, b) => order[a.kind] - order[b.kind])
    .map(a => {
      const uses = p.clips.filter(c => c.assetId === a.id);
      const trackId = group.find(c => c.assetId === a.id)!.trackId;
      return { assetId: a.id, name: a.name, kind: a.kind, track: p.tracks.find(t => t.id === trackId)?.name || trackId, pieces: uses.length,
        needed: Math.max(...uses.map(c => c.in + Math.round(c.duration * (c.speed ?? 1)))),
        words: p.transcript.filter(w => w.assetId === a.id).length };
    });
}

const STEP = 20_000; // 20 ms loudness grid
const MAX_SHIFT = 2_000_000;

/** Compare the loudness pattern of two recordings. `offset` (µs) is how much later the new file says the same thing. */
export function speechMatch(oldPeaks: number[], oldDuration: number, newPeaks: number[], newDuration: number) {
  const grid = (peaks: number[], duration: number) => {
    const n = Math.floor(duration / STEP), out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = peaks[Math.min(peaks.length - 1, Math.floor((i * STEP / duration) * peaks.length))] || 0;
    const mean = out.reduce((s, v) => s + v, 0) / (n || 1);
    const sd = Math.sqrt(out.reduce((s, v) => s + (v - mean) ** 2, 0) / (n || 1)) || 1;
    return out.map(v => (v - mean) / sd);
  };
  const a = grid(oldPeaks, oldDuration), b = grid(newPeaks, newDuration);
  let score = -1, shift = 0;
  for (let s = -MAX_SHIFT / STEP; s <= MAX_SHIFT / STEP; s++) {
    let total = 0, n = 0;
    for (let i = Math.max(0, -s); i < Math.min(a.length, b.length - s); i++) { total += a[i] * b[i + s]; n++; }
    if (n > 50 && total / n > score) { score = total / n; shift = s; }
  }
  const offset = shift * STEP;
  return { score: Math.max(0, Math.round(score * 100) / 100), offset, same: score >= 0.85 && Math.abs(offset) <= 40_000 };
}
