/**
 * The hand list: everything you copy or drag yourself for one row. Post by hand (route "manual") lists the video
 * and every field; after a service posted ("Finish on …") it lists only what that route could not send.
 * Drawn from the field table (post-fields.ts). Empty items are left out.
 */
import { blockText, type PageApp } from "./page";
import { LETTERS, type Pack, type PackApp } from "./publish-pack";
import { rowFields, valueOf, type Field, type Route } from "./post-fields";
import type { PayloadPost } from "./posts";

export type HandCover = { id: string; path: string; letter: string; picked: boolean };
export type HandItem =
  | { kind: "video"; label: string; exportId: string }
  | { kind: "covers"; label: string; covers: HandCover[] }
  | { kind: "titles"; label: string; titles: { letter: string; text: string }[] }
  /** A text you copy whole. */
  | { kind: "text"; label: string; text: string }
  /** A choice you make in the app (Privacy: Public). Nothing to copy. */
  | { kind: "value"; label: string; text: string };

/** Where you post it yourself: the app's own upload page. */
export const UPLOAD_PAGE: Record<PageApp, { label: string; url: string }> = {
  youtube: { label: "Open YouTube Studio", url: "https://studio.youtube.com/" },
  tiktok: { label: "Open TikTok Studio", url: "https://www.tiktok.com/tiktokstudio/upload" },
  instagram: { label: "Open Instagram", url: "https://www.instagram.com/" },
  facebook: { label: "Open Facebook", url: "https://www.facebook.com/" },
  linkedin: { label: "Open LinkedIn", url: "https://www.linkedin.com/feed/?shareActive=true" },
  x: { label: "Open X", url: "https://x.com/compose/post" },
  threads: { label: "Open Threads", url: "https://www.threads.com/" },
  pinterest: { label: "Open Pinterest", url: "https://www.pinterest.com/pin-creation-tool/" },
  bluesky: { label: "Open Bluesky", url: "https://bsky.app/" },
  telegram: { label: "Open Telegram", url: "https://web.telegram.org/" },
  discord: { label: "Open Discord", url: "https://discord.com/channels/@me" },
  slack: { label: "Open Slack", url: "https://app.slack.com/" },
  googlebusiness: { label: "Open Google Business", url: "https://business.google.com/" },
};

const msText = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

export function handItems(route: Route, pack: Pack, row: PackApp): HandItem[] {
  const hand = route === "manual";
  const fields = rowFields(route, row).hand;
  const titles = pack.titles.map((t, i) => ({ letter: LETTERS[i], text: t.text.trim() })).filter((t) => t.text);
  const pickedCover = row.coverId ?? pack.covers.find((c) => c.picked)?.id;
  const covers = pack.covers.map((c, i) => ({ id: c.id, path: c.path, letter: LETTERS[i], picked: c.id === pickedCover }));
  const out: HandItem[] = [];
  if (hand && pack.videoExportId) out.push({ kind: "video", label: "Video", exportId: pack.videoExportId });
  const has = (control: Field["control"]) => fields.some((f) => f.control === control);
  for (const f of fields) {
    const v = valueOf(row, f);
    switch (f.control) {
      case "pick-title":
        if (titles.length) out.push({ kind: "titles", label: f.label, titles });
        break;
      case "pick-cover":
        if (covers.length) out.push({ kind: "covers", label: f.label, covers });
        break;
      case "ab":
        // The other titles and covers, for a test you start in the app. Already listed when everything is by hand.
        if (titles.length > 1 && !has("pick-title")) out.push({ kind: "titles", label: "Test titles", titles });
        if (covers.length > 1 && !has("pick-cover")) out.push({ kind: "covers", label: "Test thumbnails", covers });
        break;
      case "text":
      case "line":
        if (typeof v === "string" && v.trim()) out.push({ kind: "text", label: f.label, text: v.trim() });
        break;
      case "seg":
      case "select": {
        const label = f.options?.find((o) => o.value === v)?.label ?? (typeof v === "string" ? v : "");
        if (v && label) out.push({ kind: "value", label: f.label, text: label });
        break;
      }
      case "switch":
        // Only a switch you changed: the app's own default needs nothing from you.
        if (typeof v === "boolean" && v !== f.default) out.push({ kind: "value", label: f.label, text: v ? "Yes" : "No" });
        break;
      case "moment":
        if (typeof v === "string" && /^\d+$/.test(v)) out.push({ kind: "value", label: f.label, text: msText(Number(v)) });
        break;
    }
  }
  // Notes from More tagged to this app: never sent by a service, so only when everything is by hand.
  if (hand) for (const b of pack.blocks) if (pack.for[b.id]?.includes(row.app)) {
    const text = blockText(b).trim();
    if (text) out.push({ kind: "text", label: "Note", text });
  }
  // By hand, the files come first (mock-up 3): video, thumbnails, then titles and the rest.
  const rank = (i: HandItem) => (i.kind === "video" ? 0 : i.kind === "covers" && hand ? 1 : i.kind === "titles" && hand ? 2 : 3);
  return out.map((item, n) => ({ item, n })).sort((a, b) => rank(a.item) - rank(b.item) || a.n - b.n).map((x) => x.item);
}

/**
 * A sent post as a pack row, so its list shows what really went out. The pack gives the titles and covers;
 * the post names its own (by text and file).
 */
export function rowFromPost(pack: Pack, x: PayloadPost): PackApp {
  const extra = Object.fromEntries(Object.entries({ tags: x.tags, link: x.link, comment: x.comment }).filter(([, v]) => v));
  const titleId = pack.titles.find((t) => t.text === x.title)?.id, coverId = pack.covers.find((c) => c.path === x.cover)?.id;
  return {
    app: x.app, on: true, text: x.text, extra,
    ...(x.privacy ? { privacy: x.privacy } : {}), ...(x.aiLabel !== undefined ? { aiLabel: x.aiLabel } : {}),
    ...(titleId ? { titleId } : {}), ...(coverId ? { coverId } : {}), ...(x.set ? { set: x.set } : {}),
  };
}
