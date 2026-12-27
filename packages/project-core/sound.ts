import type { Asset, Clip, Project } from "./index";

export type SoundChange = {
  clipIds: string[];
  denoise: number;
  volume?: number;
};
export type SoundCommand = SoundChange & {
  type: "sound";
  /** Resolved only by the local processor, never accepted from editor_edit. */
  voiceId?: string;
  voice?: Asset;
  agent?: string;
};

export function soundSelection(p: Project, change: SoundChange) {
  const { clipIds, denoise, volume } = change;
  if (!Array.isArray(clipIds) || !clipIds.length || !Number.isInteger(denoise) || denoise < 0 || denoise > 100 ||
      (volume !== undefined && (!Number.isFinite(volume) || volume < 0 || volume > 4)))
    throw Error("Choose clips and a denoise percentage from 0 to 100");
  const ids = new Set(clipIds);
  const clips = p.clips.filter(c => ids.has(c.id));
  const source = p.assets.find(a => a.id === clips[0]?.assetId);
  if (!source?.hasAudio || clips.length !== ids.size || clips.some(c => c.assetId !== source.id || c.sourceStream === "picture"))
    throw Error("Choose sound clips from the same recording");
  return { clips, source };
}

export function applySound(p: Project, command: SoundCommand) {
  const { clips } = soundSelection(p, command);
  if (command.voice) p.assets.push(command.voice);
  for (const c of clips) {
    if (command.volume !== undefined) c.volume = command.volume;
    if (command.denoise) {
      if (!command.voiceId) throw Error("Process audio before applying denoise");
      c.denoise = { voiceId: command.voiceId, percent: command.denoise, enabled: true, agent: command.agent };
    } else if (c.denoise) {
      c.denoise = { ...c.denoise, enabled: false, agent: command.agent };
    }
  }
}

/** Expand the blend only for the mixer. Edits, captions and speech analysis keep one source clock. */
export function soundClips(p: Project) {
  if (!p.clips.some(c => c.denoise?.enabled)) return p.clips;
  return p.clips.flatMap(c => {
    if (!c.denoise?.enabled || c.sourceStream === "picture") return [c];
    const { denoise, ...base } = c;
    const wet = denoise.percent / 100;
    return [
      { ...base, volume: c.volume * (1 - wet) },
      { ...base, id: "denoise:" + c.id, assetId: denoise.voiceId, sourceStream: "audio" as const, volume: c.volume * wet },
    ];
  });
}

export const denoisePercent = (c: Clip) => c.denoise?.enabled ? c.denoise.percent : 0;

/** Do not join across silence or overlap. Parallel sources keep distinct editable IDs. */
export function soundParts(p: Project) {
  const assets = new Map(p.assets.map(a => [a.id, a]));
  const tracks = new Map(p.tracks.map(t => [t.id, t]));
  const parts: { start: number; end: number; trackId: string; clipIds: string[]; volume: number; muted: boolean;
    denoise: number; agent?: string; processed?: string }[] = [];
  const lanes = new Map<string, typeof parts[number]>();
  for (const c of [...p.clips].sort((a, b) => a.start - b.start)) {
    const asset = assets.get(c.assetId ?? "");
    if (!asset?.hasAudio || c.sourceStream === "picture") continue;
    const muted = !!(c.muted || tracks.get(c.trackId)?.muted);
    const denoise = denoisePercent(c), agent = c.denoise?.agent, processed = asset.processed?.action;
    const last = lanes.get(c.trackId), end = c.start + c.duration;
    if (last && last.end === c.start && last.volume === c.volume && last.muted === muted &&
        last.denoise === denoise && last.processed === processed) {
      last.end = end;
      last.clipIds.push(c.id);
      if (last.agent !== agent) delete last.agent;
    } else {
      const part = { start: c.start, end, trackId: c.trackId, clipIds: [c.id], volume: c.volume, muted, denoise, agent, processed };
      parts.push(part);
      lanes.set(c.trackId, part);
    }
  }
  return parts;
}
