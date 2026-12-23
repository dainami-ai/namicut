import { timelineTranscript, type Project, type Clip } from "./index";

const SECOND = 1_000_000;
export type SpeechRange = { start: number; end: number };
/** Energy boundaries are deliberately conservative, not word-level forced alignment. */
export type SpeechAnalysis = {
  version: 1;
  method: "conservative-energy" | "silero-vad";
  duration: number;
  quiet: SpeechRange[];
  activity: SpeechRange[];
};
export type EnergyFrame = { rms: number; peak: number; samples: number };
/** Streaming 16 kHz mono PCM accumulator: retains only 20 ms energy bins. */
export class SpeechEnergy {
  private sum = 0;
  private peak = 0;
  private count = 0;
  private frames: EnergyFrame[] = [];
  push(sample: number) {
    this.sum += sample * sample;
    this.peak = Math.max(this.peak, Math.abs(sample));
    if (++this.count === 320) this.flush();
  }
  private flush() {
    if (!this.count) return;
    this.frames.push({ rms: Math.sqrt(this.sum / this.count), peak: this.peak, samples: this.count });
    this.sum = this.peak = this.count = 0;
  }
  finish(): SpeechAnalysis {
    this.flush();
    return analyzeEnergy(this.frames);
  }
}
export function analyzeEnergy(frames: EnergyFrame[]): SpeechAnalysis {
  const db = (v: number) => 20 * Math.log10(Math.max(1e-6, v));
  const levels = frames.map(f => db(f.rms)).sort((a,b) => a-b);
  const percentile = (q: number) => levels[Math.floor((levels.length - 1) * q)] ?? -120;
  // A noisy or consistently quiet recording should produce fewer cuts, not lose speech.
  const threshold = Math.max(-80, Math.min(-42, percentile(.15) + 8, percentile(.85) - 18));
  const duration = Math.round(frames.reduce((n,f) => n + f.samples, 0) / 16000 * SECOND);
  const quiet: SpeechRange[] = [];
  let cursor = 0, run: number | null = null;
  const close = (end: number) => {
    if (run !== null && end - run >= 450000) {
      const start = run === 0 ? 0 : run + 80000;
      const paddedEnd = end === duration ? end : end - 80000;
      if (paddedEnd > start) quiet.push({start, end: paddedEnd});
    }
    run = null;
  };
  for (const f of frames) {
    const low = db(f.rms) < threshold && db(f.peak) < threshold + 8;
    if (low && run === null) run = cursor;
    if (!low) close(cursor);
    cursor += Math.round(f.samples / 16000 * SECOND);
  }
  close(duration);
  return {version: 1, method: "conservative-energy", duration, quiet, activity: subtractQuiet({start:0,end:duration}, quiet)};
}
export function subtractQuiet(range: SpeechRange, quiet: SpeechRange[]): SpeechRange[] {
  let start = range.start;
  const result: SpeechRange[] = [];
  for (const gap of quiet) {
    if (gap.end <= start || gap.start >= range.end) continue;
    if (gap.start > start) result.push({start, end: Math.min(gap.start,range.end)});
    start = Math.max(start, gap.end);
    if (start >= range.end) break;
  }
  if (start < range.end) result.push({start,end:range.end});
  return result;
}
/** Trim only measured quiet edges. Preserve text and interior activity of long words. */
export function repairWordTimings<T extends SpeechRange>(words: T[], analysis: SpeechAnalysis): T[] {
  return words.map(word => {
    const pieces = subtractQuiet(word, analysis.quiet);
    // A token entirely in silence is uncertain: do not invent a new spoken location.
    if (!pieces.length) return {...word};
    return {...word, start: pieces[0].start, end: pieces.at(-1)!.end};
  });
}
/** Caption callers can keep text/identity metadata while omitting measured quiet spans. */
export function splitCaptionAtQuiet<T extends {start:number;duration:number}>(cue:T, quiet:SpeechRange[]):T[] {
  return subtractQuiet({start:cue.start,end:cue.start+cue.duration},quiet)
    .filter(r => r.end-r.start >= 20000)
    .map(r => ({...cue,start:r.start,duration:r.end-r.start}));
}
export function merged(ranges:SpeechRange[]) {
  const result:SpeechRange[]=[];
  for(const range of [...ranges].sort((a,b)=>a.start-b.start)) {
    const last=result.at(-1);
    if(last && range.start<=last.end) last.end=Math.max(last.end,range.end);
    else result.push({...range});
  }
  return result;
}
/** Cleanup preserves the source clock. Music stems have their own speech clock,
 * but still inherit exclusions. Stop at missing parents in older projects. */
