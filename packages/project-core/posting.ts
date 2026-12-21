/**
 * Posting: which connection sends each app, and how the Post tab names exports and sizes covers.
 * Pure, so the app, the main process and tests share it.
 */
import { PAGE_APPS, type PageApp } from "./page";
import type { DeliveryManifest, ExportRecord } from "./delivery";

/** A saved sender as Settings → Posting sees it: a connection with the apps it can post to. */
export type ConnectionInfo = { id: string; kind: string; name: string; apps: PageApp[]; targets?: Partial<Record<PageApp, { label: string }>> };
/** One app through one connection. `handle` is the account name when the connection knows it. */
export type Channel = { key: string; app: PageApp; connectionId: string; connectionName: string; kind: string; handle?: string; on: boolean };
/** Stored switches, by channel key. A missing key means "not set by hand". */
export type ChannelSwitches = Record<string, boolean>;

export const channelKey = (connectionId: string, app: PageApp) => `${connectionId}:${app}`;

/**
 * Every app each connection offers. Per app at most one channel is on: one switched on by hand,
 * else the first connection (in saved order) not switched off. So two connections for the same app never both post.
 */
export function channelList(connections: ConnectionInfo[], switches: ChannelSwitches = {}): Channel[] {
  const out: Channel[] = [];
  for (const app of PAGE_APPS) {
    const offer = connections.filter((c) => c.apps.includes(app));
    const chosen = offer.find((c) => switches[channelKey(c.id, app)] === true) ?? offer.find((c) => switches[channelKey(c.id, app)] === undefined);
    for (const c of offer) {
      const handle = c.targets?.[app]?.label;
      out.push({ key: channelKey(c.id, app), app, connectionId: c.id, connectionName: c.name, kind: c.kind, ...(handle ? { handle } : {}), on: c === chosen });
    }
  }
  return out;
}

/** Turning a channel on turns the app's other channels off, so the row in Settings decides. */
export function setChannel(channels: Channel[], switches: ChannelSwitches, key: string, on: boolean): ChannelSwitches {
  const ch = channels.find((c) => c.key === key);
  if (!ch) throw new Error("That channel isn't set up any more");
  const next = { ...switches, [key]: on };
  if (on) for (const c of channels) if (c.app === ch.app && c.key !== key) next[c.key] = false;
  return next;
}

/** The connection that sends this app, or null: posted by hand. */
export function senderFor(app: PageApp, channels: Channel[]): Channel | null {
  return channels.find((c) => c.app === app && c.on) ?? null;
}

/** The apps to post, grouped by who sends them (connection id, or null for by hand), in pack order. */
export function sendGroups(apps: PageApp[], channels: Channel[]): { connectionId: string | null; apps: PageApp[] }[] {
  const groups: { connectionId: string | null; apps: PageApp[] }[] = [];
  for (const app of apps) {
    const id = senderFor(app, channels)?.connectionId ?? null;
    const g = groups.find((x) => x.connectionId === id);
    if (g) g.apps.push(app);
    else groups.push({ connectionId: id, apps: [app] });
  }
  return groups;
}

/* ---------- Exports, as the Post tab names them (never a file name or id) ---------- */

const isVideo = (r: ExportRecord) => !r.kind || r.kind === "video";
export type ExportChoice = { record: ExportRecord; name: string; final: boolean; video: boolean };
/** Final first, then newest first. Videos are numbered in the order they were made; other files are named by kind. */
export function exportChoices(delivery: DeliveryManifest): ExportChoice[] {
  const byAge = [...delivery.exports].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const videos = byAge.filter(isVideo);
  const other = { audio: "Audio", subtitles: "Subtitles", text: "Transcript" } as const;
  const all = byAge.map((r): ExportChoice => {
    const final = r.id === delivery.finalExportId;
    const name = final ? "Final" : isVideo(r) ? `Export ${videos.indexOf(r) + 1}` : other[r.kind as keyof typeof other];
    return { record: r, name, final, video: isVideo(r) };
  });
  return all.sort((a, b) => Number(b.final) - Number(a.final) || Number(b.video) - Number(a.video) || b.record.createdAt.localeCompare(a.record.createdAt));
}
export const lengthText = (us: number) => {
  const s = Math.round(us / 1e6);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const sizeText = (n = 0) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const dayText = (iso: string, now = new Date()) => {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
};

/* ---------- Covers and the preview stage follow the video's shape ---------- */

export type Shape = "vertical" | "square" | "landscape";
export function shapeOf(width: number, height: number): Shape {
  const r = width / Math.max(1, height);
  return r < 0.8 ? "vertical" : r > 1.25 ? "landscape" : "square";
}
/** One size for every cover tile in a project, so up to 3 covers always sit on one 360 px row (gap 12): 9:16 → 68×120, 1:1 → 112×112, 16:9 → 112×63. */
export function coverTile(width: number, height: number): { width: number; height: number } {
  return { vertical: { width: 68, height: 120 }, square: { width: 112, height: 112 }, landscape: { width: 112, height: 63 } }[shapeOf(width, height)];
}
/** The 360 px preview stage: as tall as the video needs, at most 480; the video fits inside whole. */
export function stageBox(width: number, height: number, stageWidth = 360): { width: number; height: number; videoWidth: number; videoHeight: number } {
  const ar = width / Math.max(1, height);
  const h = Math.round(Math.min(480, stageWidth / ar));
  const vw = Math.round(Math.min(stageWidth, h * ar));
  return { width: stageWidth, height: h, videoWidth: vw, videoHeight: Math.round(vw / ar) };
}

/** Schedule… starts on the next full hour at least an hour away, so the default is never in the past. */
export function defaultPostTime(now = new Date()) {
  const d = new Date(now);
  d.setHours(d.getHours() + 2, 0, 0, 0);
  return d;
}
