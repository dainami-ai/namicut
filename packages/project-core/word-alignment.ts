import { repairWordTimings, subtractQuiet, type SpeechAnalysis } from "./speech";
export type AlignedWord = { timingUncertain?:boolean; text: string; start: number; end: number; parts?: { text: string; start: number; end: number }[] };
const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Whisper's full JSON keeps token offsets in the compacted VAD audio, while
 * segment offsets are restored to source time. Rebase token deltas per segment. */
export function parseWhisperWords(json: { transcription?: any[] }): AlignedWord[] {
  return (json.transcription || []).filter(s => s.text?.trim() && !/^\s*\[.*\]\s*$/.test(s.text))
    .flatMap(s => {
      const start = Math.round(s.offsets.from * 1000), end = Math.round(s.offsets.to * 1000);
      if (end <= start) return [];
      const tokens = (s.tokens || []).filter((t: any) => t.text?.trim() && !/^\s*\[.*\]\s*$/.test(t.text));
      const base = tokens[0]?.offsets?.from;
      const parts = tokens.filter((t: any) => t.offsets && t.offsets.to > t.offsets.from).map((t: any) => ({
        text: t.text.trim(), start: start + Math.round((t.offsets.from - base) * 1000),
        end: Math.min(end, start + Math.round((t.offsets.to - base) * 1000)),
      })).filter((t: AlignedWord) => t.end > t.start);
      return [{ text: s.text.trim(), start, end, parts }];
    });
}

/** Align a fresh acoustic pass to existing corrected wording/IDs. Never spread
 * words evenly across a phrase or invent a duration for an unmatched word. */
export function alignExistingWords<T extends { text: string; start: number; end: number }>(
  original: T[], recognized: AlignedWord[], analysis: SpeechAnalysis,
): (T & { timingUncertain?: boolean })[] {
  const originalPairs = new Set(original.slice(0, -1).map((w, i) => normalized(w.text) + " " + normalized(original[i + 1].text)));
  const fresh = recognized.flatMap(w => {
    const match = w.text.toLowerCase().match(/^(we|you|they)'re[,!.?]?$/);
    if (match && originalPairs.has(match[1] + " are") && w.parts?.length === 2)
      return [{ ...w.parts[0], text: match[1] }, { ...w.parts[1], text: "are" }];
    return [w];
  });
  const n = original.length, m = fresh.length;
  if (n * m > 4_000_000) {
    // Only partition on a unique five-word match near the middle. If none
    // exists, preserve the corrected text and timing for manual review.
    const anchors = (rows: { text:string }[]) => {
      const map = new Map<string,number>();
      for (let i=2; i<rows.length-2; i++) {
        const key = rows.slice(i-2,i+3).map(w=>normalized(w.text)).join(" ");
        map.set(key, map.has(key) ? -1 : i);
      }
      return map;
    };
    const a = anchors(original), b = anchors(fresh);
    let split = 0, at = 0;
    for (const [key,i] of a) {
      const j = b.get(key) ?? -1;
      if (i > n/5 && i < n*0.8 && j>0 && Math.abs(i-n/2)<Math.abs(split-n/2)) {
        split = i; at = j;
      }
    }
    if (!split) return original.map(w=>({...w,timingUncertain:true}));
    return [...alignExistingWords(original.slice(0,split),fresh.slice(0,at),analysis),
      ...alignExistingWords(original.slice(split),fresh.slice(at),analysis)];
  }
  const direction = new Uint8Array((n + 1) * (m + 1));
  let prev = new Float64Array(m + 1), curr = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    curr[0] = i;
    for (let j = 1; j <= m; j++) {
      const match = prev[j - 1] + (normalized(original[i - 1].text) === normalized(fresh[j - 1].text) ? 0 : 1.25);
      const remove = prev[j] + 1, insert = curr[j - 1] + 1;
      const at = i * (m + 1) + j;
      if (match <= remove && match <= insert) { curr[j] = match; direction[at] = 1; }
      else if (remove <= insert) { curr[j] = remove; direction[at] = 2; }
      else { curr[j] = insert; direction[at] = 3; }
    }
    [prev, curr] = [curr, prev];
  }
  const matches = new Map<number, number>();
  for (let i = n, j = m; i > 0 || j > 0;) {
    const d = i && j ? direction[i * (m + 1) + j] : i ? 2 : 3;
    if (d === 1) { matches.set(--i, --j); }
    else if (d === 2) i--; else j--;
  }
  return original.map((w, i) => {
    const match = matches.get(i);
    if (match === undefined) return { ...w, timingUncertain: true };
    const aligned = fresh[match];
    const [repaired] = repairWordTimings([{ ...w, start: aligned.start, end: aligned.end }], analysis);
    const adjacentMatch = [i-1,i+1].some(j=>{
      const other=matches.get(j);
      return original[j]&&other!==undefined&&normalized(original[j].text)===normalized(fresh[other].text);
    });
    return { ...repaired, timingUncertain: !!aligned.timingUncertain || subtractQuiet(repaired,analysis.quiet).length!==1
      ||(normalized(w.text)!==normalized(aligned.text)&&!adjacentMatch) };
  });
}

/** Whisper sometimes pads adjacent segments by up to 100 ms. Keep the next
 * observed onset, trimming only the previous tail. Flag ambiguous collisions. */
export function speechWords(words: AlignedWord[], analysis: SpeechAnalysis) {
  const result: (AlignedWord & { timingUncertain:boolean })[] = [];
  for (const w of repairWordTimings(words, analysis)) {
    let start = Math.max(0,w.start);
    const end = Math.min(w.end,analysis.duration);
    if (!(end > start)) continue;
    const prev = result.at(-1);
    let uncertain = subtractQuiet({start,end},analysis.quiet).length !== 1;
    if (prev && prev.end > start) {
      if (prev.end - start > 100000 || start <= prev.start) {
        prev.timingUncertain = true;
        uncertain = true;
      }
      if (start > prev.start) prev.end = start;
      // Identical onsets with a measured earlier end are common in padded
      // segments. Keep both words for review, using only observed boundaries.
      else if (start === prev.start && prev.end < end && prev.end - start <= 100000) start = prev.end;
    }
    result.push({ ...w, start, end, timingUncertain:uncertain });
  }
  return result;
}
