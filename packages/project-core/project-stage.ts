/**
 * The facts the automatic stage is read from (see deriveStage in home-types). Read for the projects list only;
 * nothing here is stored in the project.
 */
import { promises as fs } from "node:fs";
import { changeLogFile, type ChangeEntry } from "./change-log";
import type { TouchKind } from "./change-touch";
import { latestByApp, type Post } from "./posts";

type MediaProject = {
  takes: unknown[];
  assets: { id: string; kind: string }[];
  canvas?: { backgroundAssetId?: string | null; wallpaperSet?: { assets?: Record<string, string> } };
};
/** A take, or imported media. The background NamiCut copies into every new project does not count. */
export function hasMedia(p: MediaProject) {
  if (p.takes.length) return true;
  const background = new Set([p.canvas?.backgroundAssetId, ...Object.values(p.canvas?.wallpaperSet?.assets || {})]);
  return p.assets.some((a) => !background.has(a.id) && ["video", "audio", "image"].includes(a.kind));
}

const TIMELINE: TouchKind[] = ["clip", "motion", "zoom", "layout", "track"];
const ARRIVAL: TouchKind[] = ["asset", "take"];
/**
 * A timeline edit after the media came in: a kept change (not undone) to clips, graphics, zooms, layouts, tracks or
 * captions that brought no media with it. Recording or importing (which also places clips) doesn't count, and nor
 * does a transcript (it may rebuild its captions).
 */
export function timelineEdited(entries: ChangeEntry[]) {
  return entries.some((e) => {
    if (e.undone || e.kind || !e.touches) return false;
    const kinds = new Set(e.touches.objects.map((o) => o.kind));
    if (ARRIVAL.some((k) => kinds.has(k))) return false;
    return TIMELINE.some((k) => kinds.has(k)) || (kinds.has("caption") && !kinds.has("word"));
  });
}

const edits = new Map<string, { stamp: string; edited: boolean }>();
/** timelineEdited from the project's change list, read again only when the file changed. */
export async function readTimelineEdited(directory: string) {
  const file = changeLogFile(directory);
  let stamp: string;
  try {
    const s = await fs.stat(file);
    stamp = `${s.mtimeMs}:${s.size}`;
  } catch {
    return false;
  }
  const known = edits.get(directory);
  if (known?.stamp === stamp) return known.edited;
  let edited = false;
  try {
    const value = JSON.parse(await fs.readFile(file, "utf8"));
    edited = Array.isArray(value) && timelineEdited(value);
  } catch {}
  edits.set(directory, { stamp, edited });
  return edited;
}

/**
 * Posted once any app went out (live, sent, unknown, or a schedule whose time has come).
 * scheduledAt is the soonest time still to come, for the Ready card.
 */
export function postFacts(posts: Post[], now = Date.now()): { posted: boolean; scheduledAt?: string } {
  const latest = latestByApp(posts).filter((p) => p.status !== "failed" && p.status !== "cancelled");
  const due = (p: Post) => !!p.scheduledAt && Date.parse(p.scheduledAt) <= now;
  const posted = latest.some((p) => ["live", "sent", "unknown"].includes(p.status) || (p.status === "scheduled" && due(p)));
  const upcoming = latest.filter((p) => p.status === "scheduled" && p.scheduledAt && !due(p)).map((p) => p.scheduledAt!).sort();
  return { posted, ...(upcoming.length ? { scheduledAt: upcoming[0] } : {}) };
}
