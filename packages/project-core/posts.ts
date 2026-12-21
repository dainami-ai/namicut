/**
 * Post records (posts.nami.json): what was sent where, by whom, and how it went.
 * Plus the review payload: the exact thing a sender gets once the user approves.
 */
import { PAGE_APPS, blockText, type PageApp } from "./page";
import { APP_RULES, type Pack } from "./publish-pack";

export type SenderKindAll = "agent" | "manual" | "custom" | "webhook" | "upload-post" | "blotato";
export const SENDER_KINDS: SenderKindAll[] = ["agent", "manual", "custom", "webhook", "upload-post", "blotato"];
export const POST_STATUSES = ["sending", "scheduled", "live", "failed", "sent", "unknown", "cancelled"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];
/**
 * Statuses older NamiCut versions know. Anything newer is stored in a form they read: a cancelled post is written as
 * failed + `cancelled: true` (an older version shows it as failed with its reason, which also unlocks the app there).
 */
const STORED_STATUSES: readonly string[] = ["sending", "scheduled", "live", "failed", "sent", "unknown"];
export type Post = {
  id: string;
  app: PageApp;
  reviewId: string;
  packVersion: number;
  exportId: string;
  senderKind: SenderKindAll;
  /** The saved sender's name ("My n8n"), for Your own API, Webhook, Upload-Post and Blotato. */
  senderName?: string;
  senderId?: string;
  by: "user" | "agent";
  agent?: string;
  status: PostStatus;
  scheduledAt?: string;
  externalId?: string;
  /** Blotato: the schedule's own id (sch_…), which differs from the submission id in externalId. */
  scheduleId?: string;
  url?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /** A status from a newer NamiCut, kept as it was so saving this file never loses it (shown as unknown here). */
  storedStatus?: string;
  /** The press of Post or Schedule this came from. One press can go through several connections: Posts shows them as one post. */
  batch?: string;
};
export type PostsFile = { schemaVersion: 1; posts: Post[] };

/** What one app receives. Notes are More blocks tagged to that app (e.g. a pinned comment). */
export type PayloadPost = { app: PageApp; title?: string; text: string; privacy?: string; aiLabel?: boolean; tags?: string; link?: string; comment?: string; notes?: string[] };
export type ReviewPayload = {
  reviewId: string;
  test?: true;
  project: string;
  /** ISO time to go public, or null for now. */
  when: string | null;
  video: { exportId: string; file: string };
  cover: string | null;
  posts: PayloadPost[];
};

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** Apps already sent for this video (anything but failed). They're locked until "Post again". */
export function sentApps(posts: Post[], exportId: string | null): Map<PageApp, Post> {
  const latest = new Map<PageApp, Post>();
  if (!exportId) return latest;
  for (const p of [...posts].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) if (p.exportId === exportId) latest.set(p.app, p);
  return new Map([...latest].filter(([, p]) => p.status !== "failed" && p.status !== "cancelled"));
}
/** The newest record for each app, for the Posted card. */
export function latestByApp(posts: Post[]): Post[] {
  const m = new Map<PageApp, Post>();
  for (const p of [...posts].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) m.set(p.app, p);
  return PAGE_APPS.flatMap((a) => (m.has(a) ? [m.get(a)!] : []));
}
/** Builds what goes out, from the pack as it is right now. Apps that are off or already sent are left out. */
export function buildPayload(pack: Pack, opts: {
  reviewId: string; project: string; when: string | null; apps: PageApp[]; videoFile: string; test?: boolean;
}): ReviewPayload {
  if (!pack.videoExportId) throw new Error("Pick the pack's video first");
  if (!opts.apps.length) throw new Error("Nothing to send: switch on at least one app that hasn't posted yet");
  if (opts.when && !(Date.parse(opts.when) > Date.now() - 60_000)) throw new Error("Pick a time in the future");
  const cover = pack.covers.find((c) => c.picked)?.path ?? null;
  const posts = opts.apps.map((app) => {
    const a = pack.apps.find((x) => x.app === app && x.on);
    if (!a) throw new Error(`${APP_RULES[app].label} is off or not in the pack`);
    if (!a.text.trim() && !APP_RULES[app].title) throw new Error(`${APP_RULES[app].label} has no ${APP_RULES[app].field.toLowerCase()} yet`);
    const title = pack.titles.find((t) => t.id === a.titleId)?.text;
    if (APP_RULES[app].title && app === "youtube" && !title?.trim()) throw new Error("YouTube needs a title: pick one in its row");
    const notes = pack.blocks.filter((b) => pack.for[b.id]?.includes(app)).map(blockText).filter(Boolean);
    const out: PayloadPost = { app, text: a.text };
    if (title) out.title = title;
    if (a.privacy || APP_RULES[app].privacy) out.privacy = a.privacy ?? APP_RULES[app].privacy![0];
    if (a.aiLabel !== undefined) out.aiLabel = a.aiLabel;
    if (a.extra?.tags) out.tags = a.extra.tags;
    if (a.extra?.link) out.link = a.extra.link;
    if (a.extra?.comment?.trim()) out.comment = a.extra.comment;
    if (notes.length) out.notes = notes;
    return out;
  });
  return { reviewId: opts.reviewId, ...(opts.test ? { test: true as const } : {}), project: opts.project, when: opts.when, video: { exportId: pack.videoExportId, file: opts.videoFile }, cover, posts };
}

export function validPost(p: any): Post {
  if (!p || !ID.test(p.id) || !PAGE_APPS.includes(p.app) || !ID.test(p.reviewId) || !ID.test(p.exportId)) throw new Error("Invalid post record");
  if (typeof p.status !== "string" || !SENDER_KINDS.includes(p.senderKind) || !["user", "agent"].includes(p.by)) throw new Error("Invalid post record");
  return p;
}
/** A record as read from posts.nami.json: cancelled comes back from its stored form; a status from a newer version reads as unknown. */
export function readPost(raw: any): Post {
  const p = validPost({ ...raw });
  const { cancelled, ...rest } = p as Post & { cancelled?: boolean };
  if (cancelled === true && rest.status === "failed") return { ...rest, status: "cancelled" };
  if (!POST_STATUSES.includes(rest.status)) return { ...rest, status: "unknown", storedStatus: String(rest.status) };
  return rest;
}
/** A record as written to posts.nami.json, in a form every NamiCut version reads. */
export function storedPost(p: Post): Record<string, unknown> {
  const { storedStatus, ...rest } = p;
  if (rest.status === "cancelled") return { ...rest, status: "failed", cancelled: true, error: rest.error || "Unscheduled in NamiCut." };
  if (storedStatus && rest.status === "unknown") return { ...rest, status: storedStatus };
  return STORED_STATUSES.includes(rest.status) ? rest : { ...rest, status: "unknown" };
}
export type RecordInput = { app: PageApp; status: PostStatus; externalId?: string; scheduleId?: string; url?: string; error?: string; scheduledAt?: string };
export type ReviewRef = { id: string; packVersion: number; exportId: string; apps: PageApp[]; again: boolean; senderKind: SenderKindAll; senderName?: string; senderId?: string; by: "user" | "agent"; agent?: string; batch?: string };
