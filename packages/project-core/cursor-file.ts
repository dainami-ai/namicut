// Reads each take's cursor.json (v2) from the project folder into cursor tracks, once per file
// version. Used by the app (for the editor, Auto zoom and the export) — never by the renderer.
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Project } from "./index";
import { refuseOtherServers } from "./store";
import { buildTrack, parseCursorFile, type CursorTrack } from "./cursor-data";
import { autoZoomCandidates, zoomStyleOf, setCursorTrack, type AutoCandidate } from "./zooms";

const cache = new Map<string, { stamp: string; track: CursorTrack }>();
const inside = (root: string, file: string) => file === root || file.startsWith(root + path.sep);

/** Cursor tracks for every screen recording of the project that has cursor data. */
export async function loadCursorTracks(p: Project, directory: string): Promise<CursorTrack[]> {
  const root = await fs.realpath(directory).catch(() => directory), out: CursorTrack[] = [];
  for (const take of p.takes) {
    const cursor = take.capture?.cursor, screen = take.capture?.sources.find((s) => s.role === "screen");
    const asset = p.assets.find((a) => a.id === screen?.assetId);
    if (!cursor || !screen || !asset || asset.kind !== "video") continue;
    try {
      refuseOtherServers(path.resolve(directory, cursor.path), [directory, root]);
      const file = await fs.realpath(path.resolve(directory, cursor.path));
      if (!inside(root, file)) continue;
      const stat = await fs.stat(file);
      if (stat.size > 512 * 1024 ** 2) continue;
      const stamp = `${asset.id}:${stat.size}:${stat.mtimeMs}:${screen.startOffset}:${cursor.baked}:${!!cursor.lost}:${asset.duration}`;
      let hit = cache.get(file);
      if (hit?.stamp !== stamp) {
        const track = buildTrack(parseCursorFile(JSON.parse(await fs.readFile(file, "utf8"))), {
          assetId: asset.id, automated: take.capture?.browser?.automated, startOffset: screen.startOffset, duration: asset.duration,
          width: asset.width, height: asset.height, baked: cursor.baked, lost: cursor.lost,
        });
        cache.set(file, (hit = { stamp, track }));
      }
      out.push(hit.track);
    } catch {
      // Missing or damaged cursor data: the recording still edits and exports, just without it.
    }
  }
  return out;
}
/** Loads the tracks and makes them available to the shared evaluator in this process. */
export async function useCursorTracks(p: Project, directory: string) {
  const tracks = await loadCursorTracks(p, directory);
  for (const t of tracks) setCursorTrack(t.assetId, t);
  return tracks;
}
/** The cursor picture files a track refers to, as data URLs (small PNGs), for the editor. */
export async function cursorImages(p: Project, directory: string, track: CursorTrack) {
  const take = p.takes.find((t) => t.capture?.sources.some((s) => s.assetId === track.assetId && s.role === "screen"));
  const base = take?.capture?.cursor ? path.dirname(path.resolve(directory, take.capture.cursor.path)) : undefined;
  const images: Record<string, string> = {};
  if (!base) return images;
  for (const name of new Set(track.types.map((t) => t.cursor.image).filter((v): v is string => !!v))) {
    try {
      const data = await fs.readFile(path.join(base, name));
      if (data.length < 2_000_000) images[name] = "data:image/png;base64," + data.toString("base64");
    } catch {}
  }
  return images;
}
/** Folder holding a track's cursor pictures. */
export function cursorFolder(p: Project, directory: string, assetId: string) {
  const take = p.takes.find((t) => t.capture?.sources.some((s) => s.assetId === assetId && s.role === "screen"));
  return take?.capture?.cursor ? path.dirname(path.resolve(directory, take.capture.cursor.path)) : undefined;
}
/** Auto zoom candidates for every recording with clicks. */
export async function autoZoomFor(p: Project, directory: string, assetIds?: string[]): Promise<AutoCandidate[]> {
  const level = zoomStyleOf(p).defaultLevel;
  return (await useCursorTracks(p, directory))
    .filter((t) => !assetIds || assetIds.includes(t.assetId))
    .flatMap((t) => autoZoomCandidates(t, level));
}
