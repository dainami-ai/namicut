import { timelineWords, type Clip, type Project } from "../../../packages/project-core/index";

/** Display-only rows. Never change clip order, timing, track IDs or mix state. */
export function packTimelineRows<T extends { id: string; start: number; duration: number }>(clips: readonly T[]): T[][] {
  const rows: T[][] = [], ends: number[] = [];
  for (const clip of [...clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id))) {
    let row = ends.findIndex(end => end <= clip.start);
    if (row < 0) { row = rows.length; rows.push([]); }
    rows[row].push(clip);
    ends[row] = clip.start + clip.duration;
  }
  return rows.length ? rows : [[]];
}
export type TimelineWord = ReturnType<typeof timelineWords>[number];
/** Shift-click on the word strip selects every word from the first chosen word to the clicked one, like the
 * highlighted range shows, so one cut removes all of it. `lane` is every word on that lane. */
export function extendWordSelection(lane: readonly TimelineWord[], current: readonly string[], chosen: readonly TimelineWord[]): string[] {
  const picked = [...lane.filter(w => current.includes(w.key)), ...chosen];
  if (!picked.length) return [];
  const start = Math.min(...picked.map(w => w.start)), end = Math.max(...picked.map(w => w.end));
  return [...new Set([...lane.filter(w => w.start >= start && w.end <= end).map(w => w.key), ...chosen.map(w => w.key)])];
}
export function timelineWordIndex(project: Project): Map<string, TimelineWord[]> {
  const index = new Map<string, TimelineWord[]>();
  for (const assetId of new Set(project.transcript.map(w => w.assetId))) {
    for (const word of timelineWords(project, assetId)) {
      const words = index.get(word.clipId) ?? [];
      words.push(word); index.set(word.clipId, words);
    }
  }
  return index;
}
/** At low zoom combine adjacent words, rather than extending labels past their time bounds. */
export function timelineWordBlocks(words: readonly TimelineWord[], zoom: number) {
  const blocks: { words: TimelineWord[]; start: number; end: number; text: string }[] = [];
  for (const word of words) {
    const previous = blocks.at(-1);
    if (previous && (previous.end - previous.start) / 1_000_000 * zoom < previous.text.length * 6 + 14
        && word.start - previous.end < 300_000 && previous.words.length < 8) {
      previous.words.push(word); previous.end = Math.max(previous.end, word.end); previous.text += " " + word.text;
    } else blocks.push({ words: [word], start: word.start, end: word.end, text: word.text });
  }
  return blocks;
}
export function timelineGroupForClip(project: Project, clip: Clip) {
  return project.tracks.find(t => t.id === clip.trackId)?.kind === "audio" ? "audio" : "visual";
}

/** A recording can end a fraction of a video frame after its last picture.
 * Don't draw a minimum-width default layout over that audio padding. */
export function layoutDisplayEnd(project: Project, total: number) {
  const pictures = new Set(project.assets.filter(a => a.kind !== "audio").map(a => a.id));
  const end = project.clips.reduce((last, c) =>
    c.motionId || (c.assetId && c.sourceStream !== "audio" && pictures.has(c.assetId))
      ? Math.max(last, c.start + c.duration) : last, 0);
  return end > 0 && total - end < Math.round(1e6 / project.canvas.fps) ? end : total;
}

/** Pair synchronous, linked audio and picture for display. Stored media and edit identities stay independent. */
export function recordingAudio(project: Project) {
  const groups = new Map<string, Clip[]>();
  for (const c of project.clips) {
    if (!c.linkId) continue;
    const group = groups.get(c.linkId) ?? [];
    group.push(c);
    groups.set(c.linkId, group);
  }
  const byPicture = new Map<string, Clip>(), owner = new Map<string, string>(), folded = new Set<string>();
  for (const clips of groups.values()) {
    const screen = clips.find(c => c.trackId === "video");
    const camera = clips.find(c => c.trackId === "camera");
    for (const id of ["microphone", "system-audio"]) {
      const audio = clips.find(c => c.trackId === id);
      const picture = id === "microphone" ? camera ?? screen : screen ?? camera;
      if (!audio || !picture || !audio.assetId) continue;
      owner.set(audio.id, picture.id);
      if (byPicture.has(picture.id)) continue;
      if (!audio.instanceId || audio.instanceId !== picture.instanceId || (audio.speed ?? 1) !== (picture.speed ?? 1)) continue;
      if (audio.start >= picture.start + picture.duration || picture.start >= audio.start + audio.duration) continue;
      if (project.assets.some(a => a.id === picture.assetId && a.hasAudio && picture.sourceStream !== "picture")) continue;
      byPicture.set(picture.id, audio);
      folded.add(audio.id);
    }
    // A replacement voice has its own instance. Only an explicit link can attach it.
    const imported = clips.filter(c => c.trackId === "audio");
    if (imported.length !== 1) continue;
    const voice = imported[0];
    if (!project.assets.some(a => a.id === voice.assetId && a.kind === "audio" && a.hasAudio)) continue;
    const picture = screen ?? camera;
    if (!picture || byPicture.has(picture.id) || clips.filter(c => c.trackId === picture.trackId).length !== 1) continue;
    if (voice.start !== picture.start || (voice.speed ?? 1) !== (picture.speed ?? 1)) continue;
    // Ignore sub-frame encoder padding only for display. Longer tails need their own editable lane.
    if (voice.duration - picture.duration >= Math.round(1e6 / project.canvas.fps)) continue;
    if (picture.sourceStream !== "picture" && project.assets.some(a => a.id === picture.assetId && a.hasAudio)) continue;
    owner.set(voice.id, picture.id);
    byPicture.set(picture.id, voice);
    folded.add(voice.id);
  }
  return { byPicture, owner, folded };
}
