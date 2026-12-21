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

/** Lane names act as the lane's role until lanes carry a Voice / Music / SFX role. */
export const notSpeechLane = /^(music|sfx|sound effects?|background music)(?:\s+\d+)?$/i;
const voiceLane = /^(voice|voices|voice-?over|narration|microphone|mic|dialogue)(?:\s+\d+)?$/i;
/** Words in a sound's own name that say it is music or an effect. */
const notSpeechName = /\b(music|bgm|song|soundtrack|instrumental|sfx|sound effects?)\b/i;
/** Audio files shorter than this are sound effects (hits, pops, swooshes). */
export const SHORT_SOUND = 5_000_000;

/** Decided per sound: a recording or footage is speech; an audio file is speech
 * unless it is short (a sound effect) or its name says music or SFX. A lane named
 * for voice, music or SFX decides for every sound on it. */
function mayHoldSpeech(a: Asset, clipName: string, laneName: string) {
  if (notSpeechLane.test(laneName)) return false;
  if (voiceLane.test(laneName) || a.kind !== "audio" || a.takeId) return true;
  return a.duration >= SHORT_SOUND && !notSpeechName.test(a.name) && !notSpeechName.test(clipName);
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
    if (!track || !mayHoldSpeech(assets.get(c.assetId!)!, c.name, track.name.trim())) continue;
    if (track.kind === "video" && (withMic.has(c.linkId) || !["video","camera"].includes(c.trackId))) continue;
    if (track.kind === "audio" || track.kind === "video") ids.add(c.assetId!);
  }
  return [...ids];
}

/** The speech tools or model are missing or broken: an app problem, not a clip problem. */
export const SPEECH_TOOLS_PROBLEM = "Speech tools are missing or damaged. Reinstall NamiCut, then retry.";
const CLIP_PROBLEM = "Couldn't transcribe this sound.";
/** One short plain line for the UI. Paths, error codes and tool output stay in the log. */
export function speechFailure(error: unknown): { text: string; app: boolean } {
  const e = error as { code?: unknown; syscall?: unknown; message?: unknown } | null;
  const message = String(e?.message ?? error ?? "").replace(/^Error:\s*/, "").trim();
  const spawn = /^spawn\b/.test(String(e?.syscall ?? "")) || /^spawn\s/.test(message);
  if (spawn || /^Model verification failed/.test(message)) return { text: SPEECH_TOOLS_PROBLEM, app: true };
  const raw = !message || message.length > 120 || /[\n/\\]|\bE[A-Z]{2,}\b|\bspawn\b/.test(message);
  return { text: raw ? CLIP_PROBLEM : message, app: false };
}
