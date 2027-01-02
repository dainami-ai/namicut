/**
 * Posting: which connection sends each app, and how the Post tab names exports and sizes covers.
 * Pure, so the app, the main process and tests share it.
 */
import { PAGE_APPS, type PageApp } from "./page";
import type { DeliveryManifest, ExportRecord } from "./delivery";

/** A saved sender as Settings → Integrations sees it: a connection with the apps it can post to, and each app's ticked accounts. */
export type ConnectionInfo = { id: string; kind: string; name: string; apps: PageApp[]; keyDead?: boolean; targets?: Partial<Record<PageApp, { id: string; label: string; gone?: boolean }[]>> };
/** "@sample.creator" from "Sample Creator (@sample.creator)"; a Facebook Page or board by its own name. */
export const accountName = (t: { label: string; pageLabel?: string }) => t.pageLabel ?? /\(?(@[^\s()]+)\)?$/.exec(t.label)?.[1] ?? t.label;
/**
 * One account on one app through one connection. `account` is the connection's id for it (none for a webhook or your
 * own API, which post wherever they post); `handle` is its name when the connection knows it.
 */
export type Channel = { key: string; app: PageApp; connectionId: string; connectionName: string; kind: string; account?: string; handle?: string; on: boolean;
  /** Its connection's key was refused, or Blotato no longer lists the account: the chip says Reconnect. */
  keyDead?: true; gone?: true };
/** Stored switches, by channel key. A missing key means "not set by hand". */
export type ChannelSwitches = Record<string, boolean>;

/** connection:app:account. Without an account (and, from before accounts, for a connection's first account): connection:app. */
export const channelKey = (connectionId: string, app: PageApp, account?: string) => (account ? `${connectionId}:${app}:${account}` : `${connectionId}:${app}`);
/** A provider target includes the selected place. Display names may change or collide. */
export const sameAccount = (a: Channel, b: Channel) => !!a.account && a.kind === b.kind && a.app === b.app && a.account === b.account;

export function checkDestinations(channels: Channel[]) {
  const seen: Channel[] = [];
  for (const c of channels) {
    const other = seen.find(x => sameAccount(x, c));
    if (other) throw new Error(`Posting to ${c.app} · ${c.handle ?? c.connectionName} twice. Choose one connection (${other.connectionName} or ${c.connectionName}).`);
    seen.push(c);
  }
}

/**
 * Every account each connection offers, one channel each. A channel is on when switched on by hand; with none of an
 * app's switched on by hand, its first one not switched off is (so a setup from before accounts reads as it was).
 * The same account through two connections is never on twice.
 */
export function channelList(connections: ConnectionInfo[], switches: ChannelSwitches = {}): Channel[] {
  const out: Channel[] = [];
  for (const app of PAGE_APPS) {
    const list: { ch: Channel; sw: boolean | undefined }[] = [];
    for (const c of connections.filter((x) => x.apps.includes(app))) {
      const targets = c.targets?.[app]?.length ? c.targets[app]! : [undefined];
      targets.forEach((t, i) => {
        const key = channelKey(c.id, app, t?.id);
        const sw = switches[key] ?? (i === 0 && t ? switches[channelKey(c.id, app)] : undefined);
        list.push({ ch: { key, app, connectionId: c.id, connectionName: c.name, kind: c.kind, ...(c.keyDead ? { keyDead: true as const } : {}), ...(t?.gone ? { gone: true as const } : {}), ...(t ? { account: t.id } : {}), ...(t?.label ? { handle: t.label } : {}), on: false }, sw });
      });
    }
    const fallback = list.some((x) => x.sw === true) ? undefined : list.find((x) => x.sw === undefined);
    const on: Channel[] = [];
    for (const x of [...list.filter((y) => y.sw === true), ...(fallback ? [fallback] : [])])
      if (!on.some((y) => sameAccount(y, x.ch))) { x.ch.on = true; on.push(x.ch); }
    out.push(...list.map((x) => x.ch));
  }
  return out;
}

/** Switches one channel. The app's other channels keep how they look now; the same account elsewhere turns off. */
export function setChannel(channels: Channel[], switches: ChannelSwitches, key: string, on: boolean): ChannelSwitches {
  const ch = channels.find((c) => c.key === key);
  if (!ch) throw new Error("That channel isn't set up any more");
  const next = { ...switches };
  for (const c of channels) if (c.app === ch.app) next[c.key] = c.on;
  next[key] = on;
  if (on) for (const c of channels) if (c.key !== ch.key && sameAccount(c, ch)) next[c.key] = false;
  return next;
}