export function audioLineage(project: Project, id: string, includeMusic = false) {
  const ids = [id];
  let asset = project.assets.find(a => a.id === id);
  while (asset?.processed && (includeMusic || asset.processed.stem === "voice")) {
    const parent = asset.processed.sourceId;
    if (ids.includes(parent)) throw Error("Invalid processed audio chain");
    ids.push(parent);
    asset = project.assets.find(a => a.id === parent);
  }
  return ids;
}

export function speechOrigin(project: Project, id: string) {
  const ids = audioLineage(project, id);
  const root = ids.at(-1)!;
  return ids.length > 1 && !project.assets.some(a => a.id === root) ? ids.at(-2)! : root;
}

/** All voice passes share one clock. Prefer the original words, then words
 * on the requested branch. A sole legacy transcript can also serve the
 * original or a sibling. Never pick between competing copies by asset order. */
export function transcriptBindings(project: Project, ambiguous?: Set<string>) {
  const spoken = new Set(project.transcript.map(w => w.assetId));
  const owners = new Map<string, string | null>();
  const bindings = new Map<string,string>();
  const voices = project.assets.filter(a => a.processed?.stem === "voice");
  for (const {id} of voices) {
    if (!spoken.has(id)) continue;
    const root = speechOrigin(project,id);
    if (id === root || spoken.has(root)) continue;
    owners.set(root, owners.has(root) ? null : id);
  }
  for (const [root, owner] of owners) {
    if (owner) bindings.set(root, owner);
    else ambiguous?.add(root);
  }
  for (const a of voices) {
    const root = speechOrigin(project,a.id);
    const ancestor = audioLineage(project,a.id).reverse().find(id => spoken.has(id));
    if (!ancestor && owners.get(root) === null) ambiguous?.add(a.id);
    bindings.set(a.id, ancestor ?? owners.get(root) ?? root);
  }
  return bindings;
}

export function speechSource(project: Project, clip: Clip) {
  return clip.assetId && speechOrigin(project, clip.assetId);
}

/** Quiet belongs to an occurrence, not every simultaneous copy of its asset. */
export function clipQuiet(project: Project, clip: Clip): SpeechRange[] {
  const rate = clip.speed ?? 1;
  const source = speechSource(project, clip);
  return (project.assets.find(a => a.id === source)?.speech?.quiet ?? [])
    .map(r => ({
      start: Math.max(clip.start, clip.start + Math.round((r.start - clip.in) / rate)),
      end: Math.min(clip.start + clip.duration, clip.start + Math.round((r.end - clip.in) / rate)),
    })).filter(r => r.end > r.start);
}

/** Shared playback intervals; original recognizer text and timestamps remain editable. */
export function transcriptPlayback(project: Project, assetIds?: string[]) {
  const quiet = new Map(project.clips.map(c => [c.id, clipQuiet(project, c)]));
  return timelineTranscript(project, assetIds).map(w => {
    const intervals = w.timingUncertain ? [] : subtractQuiet(w, quiet.get(w.clipId) ?? []);
    return { ...w, intervals, uncertain: intervals.length !== 1 || w.timingUncertain === true };
  });
}

/** Group only contiguous pieces of the same source word in the same placement. */
export function wordPieces<T extends ReturnType<typeof timelineTranscript>[number]>(
  clips: Map<string, Clip>, parts: T[], byClip = false,
) {
  const groups: T[][] = [];
  const previous = new Map<string, T[]>();
  for (const part of parts) {
    const id = JSON.stringify([part.instanceId || part.clipId, part.assetId, part.id]);
    const group = previous.get(id);
    const last = group?.at(-1);
    const left = last && clips.get(last.clipId), right = clips.get(part.clipId);
    if (!byClip && group && last && left && right && last.end === part.start &&
        left.start + left.duration === right.start &&
        left.in + Math.round(left.duration * (left.speed ?? 1)) === right.in) {
      group.push(part);
    } else {
      const next = [part];
      groups.push(next);
      previous.set(id, next);
    }
  }
  return groups;
}

