/**
 * Post records (posts.nami.json): what was sent where, by whom, and how it went.
 * Plus the review payload: the exact thing a sender gets once the user approves.
 */
import { PAGE_APPS, blockText, type PageApp } from "./page";
import { APP_RULES, rowOf, type Pack } from "./publish-pack";
import { allFields, valueOf, type Value } from "./post-fields";

export type SenderKindAll = "agent" | "manual" | "custom" | "webhook" | "blotato";
export const SENDER_KINDS: SenderKindAll[] = ["agent", "manual", "custom", "webhook", "blotato"];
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
  /** The account it went to (a channel key). Records from before accounts have none: that connection's account for the app. */
  account?: string;
  reviewId: string;
  packVersion: number;
  exportId: string;
  senderKind: SenderKindAll;
  /** The saved sender's name ("My n8n"), for Your own API, Webhook and Blotato. */
  senderName?: string;
  senderId?: string;
  by: "user" | "agent";
  agent?: string;
  status: PostStatus;
  scheduledAt?: string;
  /** Never infer a management ID from the estimated slot stored by an older version. */
  confirmedTime?: true;
  externalId?: string;
  /** Blotato: the schedule's own id (sch_…), which differs from the submission id in externalId. */
  scheduleId?: string;
  url?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /** A status from a newer NamiCut, kept as it was so saving this file never loses it (shown as unknown here). */
  storedStatus?: string;
  /** A service NamiCut no longer posts through: kept as it was, read as Your own API (history only, never moved or cancelled). */
  storedSender?: string;
  /** The press of Post or Schedule this came from. One press can go through several connections: Posts shows them as one post. */
  batch?: string;
};
export type PostsFile = { schemaVersion: 1; posts: Post[] };

/** What one app receives. Notes are More blocks tagged to that app (e.g. a pinned comment). */
/** account: the channel key it goes to; accountName: that account's name, for the screen ("@sample.creator"). */
/** cover: this row's cover file (publish-files/…); set: every other field of the table, by key, defaults filled in. */
export type PayloadPost = { app: PageApp; account?: string; accountName?: string; title?: string; text: string; privacy?: string; aiLabel?: boolean; tags?: string; link?: string; comment?: string; notes?: string[];
  cover?: string; set?: Record<string, Value> };
export type ReviewPayload = {
  reviewId: string;
  test?: true;
  project: string;
  /** ISO time to go public, or null for now. */
  when: string | null;
  /** At each account's next free posting slot (set up in Blotato). when is then null. */
  slot?: true;
  video: { exportId: string; file: string };
  cover: string | null;
  posts: PayloadPost[];
};

const ID = /^[a-zA-Z0-9_-]{1,64}$/;

/** Accounts already sent for this video (anything but failed), by row id (app + account). They're locked until "Post again". */
export function sentRows(posts: Post[], exportId: string | null): Map<string, Post> {
  const latest = new Map<string, Post>();
  if (!exportId) return latest;
  for (const p of posts) {
    if (p.exportId !== exportId || p.status === "failed" || p.status === "cancelled") continue;
    const row = rowOf(p), previous = latest.get(row);
    if (!previous || previous.updatedAt <= p.updatedAt) latest.set(row, p);
  }
  return latest;
}
/**
 * The record that locks a Post-tab row: one for its account (`to` = where a row without an account posts now), or,
 * for a row without an account, a record from before accounts.
 */
export function sentFor<T>(sent: Map<string, T>, row: { app: PageApp; account?: string }, to?: string | null): T | undefined {
  const account = row.account ?? to ?? undefined;
  return (account ? sent.get(rowOf({ app: row.app, account })) : undefined) ?? (!row.account ? sent.get(row.app) : undefined);
}
/** The newest record for each account, for the Posted card. */
export function latestByApp(posts: Post[]): Post[] {
  const m = new Map<string, Post>();
  for (const p of [...posts].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) m.set(rowOf(p), p);
  return PAGE_APPS.flatMap((a) => [...m.values()].filter((p) => p.app === a));
}
/**
 * Builds what goes out, from the pack as it is right now. `apps` are row ids (app, or app|account); rows that are off
 * or already sent are left out. `to` names the account a row without one posts to.
 */
