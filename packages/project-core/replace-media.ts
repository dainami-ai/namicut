import { audioLineage, speechOrigin, transcriptBindings } from "./speech";
import type { Asset, Project } from "./index";

/** Shared by the probe and reducer. A linked clean voice occupies its own
 * audio lane. Switch that lane to the replacement's audio without losing
 * its edits. Never overwrite a separately placed derivative. */
export function replacementVoices(p: Project, from: string, asset: Asset, keepVoice = false) {
  const voices = new Set(p.assets.filter(a => a.processed?.stem === "voice" &&
    speechOrigin(p,a.id) === from).map(a => a.id));
  const pieces = p.clips.filter(c => c.assetId === from);
  const linked = p.clips.filter(c => c.assetId && voices.has(c.assetId));
  // Resolve legacy transcripts before switching any clip IDs. Never combine
  // two independently transcribed sets of words into the new performance.
  const ambiguous = new Set<string>();
  const bindings = transcriptBindings(p, ambiguous);
  const speechIds = new Set([from, bindings.get(from) ?? from, ...linked.flatMap(c => audioLineage(p,c.assetId!))]);
  const owners = new Set(p.transcript.filter(w => speechIds.has(w.assetId)).map(w => w.assetId));
  const problems: string[] = [];
  if (!keepVoice && (ambiguous.has(from) || owners.size > 1))
    problems.push("Multiple transcripts are linked to this source. Resolve them before replacing it.");
  if (p.assets.find(a => a.id === from)?.processed?.stem === "voice")
    problems.push("Replace the original recording, then clean its new audio.");
  if (typeof keepVoice !== "boolean") problems.push("keepVoice must be a boolean.");
  if (keepVoice) {
    if (asset.kind !== "video" || !linked.length || pieces.some(c => !c.muted ||
        !c.linkId || !linked.some(v => v.linkId === c.linkId && !v.muted)))
      problems.push("Keeping the cleaned voice requires a linked voice on every muted video piece.");
  } else if (linked.length) {
    if (!asset.hasAudio) problems.push("Choose a replacement with audio or explicitly keep the linked voice.");
    if (linked.some(v => !v.linkId || !pieces.some(c => c.linkId === v.linkId)))
      problems.push("A cleaned voice is placed separately. Resolve it before replacing the original.");
  }
  return { voices, linked, problems, speechIds, words: owners.size > 0 };
}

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
  const bindings = transcriptBindings(p);
  const order: Record<Asset["kind"], number> = { video: 0, image: 1, audio: 2 };
  return ids.map(id => p.assets.find(a => a.id === id)).filter((a): a is Asset => !!a && a.kind !== "image")
    .sort((a, b) => order[a.kind] - order[b.kind])
    .map(a => {
      const uses = p.clips.filter(c => c.assetId === a.id);
      const trackId = group.find(c => c.assetId === a.id)!.trackId;
      return { assetId: a.id, name: a.name, kind: a.kind, track: p.tracks.find(t => t.id === trackId)?.name || trackId, pieces: uses.length,
        needed: Math.max(...uses.map(c => c.in + Math.round(c.duration * (c.speed ?? 1)))),
        words: p.transcript.filter(w => w.assetId === (bindings.get(a.id) ?? a.id)).length };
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
