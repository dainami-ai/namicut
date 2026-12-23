import { Caption, Project } from "./index";
import { clipQuiet, merged, subtractQuiet, transcriptPlayback } from "./speech";
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[c]!,
  );
function captionLayout(text: string, width: number, height: number) {
  const size = Math.round(Math.min(width * 0.055, height * 0.065));
  const max = Math.max(12, Math.floor((width * 0.82) / (size * 0.62)));
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let first = true;
    for (const word of paragraph.split(/\s+/)) {
      if (
        first ||
        !lines.length ||
        lines.at(-1)!.length + word.length + 1 > max
      )
        lines.push(word);
      else lines[lines.length - 1] += " " + word;
      first = false;
    }
  }
  const y = height * 0.86 - (lines.length - 1) * size * 1.25;
  return { lines, size, y };
}

/** Leave two ems for ascenders, accents and stroke. Keep the chroma grid aligned. */
export function captionTop(text: string, width: number, height: number) {
  const { size, y } = captionLayout(text, width, height);
  return Math.max(0, 2 * Math.floor((y - 2 * size - 2) / 2));
}

export function captionSVG(text: string, width: number, height: number, top = 0) {
  const { lines, size, y } = captionLayout(text, width, height);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height - top}" viewBox="0 ${top} ${width} ${height - top}"><g font-family="Arial, sans-serif" font-size="${size}" font-weight="700" text-anchor="middle" fill="white" stroke="#121212" stroke-width="${Math.max(2, size * 0.08)}" paint-order="stroke" stroke-linejoin="round">${lines.map((line, i) => `<text x="${width / 2}" y="${y + i * size * 1.25}">${escape(line)}</text>`).join("")}</g></svg>`;
}
/** Preview and export consume exactly the same resolved intervals. */
export function captionSegments(p: Project): Caption[] {
  const words = transcriptPlayback(p);
  const byWord = new Map(words.map(w => [`${w.clipId}\0${w.id}`, w]));
  const clips = new Map(p.clips.map(c => [c.id, c]));
  return (p.captions || []).flatMap(c => {
    const clip = c.clipId ? clips.get(c.clipId) : undefined;
    if (clip && (clip.muted || clip.volume === 0 || p.tracks.find(t => t.id === clip.trackId)?.muted)) return [];
    const range = {
      start: Math.max(c.start, clip?.start ?? c.start),
      end: Math.min(c.start + c.duration, clip ? clip.start + clip.duration : Infinity),
    };
    const pieces = subtractQuiet(range, clip ? clipQuiet(p, clip) : []);
    if (!c.wordIds) {
      // Older and edited source captions retain their wording, but follow the
      // same spoken intervals as their source transcript, including blank gaps.
      const sourceWords = words.filter(w => w.clipId === c.clipId);
      if (!sourceWords.length) return pieces.map(r => ({ ...c, start: r.start, duration: r.end - r.start }));
      return pieces.flatMap(piece => merged(sourceWords.flatMap(w => w.intervals.map(r => ({
        start: Math.max(piece.start, r.start), end: Math.min(piece.end, r.end),
      })).filter(r => r.end > r.start)))
        .map(r => ({ ...c, start: r.start, duration: r.end - r.start })));
    }
    const linked = c.wordIds.flatMap(id => {
      const word = byWord.get(`${c.clipId}\0${id}`);
      return word ? [word] : [];
    }).sort((a, b) => a.start - b.start);
    return pieces.flatMap(piece => {
      const present = linked.filter(w => w.intervals.some(r => r.start < piece.end && r.end > piece.start));
      // Resolve wording on each side of quiet separately, including repaired old groups.
      const text = present.map(w => w.text).join(" ");
      return merged(present.flatMap(w => w.intervals.map(r => ({
        start: Math.max(piece.start, r.start), end: Math.min(piece.end, r.end),
      })).filter(r => r.end > r.start)))
        .map(r => ({ ...c, text, start: r.start, duration: r.end - r.start }));
    });
  });
}
export function activeCaption(p: Project, time: number, segments = captionSegments(p)): Caption | undefined {
  if (p.captionsEnabled === false) return undefined;
  const active = segments.filter(
    (c) => time >= c.start && time < c.start + c.duration,
  );
  if (!active.length) return undefined;
  return { ...active[0], text: active.map((c) => c.text).join("\n") };
}
