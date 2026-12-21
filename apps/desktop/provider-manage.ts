/**
 * The connection contract: what each kind of connection can do, and, for Blotato and Upload-Post, the calls that
 * list, move, edit and cancel a post they already scheduled. The screen and the agent tools ask this file, never the kind.
 * API facts checked against both services' docs on 2026-12-21:
 * - Blotato: GET /v2/schedules (cursor, limit ≤ 50, future posts only), GET/PATCH/DELETE /v2/schedules/:id.
 *   PATCH { patch: { scheduledTime?, draft? } } → 204; draft is the WHOLE post (no partial update). DELETE → 204.
 *   The schedule id is not returned by POST /v2/posts: it is found in GET /v2/schedules (draft.accountId + platform + time + text).
 * - Upload-Post: GET /api/uploadposts/schedule (profile_username, from, to, limit, offset), GET/PATCH/DELETE
 *   /api/uploadposts/schedule/<job_id>. PATCH takes scheduled_date (+ timezone), title, caption, platform_content, fields;
 *   not media, profile or platforms. 409 scheduled_post_in_progress within 60 s of publishing. One job covers every app.
 */
import { APP_NAMES, type PageApp } from "../../packages/project-core/page";
import type { Manage } from "../../packages/project-core/post-queue";
import type { ReviewPayload, SenderKindAll } from "../../packages/project-core/posts";
import { PROVIDER_APPS, PROVIDER_NAME, blotatoBody, call, httpError, providerBase, said, targetFor, uploadPostFields, type ProviderKind, type ProviderSender } from "./providers";

export type Capability = "accounts" | "send" | "schedule" | "status" | "move" | "edit" | "cancel" | "list";
const ALL: Capability[] = ["accounts", "send", "schedule", "status", "move", "edit", "cancel", "list"];
/** Webhook and Your own API get the time as a payload field and nothing after; by hand and agent posts nothing at all. */
const CONTRACT: Record<SenderKindAll, Capability[]> = {
  blotato: ALL, "upload-post": ALL, webhook: ["send", "schedule"], custom: ["send", "schedule"], manual: [], agent: [],
};
export const can = (kind: SenderKindAll | undefined, c: Capability) => !!kind && (CONTRACT[kind] ?? []).includes(c);
export const manageOf = (kind: SenderKindAll | undefined): Manage => ({ move: can(kind, "move"), edit: can(kind, "edit"), cancel: can(kind, "cancel") });
export const managed = (kind: SenderKindAll | undefined): kind is ProviderKind => can(kind, "list");

/** One post scheduled at the service. app/accountId/text: Blotato only (one schedule per app). externalId: Upload-Post. */
export type Scheduled = { id: string; at: string; app?: PageApp; accountId?: string; text?: string; externalId?: string | null };
/** One change at the service: which schedule ids went through, and the first refusal in plain words. */
export type ManageResult = { done: string[]; error?: string; status?: number };
type Opts = { base?: string };

const headers = (kind: ProviderKind, key: string, json = false): Record<string, string> => ({
  ...(kind === "blotato" ? { "blotato-api-key": key } : { authorization: `Apikey ${key}` }),
  ...(json ? { "content-type": "application/json" } : {}),
});
const appOf = (platform: unknown): PageApp | undefined => (platform === "twitter" ? "x" : PROVIDER_APPS.find((a) => a === platform));

/** A refusal in plain words. 409 / 404 / 400 / 422 carry the service's own reason. */
export function manageError(kind: ProviderKind, status: number, body: any, text: string): string {
  const p = PROVIDER_NAME[kind];
  const msg = said(body, text);
  if (status === 409 || body?.error_code === "scheduled_post_in_progress") return `${p} is already posting it (or it goes out within a minute), so it can't be changed any more.`;
  if (status === 404) return `${p} no longer has this scheduled post. It may have gone out or been removed there.`;
  if (status === 400 || status === 422) return `${p} refused the change${msg ? `: ${msg}` : ""}.`;
  return httpError(kind, status, body, text);
}

