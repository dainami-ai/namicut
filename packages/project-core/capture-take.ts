import type { DemoInfo } from "./browser-demo";
/** How one native capture becomes a take: file roles, a shared clock and sync offsets. */
export type CaptureRole = "screen" | "camera" | "microphone" | "systemAudio";
export type TakeCapture = {
  /** All start offsets are on the native host clock, relative to the moment recording started. */
  clock: "host" | "browser";
  browser?: DemoInfo;
  fps?: number;
  sources: { assetId: string; role: CaptureRole; startOffset: number }[];
  /** cursor.json (v2) relative to the project directory. */
  /** `lost`: the cursor recorder failed during the take; nothing is drawn after its last sample. */
  cursor?: { path: string; version: 2; baked: boolean; lost?: boolean };
};

const ROLES: Record<string, CaptureRole> = {
  "screen.mov": "screen",
  "camera.mov": "camera",
  "microphone.m4a": "microphone",
  "system-audio.m4a": "systemAudio",
};
const ORDER: CaptureRole[] = ["screen", "camera", "microphone", "systemAudio"];
export const captureRole = (name: string): CaptureRole | undefined => ROLES[name];

type HelperFile = {
  name: string;
  frames?: number;
  offset?: number;
  startOffset?: number;
  audioRate?: number;
  audioSamples?: number;
};

/**
 * Turn the helper's file list into import options. The helper lists files in
 * hash order, so the screen is put first explicitly. Each source's clip offset
 * comes from its start offset on the shared clock (earliest source = 0).
 */
export function captureImport(files: HelperFile[], fps?: unknown) {
  const rank = (f: HelperFile) => {
    const role = captureRole(f.name);
    return role ? ORDER.indexOf(role) : ORDER.length;
  };
  const recorded = files.filter((f) => f && typeof f.name === "string" && (f.frames ?? 0) > 0).sort((a, b) => rank(a) - rank(b));
  const start = (f: HelperFile) => {
    const v = Number.isSafeInteger(f.startOffset) ? f.startOffset! : Number.isSafeInteger(f.offset) ? f.offset! : 0;
    return Math.max(0, v);
  };
  const earliest = recorded.length ? Math.min(...recorded.map(start)) : 0;
  const names = recorded.map((f) => f.name);
  const roles: Record<string, CaptureRole> = {};
  const startOffsets: Record<string, number> = {};
  const offsets: Record<string, number> = {};
  const durations: Record<string, number> = {};
  for (const f of recorded) {
    const role = captureRole(f.name);
    if (role) roles[f.name] = role;
    startOffsets[f.name] = start(f);
    offsets[f.name] = start(f) - earliest;
    if ((f.audioRate ?? 0) > 0 && (f.audioSamples ?? 0) > 0)
      durations[f.name] = Math.round((f.audioSamples! / f.audioRate!) * 1_000_000);
  }
  const rate = typeof fps === "number" && Number.isInteger(fps) && fps >= 1 && fps <= 60 ? fps : undefined;
  return { names, roles, startOffsets, offsets, durations, fps: rate };
}

/** Sources of one take stop a few milliseconds apart. Sound past the last picture would add an empty frame. */
const END_SLACK = 100_000;
/** End every recorded source with the picture that ends first. Bigger differences are real and stay. Files are not touched. */
export function alignTakeEnds<T extends { kind: string; offset?: number; duration: number }>(assets: T[]): T[] {
  const end = (a: T) => (a.offset ?? 0) + a.duration;
  const last = Math.max(...assets.map(end));
  const pictures = assets.filter((a) => a.kind === "video").map(end).filter((t) => last - t <= END_SLACK);
  if (!pictures.length) return assets;
  const stop = Math.min(...pictures);
  return assets.map((a) => (end(a) > stop && stop > (a.offset ?? 0) ? { ...a, duration: stop - (a.offset ?? 0) } : a));
}

export function validateTakeCapture(c: unknown, assetIds: string[]) {
  const v = c as TakeCapture;
  const ok =
    !!v && typeof v === "object" && ((v.clock === "host" && v.browser === undefined) ||
      (v.clock === "browser" && !!v.browser && v.sources?.length === 1 && v.sources[0]?.role === "screen" && v.sources[0].startOffset === 0)) &&
    (v.fps === undefined || (Number.isInteger(v.fps) && v.fps >= 1 && v.fps <= 60)) &&
    Array.isArray(v.sources) && v.sources.length <= 8 &&
    v.sources.every((s) => s && assetIds.includes(s.assetId) && ORDER.includes(s.role) &&
      Number.isSafeInteger(s.startOffset) && s.startOffset >= 0) &&
    (v.cursor === undefined || (typeof v.cursor.path === "string" && v.cursor.path.length <= 1024 &&
      !v.cursor.path.startsWith("/") && !v.cursor.path.split(/[\\/]/).includes("..") &&
      v.cursor.version === 2 && typeof v.cursor.baked === "boolean" && (v.cursor.lost === undefined || typeof v.cursor.lost === "boolean")));
  if (!ok) throw new Error("Invalid take capture details");
}