export function buildPayload(pack: Pack, opts: {
  reviewId: string; project: string; when: string | null; slot?: boolean; apps: string[]; videoFile: string; test?: boolean; to?: Record<string, string | undefined>;
}): ReviewPayload {
  if (opts.slot && opts.when) throw new Error("Pick a time or the next free slot, not both");
  if (!pack.videoExportId) throw new Error("Pick the pack's video first");
  if (!opts.apps.length) throw new Error("Nothing to send: switch on at least one app that hasn't posted yet");
  if (opts.when && !(Date.parse(opts.when) > Date.now() - 60_000)) throw new Error("Pick a time in the future");
  const cover = pack.covers.find((c) => c.picked)?.path ?? null;
  const posts = opts.apps.map((row) => {
    const a = pack.apps.find((x) => rowOf(x) === row && x.on);
    const app = (a?.app ?? row.split("|")[0]) as PageApp;
    if (!a) throw new Error(`${APP_RULES[app]?.label ?? row} is off or not in the pack`);
    if (!a.text.trim() && !APP_RULES[app].title) throw new Error(`${APP_RULES[app].label} has no ${APP_RULES[app].field.toLowerCase()} yet`);
    const title = pack.titles.find((t) => t.id === a.titleId)?.text;
    if (APP_RULES[app].title && app === "youtube" && !title?.trim()) throw new Error("YouTube needs a title: pick one in its row");
    const notes = pack.blocks.filter((b) => pack.for[b.id]?.includes(app)).map(blockText).filter(Boolean);
    const account = a.account ?? opts.to?.[row];
    const out: PayloadPost = { app, ...(account ? { account } : {}), text: a.text };
    if (title) out.title = title;
    if (a.privacy || APP_RULES[app].privacy) out.privacy = a.privacy ?? APP_RULES[app].privacy![0];
    if (a.aiLabel !== undefined) out.aiLabel = a.aiLabel;
    if (a.extra?.tags) out.tags = a.extra.tags;
    if (a.extra?.link) out.link = a.extra.link;
    if (a.extra?.comment?.trim()) out.comment = a.extra.comment;
    if (notes.length) out.notes = notes;
    const rowCover = (a.coverId && pack.covers.find((c) => c.id === a.coverId)?.path) || cover;
    if (rowCover) out.cover = rowCover;
    const set: Record<string, Value> = {};
    for (const f of allFields(app)) {
      if (["text", "titleId", "coverId", "privacy", "aiLabel"].includes(f.key) || f.key.startsWith("extra.")) continue;
      const v = valueOf(a, f);
      if (v !== undefined) set[f.key] = v;
    }
    if (Object.keys(set).length) out.set = set;
    return out;
  });
  return { reviewId: opts.reviewId, ...(opts.test ? { test: true as const } : {}), project: opts.project, when: opts.when, ...(opts.slot ? { slot: true as const } : {}), video: { exportId: pack.videoExportId, file: opts.videoFile }, cover, posts };
}

export function validPost(p: any): Post {
  if (!p || !ID.test(p.id) || !PAGE_APPS.includes(p.app) || !ID.test(p.reviewId) || !ID.test(p.exportId)) throw new Error("Invalid post record");
  if (typeof p.status !== "string" || !SENDER_KINDS.includes(p.senderKind) || !["user", "agent"].includes(p.by)) throw new Error("Invalid post record");
  if (p.account !== undefined && (typeof p.account !== "string" || !p.account || p.account.length > 300)) throw new Error("Invalid post record");
  return p;
}
/** A record as read from posts.nami.json: cancelled comes back from its stored form; a status from a newer version reads as unknown. */
export function readPost(raw: any): Post {
  // A post a retired service scheduled stays as history: read as Your own API, written back as it was.
  const retired = typeof raw?.senderKind === "string" && !SENDER_KINDS.includes(raw.senderKind) && /^[a-z][a-z0-9-]{0,39}$/.test(raw.senderKind) ? raw.senderKind : undefined;
  const p = validPost({ ...raw, ...(retired ? { senderKind: "custom", storedSender: retired } : {}) });
  const { cancelled, ...rest } = p as Post & { cancelled?: boolean };
  if (cancelled === true && rest.status === "failed") return { ...rest, status: "cancelled" };
  if (!POST_STATUSES.includes(rest.status)) return { ...rest, status: "unknown", storedStatus: String(rest.status) };
  return rest;
}
/** A record as written to posts.nami.json, in a form every NamiCut version reads. */
export function storedPost(p: Post): Record<string, unknown> {
  const { storedStatus, storedSender, ...kept } = p;
  const rest: Post = storedSender ? { ...kept, senderKind: storedSender as SenderKindAll } : kept;
  if (rest.status === "cancelled") return { ...rest, status: "failed", cancelled: true, error: rest.error || "Unscheduled in NamiCut." };
  if (storedStatus && rest.status === "unknown") return { ...rest, status: storedStatus };
  return STORED_STATUSES.includes(rest.status) ? rest : { ...rest, status: "unknown" };
}
export type RecordInput = { app: PageApp; account?: string; status: PostStatus; externalId?: string; scheduleId?: string; url?: string; error?: string; scheduledAt?: string; confirmedTime?: true };
/** apps: the send's rows (app, or app|account). */
export type ReviewRef = { id: string; packVersion: number; exportId: string; apps: string[]; again: boolean; senderKind: SenderKindAll; senderName?: string; senderId?: string; by: "user" | "agent"; agent?: string; batch?: string };
