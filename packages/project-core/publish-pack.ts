/**
 * The Publishing pack: everything a video needs to go out, kept per project inside publish.nami.json.
 * Pure: types, validation, migration from the old 4-box draft, edits and the plain-text copy.
 */
import { applyPageOps, cleanBlock, blockText, PAGE_APPS, APP_NAMES, type Author, type Block, type PageApp, type PageOp } from "./page";
import type { PublishDraft } from "./home-types";

export type PackApp = {
  app: PageApp;
  on: boolean;
  text: string;
  titleId?: string;
  privacy?: string;
  account?: string;
  aiLabel?: boolean;
  /** App-specific extras: YouTube tags, Pinterest link, and the first comment to post under the video. */
  extra?: { tags?: string; link?: string; comment?: string };
};
export type Pack = {
  /** Bumped on every save. 0 means nothing saved yet (an empty or migrated pack). */
  version: number;
  updatedAt: string;
  videoExportId: string | null;
  covers: { id: string; path: string; picked: boolean }[];
  titles: { id: string; text: string }[];
  apps: PackApp[];
  /** "More": free blocks, same kinds as the Page. Never sent unless `for` names an app. */
  blocks: Block[];
  for: Record<string, PageApp[]>;
};
/** What each app accepts. `title` means the app has its own title field. */
export const APP_RULES: Record<PageApp, { text: number; title?: number; privacy?: string[]; label: string; field: string }> = {
  youtube: { text: 5000, title: 100, privacy: ["Public", "Unlisted", "Private"], label: "YouTube", field: "Description" },
  tiktok: { text: 2200, privacy: ["Public", "Friends", "Only me"], label: "TikTok", field: "Caption" },
  instagram: { text: 2200, label: "Instagram", field: "Caption" },
  facebook: { text: 5000, label: "Facebook", field: "Caption" },
  linkedin: { text: 3000, label: "LinkedIn", field: "Post" },
  x: { text: 280, label: "X", field: "Post" },
  threads: { text: 500, label: "Threads", field: "Post" },
  pinterest: { text: 500, title: 100, label: "Pinterest", field: "Description" },
};
/** Longest first comment each app takes (X and Threads replies are short). Pinterest has none. */
export const COMMENT_MAX: Partial<Record<PageApp, number>> = { youtube: 2200, tiktok: 2200, instagram: 2200, facebook: 2200, linkedin: 2200, x: 280, threads: 500 };
/** Vertical videos post as Shorts and Reels. */
export function appName(app: PageApp, vertical: boolean) {
  if (!vertical) return APP_NAMES[app];
  return app === "youtube" ? "YouTube Shorts" : app === "instagram" ? "Instagram Reels" : app === "facebook" ? "Facebook Reels" : APP_NAMES[app];
}
export const LETTERS = ["A", "B", "C"];
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const COVER = /^publish-files\/[^/\\]{1,200}$/;
const str = (v: unknown, max: number, what: string) => {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is too long (max ${max} characters)`);
  return v;
};
const pid = () => Math.random().toString(36).slice(2, 10);

export function emptyPack(): Pack {
  return { version: 0, updatedAt: "", videoExportId: null, covers: [], titles: [], apps: [], blocks: [], for: {} };
}
export function isEmptyPack(p: Pack) {
  return !p.videoExportId && !p.covers.length && !p.titles.length && !p.apps.length && !p.blocks.length;
}
function cleanApp(a: any): PackApp {
  if (!a || !PAGE_APPS.includes(a.app)) throw new Error(`App must be one of ${PAGE_APPS.join(", ")}`);
  const rules = APP_RULES[a.app as PageApp];
  const out: PackApp = { app: a.app, on: a.on !== false, text: str(a.text ?? "", rules.text, `${rules.label} ${rules.field.toLowerCase()}`) };
  if (a.titleId !== undefined && a.titleId !== null) out.titleId = str(a.titleId, 64, "Title id");
  if (a.privacy !== undefined) {
    if (!rules.privacy?.includes(a.privacy)) throw new Error(`${rules.label} privacy must be ${rules.privacy?.join(", ") || "left out"}`);
    out.privacy = a.privacy;
  }
  if (a.account !== undefined) out.account = str(a.account, 120, "Account");
  if (a.aiLabel !== undefined) out.aiLabel = !!a.aiLabel;
  if (a.extra !== undefined) {
    const e: any = {};
    if (a.extra.tags !== undefined) e.tags = str(a.extra.tags, 500, "Tags");
    if (a.extra.link !== undefined) {
      e.link = str(a.extra.link, 2000, "Link");
      if (e.link && !/^https?:\/\//.test(e.link)) throw new Error("Link must start with http:// or https://");
    }
    if (a.extra.comment !== undefined && a.extra.comment !== "") {
      const max = COMMENT_MAX[a.app as PageApp];
      if (!max) throw new Error(`${rules.label} has no first comment`);
      e.comment = str(a.extra.comment, max, `${rules.label} first comment`);
    }
    out.extra = e;
  }
  return out;
}
export function validatePack(v: any): Pack {
  if (!v || typeof v !== "object") throw new Error("Invalid publishing pack");
  if (!Number.isSafeInteger(v.version) || v.version < 0) throw new Error("Invalid pack version");
  if (v.videoExportId !== null && (typeof v.videoExportId !== "string" || !ID.test(v.videoExportId))) throw new Error("Invalid video");
  if (!Array.isArray(v.covers) || v.covers.length > 3) throw new Error("A pack holds up to 3 covers");
  const covers = v.covers.map((c: any) => {
    if (!c || !ID.test(c.id) || typeof c.path !== "string" || !COVER.test(c.path) || c.path.includes("..")) throw new Error("Covers must be files in publish-files/");
    return { id: c.id, path: c.path, picked: !!c.picked };
  });
  if (covers.filter((c: { picked: boolean }) => c.picked).length > 1) throw new Error("Pick one cover");
  if (!Array.isArray(v.titles) || v.titles.length > 3) throw new Error("A pack holds up to 3 titles");
  const titles = v.titles.map((t: any) => {
    if (!t || !ID.test(t.id)) throw new Error("Invalid title id");
    return { id: t.id, text: str(t.text ?? "", 100, "Title") };
  });
  if (!Array.isArray(v.apps)) throw new Error("Apps must be a list");
  const apps = v.apps.map(cleanApp);
  if (new Set(apps.map((a: PackApp) => a.app)).size !== apps.length) throw new Error("Each app appears once");
  for (const a of apps) if (a.titleId && !titles.some((t: { id: string }) => t.id === a.titleId)) delete a.titleId;
  if (!Array.isArray(v.blocks) || v.blocks.length > 200) throw new Error("More holds up to 200 blocks");
  const blocks = v.blocks.map(cleanBlock);
  const ids = new Set(blocks.map((b: Block) => b.id));
  if (ids.size !== blocks.length) throw new Error("Block ids must be unique");
  const forMap: Record<string, PageApp[]> = {};
  for (const [id, list] of Object.entries(v.for ?? {})) {
    if (!ids.has(id)) continue;
    if (!Array.isArray(list) || list.some((a) => !PAGE_APPS.includes(a as PageApp))) throw new Error("Block tags must be app names");
    if (list.length) forMap[id] = [...new Set(list as PageApp[])];
  }
  const pack: Pack = { version: v.version, updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "", videoExportId: v.videoExportId ?? null, covers, titles, apps, blocks, for: forMap };
  if (JSON.stringify(pack).length > 1_000_000) throw new Error("The pack is too big (max 1 MB)");
  return pack;
}
/**
 * The old Publish tab had 4 boxes. On first read the new build shows them as a pack:
 * title → Title A, description (+ tags) → YouTube, caption → every other app in "Made for".
 * Nothing is saved until the first edit, and the old fields are never changed.
 */
export function packFromDraft(d: PublishDraft, madeFor: PageApp[]): Pack {
  const pack = emptyPack();
  if (!d.title && !d.description && !d.caption && !d.tags) return pack;
  if (d.title) pack.titles.push({ id: "a", text: d.title.slice(0, 100) });
  const apps = madeFor.length ? madeFor : (["youtube"] as PageApp[]);
  for (const app of apps) {
    const rules = APP_RULES[app];
    if (app === "youtube")
      pack.apps.push({ app, on: true, text: d.description.slice(0, rules.text), ...(d.title ? { titleId: "a" } : {}), ...(d.tags ? { extra: { tags: d.tags.slice(0, 500) } } : {}) });
    else pack.apps.push({ app, on: true, text: d.caption.slice(0, rules.text) });
  }
  if (!apps.includes("youtube") && d.description) pack.blocks.push(cleanBlock({ id: "old-description", type: "text", by: "user", updatedAt: "", text: d.description.slice(0, 20000) }));
  return pack;
}
/** "Start the pack": the Final video, one empty title, a row for each app the video is made for. */
export function startPack(videoExportId: string | null, madeFor: PageApp[]): Pack {
  const apps = madeFor.length ? madeFor : (["youtube"] as PageApp[]);
  return { ...emptyPack(), videoExportId, titles: [{ id: pid(), text: "" }], apps: apps.map((app) => ({ app, on: true, text: "" })) };
}
/** "Copy from last video": the apps and their hashtags and settings, not the words. */
export function shapeFrom(last: Pack, videoExportId: string | null): Pack {
  const tags = (t: string) => (t.match(/#[\p{L}\p{N}_]+/gu) || []).join(" ");
  return {
    ...emptyPack(),
    videoExportId,
    titles: [{ id: pid(), text: "" }],
    apps: last.apps.map(({ app, on, privacy, account, aiLabel, extra }) => ({
      app, on, text: tags(extractText(last, app)), ...(privacy ? { privacy } : {}), ...(account ? { account } : {}),
      ...(aiLabel !== undefined ? { aiLabel } : {}), ...(extra?.tags ? { extra: { tags: extra.tags } } : {}),
    })),
  };
}
const extractText = (p: Pack, app: PageApp) => p.apps.find((a) => a.app === app)?.text ?? "";

export type PackOp =
  | { op: "video"; exportId: string | null }
  | { op: "cover.pick"; id: string }
  | { op: "cover.remove"; id: string }
  | { op: "title.set"; id?: string; text: string }
  | { op: "title.remove"; id: string }
  | { op: "app.set"; app: PageApp; on?: boolean; text?: string; titleId?: string | null; privacy?: string; account?: string; aiLabel?: boolean; extra?: PackApp["extra"] }
  | { op: "app.remove"; app: PageApp }
  | { op: "for"; id: string; apps: PageApp[] }
  | PageOp;
/** Cover adds need files, so they're done in the app or main process, then saved with `addCover`. */
export function addCover(p: Pack, path: string): Pack {
  if (p.covers.length >= 3) throw new Error("A pack holds up to 3 covers. Remove one first.");
  return validatePack({ ...p, covers: [...p.covers, { id: pid(), path, picked: !p.covers.some((c) => c.picked) }] });
}
/** Applies edits in order, all or nothing. Block edits work like the Page's. */
export function applyPackOps(p: Pack, ops: PackOp[], author: Author, exportIds?: string[]): Pack {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw new Error("Send 1 to 200 pack edits");
  let next: Pack = structuredClone(p);
  for (const op of ops) {
    switch (op?.op) {
      case "video":
        if (op.exportId !== null && exportIds && !exportIds.includes(op.exportId)) throw new Error("That export isn't in this project's Exports. Use an id from editor_publish_read.");
        next.videoExportId = op.exportId;
        break;
      case "cover.pick":
        if (!next.covers.some((c) => c.id === op.id)) throw new Error(`Cover not found: ${op.id}`);
        next.covers = next.covers.map((c) => ({ ...c, picked: c.id === op.id }));
        break;
      case "cover.remove": {
        const was = next.covers.find((c) => c.id === op.id);
        if (!was) throw new Error(`Cover not found: ${op.id}`);
        next.covers = next.covers.filter((c) => c.id !== op.id);
        if (was.picked && next.covers[0]) next.covers[0].picked = true;
        break;
      }
      case "title.set":
        if (op.id && next.titles.some((t) => t.id === op.id)) next.titles = next.titles.map((t) => (t.id === op.id ? { ...t, text: op.text } : t));
        else {
          if (next.titles.length >= 3) throw new Error("A pack holds up to 3 titles");
          next.titles.push({ id: op.id && ID.test(op.id) ? op.id : pid(), text: op.text });
        }
        break;
      case "title.remove":
        if (!next.titles.some((t) => t.id === op.id)) throw new Error(`Title not found: ${op.id}`);
        next.titles = next.titles.filter((t) => t.id !== op.id);
        break;
      case "app.set": {
        const { op: _o, app, ...fields } = op;
        if (!PAGE_APPS.includes(app)) throw new Error(`App must be one of ${PAGE_APPS.join(", ")}`);
        const i = next.apps.findIndex((a) => a.app === app);
        const merged: any = { ...(i >= 0 ? next.apps[i] : { app, on: true, text: "" }), ...fields };
        if (fields.titleId === null) delete merged.titleId;
        if (i >= 0) next.apps[i] = merged;
        else next.apps.push(merged);
        break;
      }
      case "app.remove":
        next.apps = next.apps.filter((a) => a.app !== op.app);
        break;
      case "for":
        if (!next.blocks.some((b) => b.id === op.id)) throw new Error(`Block not found: ${op.id}`);
        next.for = { ...next.for, [op.id]: op.apps };
        break;
      case "add": case "update": case "move": case "remove": {
        const page = applyPageOps({ schemaVersion: 1, version: 0, updatedAt: "", madeFor: [], blocks: next.blocks }, [op], author);
        next.blocks = page.blocks;
        break;
      }
      default:
        throw new Error("Pack edits are video, cover.pick, cover.remove, title.set, title.remove, app.set, app.remove, for, or block edits (add, update, move, remove)");
    }
  }
  return validatePack(next);
}
/** Field-level merge for when someone else saved while you were editing; null when you both changed the same part. */
export function mergePack(base: Pack, mine: Pack, theirs: Pack): Pack | null {
  const keys = ["videoExportId", "covers", "titles", "apps", "blocks", "for"] as const;
  const out: any = { ...theirs };
  for (const k of keys) {
    const b = JSON.stringify(base[k]), m = JSON.stringify(mine[k]), t = JSON.stringify(theirs[k]);
    if (m === b) continue;
    if (t !== b && t !== m) return null;
    out[k] = mine[k];
  }
  return validatePack(out);
}
/** The whole pack as plain text, for "Copy publishing text" and "Save text file…". */
export function packText(p: Pack, opts: { video?: string; vertical: boolean }): string {
  const out: string[] = [];
  if (opts.video) out.push(`Video: ${opts.video}`);
  if (p.titles.length) out.push(p.titles.map((t, i) => `Title ${LETTERS[i]}: ${t.text}`).join("\n"));
  for (const a of p.apps.filter((a) => a.on)) {
    const title = p.titles.find((t) => t.id === a.titleId)?.text;
    const lines = [`== ${appName(a.app, opts.vertical)} ==`];
    if (title) lines.push(`Title: ${title}`);
    if (a.text) lines.push(a.text);
    if (a.extra?.tags) lines.push(`Tags: ${a.extra.tags}`);
    if (a.extra?.link) lines.push(`Link: ${a.extra.link}`);
    if (a.extra?.comment) lines.push(`First comment: ${a.extra.comment}`);
    if (a.privacy) lines.push(`Privacy: ${a.privacy}`);
    out.push(lines.join("\n"));
  }
  for (const b of p.blocks) {
    const tags = p.for[b.id]?.map((a) => APP_NAMES[a]).join(", ");
    const text = blockText(b);
    if (text) out.push((tags ? `[${tags}] ` : "") + text);
  }
  return out.join("\n\n");
}
