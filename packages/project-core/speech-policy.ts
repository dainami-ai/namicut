import { laneRole, type Asset, type Project } from "./index";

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

/** Test audible placements, not just the media kind. Lane roles decide: voice lanes and
 * footage are checked, music and sound-effect lanes never are. A recorded mic wins over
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
    if (!track || (track.kind === "audio" && laneRole(track) !== "voice")) continue;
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