/** A row's account when the person picked By hand: it never goes through a connection. */
export const HAND = "hand";
/** A Post-tab row as the routing sees it. */
type RowLike = { app: PageApp; account?: string };
const idOf = (r: RowLike) => (r.account ? `${r.app}|${r.account}` : r.app);
/**
 * Where each row posts, by row id: its own account's channel (null when that account is gone), or for a row without
 * an account, the app's first switched-on channel no other row of the video has (null: by hand).
 */
export function rowChannels(rows: RowLike[], channels: Channel[]): Map<string, Channel | null> {
  const out = new Map<string, Channel | null>();
  const taken = rows.flatMap((r) => (r.account ? channels.filter((c) => c.key === r.account) : []));
  for (const r of rows) {
    if (r.account) { out.set(idOf(r), r.account === HAND ? null : channels.find((c) => c.key === r.account) ?? null); continue; }
    const ch = channels.find((c) => c.app === r.app && c.on && !taken.some((t) => t.key === c.key || sameAccount(t, c))) ?? null;
    out.set(idOf(r), ch);
  }
  return out;
}
/** Whether a row with an account lost it: the account was unticked or its connection removed. */
export const rowMissing = (r: RowLike, to: Map<string, Channel | null>) => !!r.account && r.account !== HAND && !to.get(idOf(r));

/** The rows to post, grouped by who sends them (connection id, or null for by hand), in pack order. `to` from rowChannels of every row. */
export function sendGroups(rows: RowLike[], to: Map<string, Channel | null>): { connectionId: string | null; apps: string[] }[] {
  checkDestinations(rows.map(r => to.get(idOf(r))).filter((c): c is Channel => !!c));
  const groups: { connectionId: string | null; apps: string[] }[] = [];
  for (const r of rows) {
    const id = to.get(idOf(r))?.connectionId ?? null;
    const g = groups.find((x) => x.connectionId === id);
    if (g) g.apps.push(idOf(r));
    else groups.push({ connectionId: id, apps: [idOf(r)] });
  }
  return groups;
}

/**
 * Add app: accounts not on the video yet (one per account, even when two connections reach it, the switched-on one
 * first), then apps with no connection at all (by hand). An app with a by-hand row isn't offered again.
 */
export function addable(rows: RowLike[], channels: Channel[]): ({ app: PageApp; channel: Channel } | { app: PageApp; channel: null })[] {
  const to = rowChannels(rows, channels);
  const used = [...to.values()].filter((c): c is Channel => !!c);
  const out: ({ app: PageApp; channel: Channel } | { app: PageApp; channel: null })[] = [];
  for (const app of PAGE_APPS) {
    const mine = channels.filter((c) => c.app === app);
    if (!mine.length) { if (!rows.some((r) => r.app === app)) out.push({ app, channel: null }); continue; }
    const shown: Channel[] = [];
    for (const c of [...mine.filter((x) => x.on), ...mine.filter((x) => !x.on)])
      if (!used.some((u) => u.key === c.key || sameAccount(u, c)) && !shown.some((s) => sameAccount(s, c))) shown.push(c);
    out.push(...mine.filter((c) => shown.includes(c)).map((channel) => ({ app, channel })));
  }
  return out;
}

/**
 * A new video's rows: one per switched-on account (an app with one account gets a plain row, as before accounts).
 * With nothing switched on, the apps it's made for.
 */
export function startRows(channels: Channel[], madeFor: PageApp[]): RowLike[] {
  const on = channels.filter((c) => c.on);
  if (!on.length) return madeFor.map((app) => ({ app }));
  return PAGE_APPS.flatMap((app) => {
    const mine = on.filter((c) => c.app === app);
    return mine.length > 1 ? mine.map((c) => ({ app, account: c.key })) : mine.length ? [{ app }] : [];
  });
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
  const s = Math.floor(us / 1e6);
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
/** Only portrait uses a column of larger covers. Compact windows keep the original row. */
export function coverTile(width: number, height: number, compact = false): { width: number; height: number } {
  return { vertical: compact ? { width: 68, height: 120 } : { width: 84, height: 149 }, square: { width: 112, height: 112 }, landscape: { width: 112, height: 63 } }[shapeOf(width, height)];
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