/** Every post the connection has scheduled (all pages). Throws when any page fails, so a sync never acts on half a list. */
export async function listScheduled(kind: ProviderKind, key: string, profiles: string[] = [], opts: Opts = {}): Promise<Scheduled[]> {
  const base = opts.base ?? providerBase(kind);
  const out: Scheduled[] = [];
  if (kind === "upload-post") {
    // One list per profile the connection posts through.
    for (const profile of profiles.length ? profiles : [""]) {
      const q = profile ? `?profile_username=${encodeURIComponent(profile)}` : "";
      const r = await call(`${base}/uploadposts/schedule${q}`, { headers: headers(kind, key) }, 30_000);
      if (!r.res.ok) throw new Error(httpError(kind, r.res.status, r.body, r.text));
      if (!Array.isArray(r.body?.scheduled_posts)) throw new Error("Upload-Post sent a list NamiCut doesn't understand.");
      for (const x of r.body.scheduled_posts) if (x?.job_id && x.scheduled_date && !out.some((y) => y.id === String(x.job_id))) out.push({ id: String(x.job_id), at: new Date(x.scheduled_date).toISOString(), externalId: x.external_id ?? null });
    }
    return out;
  }
  let cursor = "";
  for (let page = 0; page < 40; page++) {
    const r = await call(`${base}/schedules?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, { headers: headers(kind, key) }, 30_000);
    if (!r.res.ok) throw new Error(httpError(kind, r.res.status, r.body, r.text));
    if (!Array.isArray(r.body?.items)) throw new Error("Blotato sent a list NamiCut doesn't understand.");
    for (const x of r.body.items) if (x?.id && x.scheduledAt)
      out.push({ id: String(x.id), at: new Date(x.scheduledAt).toISOString(), app: appOf(x.draft?.content?.platform ?? x.draft?.target?.targetType),
        accountId: x.draft?.accountId != null ? String(x.draft.accountId) : x.account?.id != null ? String(x.account.id) : undefined, text: typeof x.draft?.content?.text === "string" ? x.draft.content.text : undefined });
    cursor = typeof r.body.cursor === "string" ? r.body.cursor : "";
    if (!cursor) return out;
  }
  throw new Error("Blotato's schedule list was too long to read.");
}

/**
 * Blotato: finds each post's schedule id in the list (same account, platform and time; same text when known), in the
 * order asked. Only a single match counts: two look-alike posts stay unresolved rather than risk changing the wrong one.
 */
export function matchBlotato(list: Scheduled[], want: { app: PageApp; accountId: string; at: string; text?: string }[], taken = new Set<string>()): (string | undefined)[] {
  return want.map((w) => {
    const hits = list.filter((x) => !taken.has(x.id) && x.app === w.app && x.accountId === w.accountId && Date.parse(x.at) === Date.parse(w.at) && (w.text === undefined || x.text === undefined || x.text === w.text));
    if (hits.length !== 1) return undefined;
    taken.add(hits[0].id);
    return hits[0].id;
  });
}

const path = (kind: ProviderKind, id: string) => (kind === "blotato" ? `/schedules/${encodeURIComponent(id)}` : `/uploadposts/schedule/${encodeURIComponent(id)}`);
/** True only when the service itself says this schedule is gone (404). A list can be cut short; asking by id can't. */
export async function goneScheduled(kind: ProviderKind, key: string, id: string, opts: Opts = {}): Promise<boolean> {
  const r = await call((opts.base ?? providerBase(kind)) + path(kind, id), { headers: headers(kind, key) }, 15_000);
  return r.res.status === 404;
}
async function each(kind: ProviderKind, ids: string[], one: (id: string) => Promise<Awaited<ReturnType<typeof call>>>): Promise<ManageResult> {
  const done: string[] = [];
  for (const id of [...new Set(ids)]) {
    let r: Awaited<ReturnType<typeof call>>;
    try { r = await one(id); } catch (e: any) {
      return { done, status: 0, error: e?.name === "AbortError" ? `${PROVIDER_NAME[kind]} didn't answer in time. Nothing else was changed.` : e instanceof Error && !/fetch failed/.test(e.message) ? e.message : `Couldn't reach ${PROVIDER_NAME[kind]}. Check your internet connection.` };
    }
    if (!r.res.ok) return { done, status: r.res.status, error: manageError(kind, r.res.status, r.body, r.text) };
    done.push(id);
  }
  return { done };
}

/** Moves scheduled posts to a new time (ISO, UTC). Upload-Post: one call per job (it holds every app). */
export function moveScheduled(kind: ProviderKind, key: string, ids: string[], when: string, opts: Opts = {}): Promise<ManageResult> {
  const base = opts.base ?? providerBase(kind);
  const at = new Date(when).toISOString();
  const body = kind === "blotato" ? { patch: { scheduledTime: at } } : { scheduled_date: at };
  return each(kind, ids, (id) => call(base + path(kind, id), { method: "PATCH", headers: headers(kind, key, true), body: JSON.stringify(body) }));
}

/** Removes scheduled posts at the service. Cannot be undone there. */
export function cancelScheduled(kind: ProviderKind, key: string, ids: string[], opts: Opts = {}): Promise<ManageResult> {
  const base = opts.base ?? providerBase(kind);
  return each(kind, ids, (id) => call(base + path(kind, id), { method: "DELETE", headers: headers(kind, key) }));
}

/** Upload-Post text fields the PATCH takes (fields: {platform}_title, {platform}_description, privacy, AI labels, first comments). */
const UP_FIXED = new Set(["user", "platform[]", "title", "scheduled_date", "async_upload", "request_id", "external_id", "media_type", "facebook_page_id", "facebook_media_type", "pinterest_board_id", "target_linkedin_page_id", "tags[]"]);
export function uploadPostPatch(s: ProviderSender, payload: ReviewPayload, when?: string) {
  const fields: Record<string, string> = {};
  for (const [k, v] of uploadPostFields(s, payload, payload.posts)) if (!UP_FIXED.has(k)) fields[k] = v;
  return { fields, ...(when ? { scheduled_date: new Date(when).toISOString() } : {}) };
}
/** Blotato: the whole post, rebuilt from the pack with the media the service already has (a draft can't be patched in part). */
export function blotatoDraft(s: ProviderSender, payload: ReviewPayload, item: { app: PageApp; account?: string }, current: any) {
  const app = item.app;
  const p = payload.posts.find((x) => x.app === app && (x.account ?? "") === (item.account ?? "")) ?? payload.posts.find((x) => x.app === app && !item.account);
  if (!p) throw new Error(`${APP_NAMES[app]} isn't in this post`);
  const t = current?.target ?? {};
  const mine = targetFor(s, p);
  const target = { account: String(current?.accountId ?? mine?.account ?? ""), label: "", page: t.pageId ?? t.boardId ?? mine?.page };
  const video = current?.content?.mediaUrls?.[0];
  if (!video) throw new Error("Blotato's copy of this post has no video, so NamiCut can't rebuild it.");
  // The post keeps the account its schedule holds.
  return blotatoBody({ ...s, targets: { ...s.targets, [app]: [target] } }, { ...payload, when: null }, { ...p, account: undefined }, { video, cover: t.coverImageUrl }).post;
}

/**
 * Changes the text (and, when given, the time) of scheduled posts from the pack as it is now.
 * Blotato: one PATCH per app with the whole rebuilt draft. Upload-Post: one PATCH per job with every app's fields.
 */
export async function editScheduled(kind: ProviderKind, s: ProviderSender, key: string, items: { app: PageApp; account?: string; id: string }[], payload: ReviewPayload, when?: string, opts: Opts = {}): Promise<ManageResult> {
  const base = opts.base ?? providerBase(kind);
  if (kind === "upload-post") {
    // One job per profile: each gets the fields of its own accounts.
    const mine = (id: string) => payload.posts.filter((p) => items.some((x) => x.id === id && x.app === p.app && (!x.account || !p.account || x.account === p.account)));
    return each(kind, items.map((x) => x.id), (id) => call(base + path(kind, id), { method: "PATCH", headers: headers(kind, key, true), body: JSON.stringify(uploadPostPatch(s, { ...payload, posts: mine(id) }, when)) }));
  }
  const byId = new Map(items.map((x) => [x.id, x]));
  return each(kind, items.map((x) => x.id), async (id) => {
    const cur = await call(base + path(kind, id), { headers: headers(kind, key) }, 15_000);
    if (!cur.res.ok) return cur;
    const draft = blotatoDraft(s, payload, byId.get(id)!, cur.body?.schedule?.draft);
    return call(base + path(kind, id), { method: "PATCH", headers: headers(kind, key, true), body: JSON.stringify({ patch: { draft, ...(when ? { scheduledTime: new Date(when).toISOString() } : {}) } }) });
  });
}
