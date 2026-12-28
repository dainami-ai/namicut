import { createHash } from "node:crypto";
import { decodeCommunityArchive } from "./community";

/** One thing in the community Library. Every file is named after its own SHA-256, so its name proves its contents. */
export type ShelfKind = "style" | "graphic" | "transition" | "audio" | "music" | "instruction";
export type ShelfSound = { name: string; sound: string; seconds: number; levels: number[]; note?: string; music?: boolean };
/** One scene of a style: its cover, when to use it, and a short silent film. */
export type ShelfScene = { name: string; cover: string; note?: string; film?: string };
export type ShelfItem = {
  id: string; kind: ShelfKind; name: string; description: string; author: string; license: string; version: string;
  pack: string; cover?: string; film?: string; category?: string; aspect?: "landscape" | "portrait" | "square"; tags: string[];
  inputs?: { label: string; required: boolean }[]; scenes?: ShelfScene[]; sounds?: ShelfSound[];
  /** The instructions as markdown. A style joins its look, its editing steps and its song note. */
  text?: string;
  /** "#rrggbb" behind a see-through film of a graphic or transition. */
  tile?: string;
};
/** What the app adds for one workspace. */
export type ShelfRow = ShelfItem & { itemId: string; installed?: string; update?: boolean };

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/, version = /^\d+\.\d+\.\d+$/;
const kinds: ShelfKind[] = ["style", "graphic", "transition", "audio", "music", "instruction"];
export const shelfFile = /^([a-f0-9]{64})\.(jpg|mp4|webm|mp3|wav|namicutpack)$/;
const MB = 1024 ** 2;
export const shelfLimits: Record<string, number> = { jpg: 2 * MB, mp4: 24 * MB, webm: 2 * MB, mp3: 12 * MB, wav: 12 * MB, namicutpack: 64 * MB };

export function newer(a: string, b: string) {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
}
export function checkShelfFile(name: string, bytes: Buffer) {
  const hash = shelfFile.exec(name)?.[1];
  if (!hash || createHash("sha256").update(bytes).digest("hex") !== hash) throw new Error("The download is damaged. Try again.");
}

const text = (v: unknown, max = 200) => { if (typeof v !== "string" || !v.trim() || v.length > max) throw new Error("text"); return v; };
const file = (v: unknown, ...types: string[]) => {
  const type = typeof v === "string" && shelfFile.exec(v)?.[2];
  if (!type || !types.includes(type)) throw new Error("file");
  return v as string;
};
const rows = (v: unknown, max: number) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > max) throw new Error("list"); return v as any[]; };
function sound(v: any): ShelfSound {
  if (!(Number.isFinite(v?.seconds) && v.seconds > 0 && v.seconds < 3600)) throw new Error("seconds");
  return { name: text(v.name), sound: file(v.sound, "mp3", "wav"), seconds: v.seconds,
    levels: rows(v.levels, 96).map(n => { if (!(Number.isFinite(n) && n >= 0 && n <= 100)) throw new Error("level"); return n; }),
    ...(v.note === undefined ? {} : { note: text(v.note, 1000) }), ...(v.music === true ? { music: true } : {}) };
}
export const SHELF_TEXT = 200_000;
const tile = /^#[0-9a-f]{6}$/i;
function scene(v: any): ShelfScene {
  return { name: text(v?.name), cover: file(v.cover, "jpg"), ...(v.note === undefined ? {} : { note: text(v.note, 1000) }), ...(v.film === undefined ? {} : { film: file(v.film, "mp4") }) };
}
function item(v: any): ShelfItem {
  if (!slug.test(text(v?.id, 100)) || !version.test(v.version) || !kinds.includes(v.kind)) throw new Error("identity");
  const sounds = rows(v.sounds, 100).map(sound), scenes = rows(v.scenes, 200).map(scene);
  const seeThrough = v.kind === "graphic" || v.kind === "transition";
  if (v.tile !== undefined && (!seeThrough || typeof v.tile !== "string" || !tile.test(v.tile))) throw new Error("tile");
  if ((v.kind === "audio" || v.kind === "music") && sounds.length !== 1) throw new Error("sound");
  return {
    id: v.id, kind: v.kind, name: text(v.name), description: typeof v.description === "string" ? v.description.slice(0, 1000) : "",
    author: text(v.author), license: text(v.license, 500), version: v.version, pack: file(v.pack, "namicutpack"),
    ...(v.cover === undefined ? {} : { cover: file(v.cover, "jpg") }), ...(v.film === undefined ? {} : { film: seeThrough ? file(v.film, "webm", "mp4") : file(v.film, "mp4") }),
    ...(v.category === undefined ? {} : { category: text(v.category, 100) }),
    ...(["landscape", "portrait", "square"].includes(v.aspect) ? { aspect: v.aspect } : {}),
    tags: rows(v.tags, 50).map(t => text(t, 100)),
    ...(v.inputs === undefined ? {} : { inputs: rows(v.inputs, 100).map(r => ({ label: text(r?.label, 1000), required: r.required === true })) }),
    ...(scenes.length ? { scenes } : {}), ...(sounds.length ? { sounds } : {}),
    ...(v.text === undefined ? {} : { text: text(v.text, SHELF_TEXT) }), ...(v.tile === undefined ? {} : { tile: v.tile.toLowerCase() }),
  };
}
/** Read the online list. One bad row, or one made for a later app, is left out. The rest still show. */
export function readShelf(data: unknown, app: string): ShelfItem[] {
  const v = data as any;
  if (v?.schema !== "namicut.shelf/1" || !Array.isArray(v.items) || v.items.length > 10000) throw new Error("The community list cannot be read.");
  const items = new Map<string, ShelfItem>();
  for (const row of v.items) {
    try {
      if (row?.app !== undefined && (!version.test(row.app) || newer(row.app, app))) continue;
      const one = item(row);
      if (!items.has(one.id)) items.set(one.id, one);
    } catch { /* Not for this app. */ }
  }
  return [...items.values()];
}
export function shelfFiles(items: ShelfItem[]) {
  return new Set(items.flatMap(i => [i.cover, i.film, ...(i.scenes ?? []).flatMap(s => [s.cover, s.film]), ...(i.sounds ?? []).map(s => s.sound)].filter((f): f is string => !!f)));
}
/** The pack must be exactly the item that was shown. */
export function checkShelfPack(item: ShelfItem, bytes: Buffer) {
  checkShelfFile(item.pack, bytes);
  const { index } = decodeCommunityArchive(bytes);
  if (index.id !== item.id || index.version !== item.version) throw new Error("The download is damaged. Try again.");
}
