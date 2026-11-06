export const SECOND = 1_000_000;
export type Rect = { x: number; y: number; width: number; height: number };
export type Asset = {
  id: string;
  name: string;
  path: string;
  kind: "video" | "audio" | "image";
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  takeId?: string;
  offset?: number;
};
export type Motion = {
  id: string;
  name: string;
  engine: "hyperframes/1";
  revision: number;
  source: string;
  templateId?: string;
  templateVersion?: string;
  parameters: Record<string, string | number>;
  duration: number;
};
export type Clip = {
  id: string;
  trackId: string;
  name: string;
  start: number;
  in: number;
  duration: number;
  assetId?: string;
  motionId?: string;
  rect: Rect;
  fit: "contain" | "cover";
  speed?: number;
  crop?: Rect;
  volume: number;
  muted: boolean;
};
export type Word = {
  id: string;
  assetId: string;
  text: string;
  start: number;
  end: number;
};
export type Comment = {
  id: string;
  text: string;
  time: number;
  itemId?: string;
  sourceTime?: number;
  point?: { x: number; y: number };
  revision: number;
  resolved: boolean;
};
export type Project = {
  schemaVersion: 1;
  id: string;
  name: string;
  revision: number;
  canvas: { width: number; height: number; fps: number; background: string };
  tracks: { id: string; name: string; kind: "video" | "audio" | "motion" }[];
  assets: Asset[];
  takes: { id: string; name: string; assetIds: string[] }[];
  clips: Clip[];
  motions: Motion[];
  transcript: Word[];
  comments: Comment[];
  createdAt: string;
  updatedAt: string;
};
export type Command =
  | { type: "canvas"; value: Partial<Project["canvas"]> }
  | { type: "layout"; screen: Rect; camera: Rect; background?: string }
  | { type: "speed"; id: string; speed: number; wholeTake?: boolean }
  | { type: "duplicate"; id: string }
  | { type: "rename"; name: string }
  | { type: "import"; assets: Asset[]; takeId?: string; takeName?: string }
  | { type: "insert"; assetId: string; start?: number }
  | { type: "split"; id: string; at: number }
  | {
      type: "patch";
      id: string;
      value: Partial<
        Pick<
          Clip,
          | "start"
          | "in"
          | "duration"
          | "rect"
          | "fit"
          | "crop"
          | "volume"
          | "muted"
          | "name"
        >
      >;
    }
  | { type: "remove"; id: string }
  | { type: "cutRange"; start: number; end: number; ripple: boolean }
  | { type: "cutWords"; ids: string[] }
  | { type: "transcript"; words: Word[]; assetId: string }
  | { type: "motion"; motion: Motion; start: number }
  | {
      type: "motionUpdate";
      id: string;
      source?: string;
      parameters?: Motion["parameters"];
      duration?: number;
    }
  | { type: "comment"; comment: Omit<Comment, "id" | "revision" | "resolved"> }
  | { type: "resolve"; id: string };
export const uid = () => globalThis.crypto.randomUUID();
const copy = <T>(v: T): T => structuredClone(v);
export const duration = (p: Project) =>
  p.clips.reduce((n, c) => Math.max(n, c.start + c.duration), 0);
