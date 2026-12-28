import type { Asset, Project } from "./index";
import { suggestedFilm, type Materials } from "./materials";

/**
 * Every project file is one of:
 * - film: you on camera (Record takes, the Page's filmed video),
 * - material: anything you might put on the timeline later (one list, the Page panel and Media → Materials),
 * - app: made by NamiCut or a style for itself (never listed; reached where it is used).
 */
export type Bucket = "film" | "material" | "app";
export type AppKind = "style" | "graphic" | "wallpaper" | "export" | "replaced" | "other";
export type BucketOf = { bucket: Bucket; app?: AppKind };

type Source = Pick<Project, "assets" | "takes" | "clips" | "canvas" | "layouts">;
type Listed = Pick<Materials, "film" | "materials">;

const APP_FOLDERS: [RegExp, AppKind][] = [
  [/^library-pins\//, "style"],
  [/^motion(-assets|-sources)?\//, "graphic"],
  [/^exports\//, "export"],
];
const WALLPAPER_NAME = / \((landscape|portrait|square|social)\)\.[a-z0-9]+$/i;

function wallpaperIds(p: Source) {
  const ids = new Set<string>();
  for (const l of [p.canvas, ...(p.layouts || [])]) {
    for (const id of Object.values(l.wallpaperSet?.assets || {})) if (id) ids.add(id);
    if (l.backgroundAssetId) ids.add(l.backgroundAssetId);
  }
  return ids;
}
/** The app's own kind of file, from where it lives and what uses it; undefined for picked media. */
export function appKind(p: Source, a: Asset, wallpapers = wallpaperIds(p)): AppKind | undefined {
  const rel = a.path.replace(/\\/g, "/");
  for (const [re, kind] of APP_FOLDERS) if (re.test(rel)) return kind;
  if (wallpapers.has(a.id)) return "wallpaper";
  // Wallpaper sets copied into the project before (no original file, one per format).
  if (a.kind === "image" && !a.originalPath && WALLPAPER_NAME.test(a.name)) return "wallpaper";
  return undefined;
}
/** The media a project's Home picture comes from: its first video or image, never a wallpaper or a style's own file. */
export function pictureAsset(p: Source) {
  const wallpapers = wallpaperIds(p);
  return p.assets.find((a) => {
    if (a.kind !== "video" && a.kind !== "image") return false;
    const kind = appKind(p, a, wallpapers);
    return kind !== "wallpaper" && kind !== "style";
  });
}
/** Record takes and the Page's filmed video. With `suggested`, also the footage the Page offers as the film. */
export function filmIds(p: Source, m: Listed, suggested = true) {
  const ids = new Set<string>();
  const film = m.film?.assetId ?? (suggested ? suggestedFilm(p, m) : null);
  if (film) ids.add(film);
  for (const t of p.takes) for (const id of t.assetIds) ids.add(id);
  for (const a of p.assets) if (a.takeId) ids.add(a.id);
  return ids;
}

/** Sorts every asset of the project. Entries in Materials are materials; files they replaced are app files. */
export function classifyMedia(p: Source, m: Listed): Map<string, BucketOf> {
  const out = new Map<string, BucketOf>();
  const wallpapers = wallpaperIds(p), film = filmIds(p, m, false), suggested = filmIds(p, m);
  const listed = new Set(m.materials.map((x) => x.assetId));
  const replaced = new Set(m.materials.flatMap((x) => x.was ?? []));
  for (const a of p.assets) {
    const app = appKind(p, a, wallpapers);
    if (app) out.set(a.id, { bucket: "app", app });
    else if (film.has(a.id)) out.set(a.id, { bucket: "film" });
    else if (listed.has(a.id)) out.set(a.id, { bucket: "material" });
    else if (suggested.has(a.id)) out.set(a.id, { bucket: "film" });
    else if (replaced.has(a.id)) out.set(a.id, { bucket: "app", app: "replaced" });
    else out.set(a.id, { bucket: "app", app: "other" });
  }
  return out;
}

/** Where a re-export of the same file would sit: its original folder and name without a -v2 / -r4b suffix. */
export function replacementKey(a: Asset) {
  const file = (a.originalPath || a.path).replace(/\\/g, "/");
  const parts = file.split("/");
  const name = parts.pop() || "";
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : "";
  const strip = (s: string) => s.replace(/[-_ ](v|r)\d+[a-z]?$/i, "");
  // Agents also re-render into a sibling folder (Overlays/e-ask-r5/render.mp4 next to Overlays/e-ask/render.mp4).
  if (parts.length) parts[parts.length - 1] = strip(parts[parts.length - 1]);
  return [...parts, strip(name.slice(0, name.length - ext.length)) + ext].join("/").toLowerCase();
}
function versionOf(a: Asset) {
  const tail = (s: string) => /[-_ ](?:v|r)(\d+)([a-z]?)$/i.exec(s);
  const file = (a.originalPath || a.path).replace(/\\/g, "/").split("/");
  const name = file.pop() || "", stem = name.replace(/\.[^.]+$/, "");
  const hit = tail(stem) || tail(file.pop() || "");
  return hit ? Number(hit[1]) + (hit[2] ? (hit[2].toLowerCase().charCodeAt(0) - 96) / 100 : 0) : 0;
}

/**
 * One-time sort for a project from before Materials held every picked file.
 * Imported media that is not film or an app file becomes a material, except a replaced file: in a group of
 * re-exports of the same file (same original folder and name but a -v<N>/-r<N> suffix, or the same path imported
 * again) every unused member is replaced when another member is on the timeline; with none on the timeline the
 * newest is kept. Returns the ids to add (in project order) and, per kept file, the files it replaced.
 */
export function sortOlderMedia(p: Source, m: Listed): { add: string[]; was: Record<string, string[]> } {
  const wallpapers = wallpaperIds(p), film = filmIds(p, m);
  const listed = new Set([...m.materials.map((x) => x.assetId), ...m.materials.flatMap((x) => x.was ?? [])]);
  const used = new Set(p.clips.map((c) => c.assetId).filter(Boolean) as string[]);
  const loose = p.assets.filter((a) => !appKind(p, a, wallpapers) && !film.has(a.id) && !listed.has(a.id));
  const groups = new Map<string, Asset[]>();
  for (const a of loose) groups.set(replacementKey(a), [...(groups.get(replacementKey(a)) ?? []), a]);
  // Listed materials take part in their group too: a newer listed file makes older loose copies replaced.
  const listedByKey = new Map<string, Asset[]>();
  for (const a of p.assets) if (listed.has(a.id)) listedByKey.set(replacementKey(a), [...(listedByKey.get(replacementKey(a)) ?? []), a]);
  const order = new Map(p.assets.map((a, i) => [a.id, i]));
  const newer = (x: Asset, y: Asset) => versionOf(x) - versionOf(y) || order.get(x.id)! - order.get(y.id)!;
  const replaced = new Set<string>(), was: Record<string, string[]> = {};
  for (const [key, members] of groups) {
    const all = [...members, ...(listedByKey.get(key) ?? [])];
    if (all.length < 2) continue;
    const onTimeline = all.filter((a) => used.has(a.id));
    const keep = onTimeline.length || listedByKey.get(key)?.length
      ? [...onTimeline, ...(listedByKey.get(key) ?? [])]
      : [[...members].sort(newer).at(-1)!];
    const kept = new Set(keep.map((a) => a.id));
    const gone = members.filter((a) => !kept.has(a.id)).sort(newer);
    if (!gone.length) continue;
    for (const a of gone) replaced.add(a.id);
    was[[...keep].sort(newer).at(-1)!.id] = gone.map((a) => a.id);
  }
  return { add: loose.filter((a) => !replaced.has(a.id)).map((a) => a.id), was };
}