/** Keep one reading-panel word when a linked edit bisects it, with both cut targets. */
export function readingTranscript(project: Project, assetIds?: string[], byClip = false) {
  const clips = new Map(project.clips.map(c => [c.id, c]));
  const words = wordPieces(clips, transcriptPlayback(project, assetIds), byClip).map(parts => ({
    ...parts[0], end: parts.at(-1)!.end, intervals: parts.flatMap(w => w.intervals),
    uncertain: parts.some(w => w.uncertain), pieceKeys: parts.map(w => w.key),
  }));
  // Sort by passage onset. Interleaving simultaneous speakers word by word
  // makes both sentences unreadable. Keep each occurrence's own seek times.
  type Passage = { start:number; end:number; index:number };
  const passages = new Map<string,Passage>();
  let index = 0;
  return words.map(word=>{
    const key = byClip ? word.clipId : JSON.stringify([word.assetId,word.instanceId || word.clipId]);
    let group = passages.get(key);
    if (!group || (!byClip && word.start-group.end >= 1_500_000)) {
      group = {start:byClip ? clips.get(word.clipId)!.start : word.start,end:word.end,index:index++};
      passages.set(key,group);
    }
    group.end = Math.max(group.end,word.end);
    return {...word,groupStart:group.start,group:group.index};
  }).sort((a,b)=>a.groupStart-b.groupStart || a.group-b.group || a.start-b.start);
}

export type TranscriptGap = SpeechRange & { kind: "quiet" | "untranscribed" };
export function transcriptGaps(project: Project, assetIds?: string[]): TranscriptGap[] {
  const words = transcriptPlayback(project, assetIds);
  // A silent source alone has no transcript to punctuate with pause markers.
  if (!words.length) return [];
  const transcribed = new Set(words.map(w => w.clipId));
  const clips = project.clips.filter(c =>
    c.sourceStream !== "picture" && (!assetIds || (c.assetId && assetIds.includes(c.assetId))) &&
    project.assets.some(a => a.id === c.assetId && a.hasAudio) &&
    !c.muted && c.volume !== 0 && !project.tracks.find(t => t.id === c.trackId)?.muted);
  const occupied = merged([
    ...words.flatMap(w => w.intervals),
    // Untranscribed audio is unknown, not evidence of silence.
    ...clips.filter(c => !transcribed.has(c.id)).flatMap(c =>
      subtractQuiet({ start: c.start, end: c.start + c.duration }, clipQuiet(project, c))),
  ]);
  const quiet = timelineQuiet(project, assetIds);
  const uncovered = merged(clips.filter(c => transcribed.has(c.id))
    .map(c => ({ start: c.start, end: c.start + c.duration })))
    .flatMap(r => subtractQuiet(r, occupied));
  return [
    ...quiet.filter(r=>r.end-r.start>=450000).map(r => ({ ...r, kind: "quiet" as const })),
    ...uncovered.flatMap(r => subtractQuiet(r, quiet))
      .filter(r => r.end - r.start >= 450000)
      .map(r => ({ ...r, kind: "untranscribed" as const })),
  ].sort((a, b) => a.start - b.start);
}
/** Map source quiet intervals through trims, repeats, speed and audible overlapping sources. */
export function timelineQuiet(project:Project, assetIds?:string[]):SpeechRange[] {
  const quiet:SpeechRange[]=[], activity:SpeechRange[]=[];
  for(const clip of project.clips) {
    if(clip.sourceStream === "picture" || !clip.assetId || (assetIds && !assetIds.includes(clip.assetId)) || clip.muted || clip.volume===0 || project.tracks.find(t=>t.id===clip.trackId)?.muted) continue;
    const asset=project.assets.find(a=>a.id===clip.assetId);
    if(!asset?.hasAudio) continue;
    const analysis=(asset as typeof asset & {speech?:SpeechAnalysis}).speech;
    const rate=clip.speed??1;
    const source={start:clip.in,end:clip.in+clip.duration*rate};
    const map=(r:SpeechRange)=>({start:clip.start+Math.round((Math.max(source.start,r.start)-clip.in)/rate),end:clip.start+Math.round((Math.min(source.end,r.end)-clip.in)/rate)});
    const gaps=(analysis?.quiet??[]).filter(r=>r.end>source.start&&r.start<source.end);
    quiet.push(...gaps.map(map));
    activity.push(...subtractQuiet(source,gaps).map(map));
  }
  const busy=merged(activity);
  return merged(quiet).flatMap(r=>subtractQuiet(r,busy)).filter(r=>r.end-r.start>=20000);
}