export const seconds = (t: number) => t / SECOND;
export const ticks = (s: number) => Math.round(s * SECOND);
export const fullRect = (): Rect => ({ x: 0, y: 0, width: 1, height: 1 });
export function createProject(name = "Untitled video"): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: uid(),
    name,
    revision: 0,
    canvas: { width: 1920, height: 1080, fps: 30, background: "#15181d" },
    tracks: [
      { id: "video", name: "Screen / video", kind: "video" },
      { id: "camera", name: "Camera", kind: "video" },
      { id: "motion", name: "Motion", kind: "motion" },
      { id: "audio", name: "Audio", kind: "audio" },
    ],
    assets: [],
    takes: [],
    clips: [],
    motions: [],
    transcript: [],
    comments: [],
    createdAt: now,
    updatedAt: now,
  };
}
function assert(v: unknown, message: string): asserts v {
  if (!v) throw new Error(message);
}
function time(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
function unique(rows: { id: string }[]) {
  return new Set(rows.map((x) => x.id)).size === rows.length;
}
export function validate(p: Project): void {
  assert(p.schemaVersion === 1, "Unsupported project version");
  assert(
    typeof p.id === "string" && typeof p.name === "string",
    "Invalid project identity",
  );
  assert(time(p.revision), "Invalid project revision");
  const { width, height, fps, background } = p.canvas;
  assert(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width >= 16 &&
      height >= 16 &&
      width <= 7680 &&
      height <= 7680,
    "Canvas must be 16 to 7680 pixels",
  );
  assert(
    Number.isInteger(fps) && fps >= 1 && fps <= 60,
    "Frame rate must be 1 to 60",
  );
  assert(/^#[0-9a-f]{6}$/i.test(background), "Invalid canvas colour");
  for (const rows of [
    p.assets,
    p.clips,
    p.motions,
    p.tracks,
    p.transcript,
    p.comments,
    p.takes,
  ]) {
    assert(unique(rows), "Duplicate object ID");
    for (const row of rows)
      assert(/^[a-zA-Z0-9_-]{1,128}$/.test(row.id), "Invalid object ID");
  }
  for (const a of p.assets) {
    assert(
      time(a.duration) &&
        typeof a.path === "string" &&
        typeof a.name === "string",
      "Invalid media asset",
    );
    assert(["video", "audio", "image"].includes(a.kind), "Invalid asset kind");
  }
  for (const m of p.motions) {
    assert(
      m.engine === "hyperframes/1" && time(m.duration) && m.duration > 0,
      "Invalid composition",
    );
    assert(
      typeof m.source === "string" && m.source.length <= 2_000_000,
      "Invalid composition source",
    );
  }
  for (const c of p.clips) {
    assert(
      time(c.start) && time(c.in) && time(c.duration) && c.duration > 0,
      "Invalid clip timing",
    );
    assert(
      p.tracks.some((t) => t.id === c.trackId),
      "Unknown track",
    );
    assert(
      !!c.assetId !== !!c.motionId,
      "Clip needs exactly one media or composition source",
    );
    const source = c.assetId
      ? p.assets.find((a) => a.id === c.assetId)
      : p.motions.find((m) => m.id === c.motionId);
    assert(source, "Missing clip source");
    assert(
      ("kind" in source && source.kind === "image") ||
        c.in + Math.round(c.duration * (c.speed ?? 1)) <= source.duration + 1,
      "Clip extends past its source",
    );
    assert(
      Object.values(c.rect).every(Number.isFinite) &&
        c.rect.width > 0 &&
        c.rect.height > 0 &&
        c.rect.width <= 4 &&
        c.rect.height <= 4 &&
        Math.abs(c.rect.x) <= 4 &&
        Math.abs(c.rect.y) <= 4,
      "Invalid layout",
    );
    assert(
      Number.isFinite(c.speed ?? 1) &&
        (c.speed ?? 1) >= 0.25 &&
        (c.speed ?? 1) <= 4,
      "Speed must be 0.25× to 4×",
    );
    if (c.crop)
      assert(
        Object.values(c.crop).every(Number.isFinite) &&
          c.crop.x >= 0 &&
          c.crop.y >= 0 &&
          c.crop.width >= 0.02 &&
          c.crop.height >= 0.02 &&
          c.crop.x + c.crop.width <= 1.000001 &&
          c.crop.y + c.crop.height <= 1.000001,
        "Invalid source crop",
      );
    assert(
      Number.isFinite(c.volume) && c.volume >= 0 && c.volume <= 4,
      "Invalid volume",
    );
    assert(c.fit === "cover" || c.fit === "contain", "Invalid fit");
  }
  for (const w of p.transcript)
    assert(
      p.assets.some((a) => a.id === w.assetId) &&
        time(w.start) &&
        time(w.end) &&
        w.end > w.start &&
        typeof w.text === "string",
      "Invalid transcript timing",
    );
  for (const c of p.comments) {
    assert(
      time(c.time) && typeof c.text === "string" && c.text.length <= 10000,
      "Invalid comment",
    );
    if (c.point)
      assert(
        [c.point.x, c.point.y].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 1,
        ),
        "Invalid comment position",
      );
  }
}
function assetClip(p: Project, assetId: string, start: number): Clip {
  const a = p.assets.find((x) => x.id === assetId);
  assert(a, "Asset not found");
  const camera = a.name.toLowerCase().includes("camera");
  return {
    id: uid(),
    trackId: a.kind === "audio" ? "audio" : camera ? "camera" : "video",
    assetId,
    name: a.name,
    start,
    in: 0,
    duration: a.kind === "image" ? ticks(5) : a.duration,
    rect: camera ? { x: 0.73, y: 0.68, width: 0.24, height: 0.28 } : fullRect(),
    fit: camera ? "cover" : "contain",
    volume: 1,
    muted: false,
  };
}
function cut(p: Project, start: number, end: number, ripple: boolean) {
  assert(time(start) && time(end) && end > start, "Invalid cut range");
  p.clips = p.clips.flatMap((c) => {
    const ce = c.start + c.duration;
    if (ce <= start) return [c];
    if (c.start >= end)
      return [{ ...c, start: c.start - (ripple ? end - start : 0) }];
    const result: Clip[] = [];
    if (c.start < start) result.push({ ...c, duration: start - c.start });
    if (ce > end)
      result.push({
        ...c,
        id: result.length ? uid() : c.id,
        start: ripple ? start : end,
        in: c.in + Math.round((end - c.start) * (c.speed ?? 1)),
        duration: ce - end,
      });
    return result;
  });
  if (ripple)
    p.comments = p.comments.map((c) => ({
      ...c,
      time: c.time >= end ? c.time - (end - start) : Math.min(c.time, start),
    }));
}
export function wordRanges(
  p: Project,
  ids: string[],
): { start: number; end: number }[] {
  const selected = new Set(ids),
    ranges: { start: number; end: number }[] = [];
  for (const w of p.transcript.filter((w) => selected.has(w.id)))
    for (const c of p.clips.filter((c) => c.assetId === w.assetId)) {
      const s = Math.max(w.start, c.in),
        e = Math.min(w.end, c.in + c.duration * (c.speed ?? 1));
      if (e > s)
        ranges.push({
          start: c.start + Math.round((s - c.in) / (c.speed ?? 1)),
          end: c.start + Math.round((e - c.in) / (c.speed ?? 1)),
        });
    }
  ranges.sort((a, b) => a.start - b.start);
  const merged: typeof ranges = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}
export function apply(
  project: Project,
  command: Command,
  expectedRevision: number,
): Project {
  assert(
    project.revision === expectedRevision,
    `Project changed: expected revision ${expectedRevision}, current ${project.revision}. Read it again before editing.`,
  );
  const p = copy(project);
  switch (command.type) {
    case "canvas":
      p.canvas = { ...p.canvas, ...command.value };
      break;
    case "layout":
      if (command.background) p.canvas.background = command.background;
      for (const c of p.clips)
        if (c.trackId === "video" || c.trackId === "camera") {
          c.rect = copy(
            c.trackId === "camera" ? command.camera : command.screen,
          );
          c.fit = c.trackId === "camera" ? "cover" : "contain";
        }
      break;
    case "speed": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      assert(
        Number.isFinite(command.speed) &&
          command.speed >= 0.25 &&
          command.speed <= 4,
        "Speed must be 0.25× to 4×",
      );
      const take = command.wholeTake
        ? p.assets.find((a) => a.id === c.assetId)?.takeId
        : undefined;
      const clips = take
        ? p.clips.filter(
            (v) => p.assets.find((a) => a.id === v.assetId)?.takeId === take,
          )
        : [c];
      const anchor = Math.min(...clips.map((v) => v.start));
      const factor = command.speed / (c.speed ?? 1);
      for (const v of clips) {
        v.start = anchor + Math.round((v.start - anchor) / factor);
        v.duration = Math.max(1, Math.floor(v.duration / factor));
        v.speed = (v.speed ?? 1) * factor;
      }
      break;
    }
    case "duplicate": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      p.clips.push({ ...copy(c), id: uid(), start: c.start + c.duration });
      break;
    }
    case "rename":
      assert(command.name.trim().length > 0, "Name cannot be empty");
      p.name = command.name.trim();
      break;
    case "import": {
      const at = duration(p);
      p.assets.push(...command.assets);
      if (command.takeId)
        p.takes.push({
          id: command.takeId,
          name: command.takeName || `Take ${p.takes.length + 1}`,
          assetIds: command.assets.map((a) => a.id),
        });
      for (const a of command.assets) {
        const clip = assetClip(p, a.id, at + (a.offset || 0));
        p.clips.push(clip);
      }
      if (project.assets.length === 0) {
        const a = command.assets.find(
          (a) => a.kind === "video" && a.width && a.height,
        );
        if (a) p.canvas = { ...p.canvas, width: a.width!, height: a.height! };
      }
      break;
    }
    case "insert":
      p.clips.push(assetClip(p, command.assetId, command.start ?? duration(p)));
      break;
    case "split": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      const left = command.at - c.start;
      assert(left > 0 && left < c.duration, "Playhead must be inside the clip");
      p.clips.push({
        ...c,
        id: uid(),
        start: command.at,
        in: c.in + Math.round(left * (c.speed ?? 1)),
        duration: c.duration - left,
      });
      c.duration = left;
      break;
    }
    case "patch": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      const allowed = [
        "start",
        "in",
        "duration",
        "rect",
        "fit",
        "crop",
        "volume",
        "muted",
        "name",
      ];
      for (const k of Object.keys(command.value))
        assert(allowed.includes(k), "Unsupported clip property");
      Object.assign(c, command.value);
      break;
    }
    case "remove":
      assert(
        p.clips.some((c) => c.id === command.id),
        "Clip not found",
      );
      p.clips = p.clips.filter((c) => c.id !== command.id);
      break;
    case "cutRange":
      cut(p, command.start, command.end, command.ripple);
      break;
    case "cutWords": {
      const ranges = wordRanges(p, command.ids);
      assert(ranges.length, "No selected words remain on the timeline");
      for (const r of ranges.reverse()) cut(p, r.start, r.end, true);
      break;
    }
    case "transcript":
      p.transcript = [
        ...p.transcript.filter((w) => w.assetId !== command.assetId),
        ...command.words,
      ];
      break;
    case "motion":
      p.motions.push(copy(command.motion));
      p.clips.push({
        id: uid(),
        trackId: "motion",
        motionId: command.motion.id,
        name: command.motion.name,
        start: command.start,
        in: 0,
        duration: command.motion.duration,
        rect: fullRect(),
        fit: "contain",
        volume: 0,
        muted: true,
      });
      break;
    case "motionUpdate": {
      const m = p.motions.find((m) => m.id === command.id);
      assert(m, "Composition not found");
      if (command.source !== undefined) m.source = command.source;
      if (command.parameters)
        m.parameters = { ...m.parameters, ...command.parameters };
      if (command.duration !== undefined) m.duration = command.duration;
      m.revision++;
      break;
    }
    case "comment":
      p.comments.push({
        ...command.comment,
        id: uid(),
        revision: p.revision,
        resolved: false,
      });
      break;
    case "resolve": {
      const c = p.comments.find((c) => c.id === command.id);
      assert(c, "Comment not found");
      c.resolved = !c.resolved;
      break;
    }
    default:
      throw new Error("Unknown command");
  }
  p.revision++;
  p.updatedAt = new Date().toISOString();
  validate(p);
  return p;
}
export function activeClips(p: Project, t: number) {
  return p.clips
    .filter((c) => t >= c.start && t < c.start + c.duration)
    .sort(
      (a, b) =>
        p.tracks.findIndex((t) => t.id === a.trackId) -
        p.tracks.findIndex((t) => t.id === b.trackId),
    );
}
