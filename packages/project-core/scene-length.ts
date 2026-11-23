import { motionSourceKey, type Project } from "./index";

/** Frames past the baked length hold still; under a millisecond is rounding, not a freeze. */
const TOLERANCE = 1_000;
const seconds = (us: number) => `${+(us / 1e6).toFixed(2)}s`;

/** Length baked into a compiled scene: the wrapper root, else the outermost composition. */
export function bakedDuration(source: string): number | undefined {
  const tag = /<[^>]*\bdata-composition-id="namicut-root"[^>]*>/.exec(source)?.[0]
    || /<[^>]*\bdata-composition-id="[^"]*"[^>]*>/.exec(source)?.[0];
  const value = tag && /\bdata-duration="([\d.]+)"/.exec(tag)?.[1];
  return value ? Math.round(Number(value) * 1e6) : undefined;
}

/** Warning for a clip that plays past what its file-backed scene has baked. */
export function sceneLengthIssue(p: Project, clipId: string): string | undefined {
  const clip = p.clips.find(c => c.id === clipId);
  const motion = p.motions.find(m => m.id === clip?.motionId);
  if (!clip || !motion?.package) return;
  const baked = bakedDuration(motion.source), used = clip.in + Math.round(clip.duration * (clip.speed ?? 1));
  if (baked === undefined || used <= baked + TOLERANCE) return;
  return `Only ${seconds(baked)} of this scene is baked, but this clip plays ${seconds(used)} of it. It holds still after ${seconds(baked)}. Update source to fix it.`;
}

export type SceneLength = "file" | "clip";
export type SceneLengthPlan = {
  /** Length the source file declares. */
  file: number;
  /** Longest current length among scenes sharing this source. */
  current: number;
  /** Shortest current length among scenes sharing this source. */
  shortest: number;
  changed: boolean;
  choices: SceneLength[];
  /** Length to bake for each choice. */
  bake: Record<SceneLength, number>;
  /** Clip lengths after choosing "file"; only clips that change are listed. */
  clips: { id: string; name: string; from: number; to: number; note?: string }[];
  /** Why "file" cannot be used. */
  blocked?: string;
};

/** What Update source would do. "file" adopts the file's length; "clip" keeps every clip and bakes long enough for all of them. */
export function sceneLengthPlan(p: Project, motionId: string, file: { duration: number; adjustable: boolean }): SceneLengthPlan {
  const motion = p.motions.find(m => m.id === motionId);
  if (!motion?.package) throw new Error("File-backed composition not found");
  const shared = p.motions.filter(m => motionSourceKey(m.package) === motionSourceKey(motion.package));
  const current = Math.max(...shared.map(m => m.duration)), shortest = Math.min(...shared.map(m => m.duration));
  const changed = shared.some(m => m.duration !== file.duration);
  const clips: SceneLengthPlan["clips"] = [];
  let blocked: string | undefined;
  for (const c of p.clips.filter(c => shared.some(m => m.id === c.motionId))) {
    const rate = c.speed ?? 1, used = c.in + Math.round(c.duration * rate);
    const own = shared.find(m => m.id === c.motionId)!.duration;
    let to = c.duration, note: string | undefined;
    if (c.in === 0 && Math.abs(used - own) <= 1) {
      to = Math.max(1, Math.round(file.duration / rate));
      if (to > c.duration) {
        const next = Math.min(...p.clips.filter(o => o.id !== c.id && o.trackId === c.trackId && o.start >= c.start + c.duration).map(o => o.start));
        if (c.start + to > next) { to = next - c.start; note = "stops at the next clip on its track"; }
      }
    } else if (c.in >= file.duration) {
      blocked = `"${c.name}" starts ${seconds(c.in)} into the scene, after the new ${seconds(file.duration)} end`;
    } else if (used > file.duration) {
      to = Math.floor((file.duration - c.in) / rate); note = "shortened to fit";
    }
    if (to !== c.duration) clips.push({ id: c.id, name: c.name, from: c.duration, to, note });
  }
  const choices: SceneLength[] = !changed ? ["file"] : [...(blocked ? [] : ["file" as const]), ...(file.adjustable ? ["clip" as const] : [])];
  return { file: file.duration, current, shortest, changed, choices, bake: { file: file.duration, clip: current }, clips, blocked };
}
