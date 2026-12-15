import type { Asset, Project } from "./index";

export type SpeechPreferences = { model: string; language: string; autoTranscribe: boolean };
export const speechLanguages = { auto:"Detect language", en:"English", zh:"Chinese", es:"Spanish", fr:"French", de:"German", ja:"Japanese", ko:"Korean", ms:"Malay", id:"Indonesian", pt:"Portuguese", hi:"Hindi" };
export const turbo = "large-v3-turbo-q5_0";
export function chooseModel(ready: string[], model = "auto", language = "en") {
  const candidates = language === "en" ? ["small.en",turbo,"small","base.en","base","tiny.en"] : [turbo,"small","base"];
  if (model !== "auto") return candidates.includes(model) && ready.includes(model) ? model : null;
  return candidates.find(id => ready.includes(id)) ?? null;
}

export function noSpeech(a: Asset) {
  return a.speech?.method === "silero-vad" && !a.speech.activity.length;
}

/** Test audible placements, not just the media kind. A recorded mic wins over
 * duplicate camera sound, while independent narration can coexist with both. */
export function speechSources(p: Project): string[] {
  const tracks = new Map(p.tracks.map(t => [t.id,t]));
  const assets = new Map(p.assets.map(a => [a.id,a]));
  const audible = p.clips.filter(c => c.assetId && c.sourceStream !== "picture" && !c.muted &&
    c.volume > 0 && !tracks.get(c.trackId)?.muted && assets.get(c.assetId)?.hasAudio);
  const withMic = new Set(audible.filter(c=>c.trackId === "microphone" && c.linkId).map(c=>c.linkId));
  const ids = new Set<string>();
  for (const c of audible) {
    const track = tracks.get(c.trackId);
    if (!track || /^(music|sfx|sound effects?|background music)(?:\s+\d+)?$/i.test(track.name.trim())) continue;
    if (track.kind === "video" && (withMic.has(c.linkId) || !["video","camera"].includes(c.trackId))) continue;
    if (track.kind === "audio" || track.kind === "video") ids.add(c.assetId!);
  }
  return [...ids];
}
