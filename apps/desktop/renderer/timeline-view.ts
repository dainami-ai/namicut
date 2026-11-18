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
