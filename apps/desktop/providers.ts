/**
 * Built-in senders: Upload-Post and Blotato. They take the same approved payload as every other sender,
 * map it to the provider's own API, upload the video their way and ask for each app's result while NamiCut is open.
 * API facts were checked against both providers' live docs on 2026-11-26.
 * A create request that may have arrived is never sent again by itself: a doubt is recorded as "unknown".
 */
import { openAsBlob, promises as fs } from "node:fs";
import path from "node:path";
import { APP_NAMES, type PageApp } from "../../packages/project-core/page";
import type { PayloadPost, PostStatus, ReviewPayload } from "../../packages/project-core/posts";

export type ProviderKind = "upload-post" | "blotato";
export const PROVIDERS: ProviderKind[] = ["upload-post", "blotato"];
export const PROVIDER_NAME: Record<ProviderKind, string> = { "upload-post": "Upload-Post", blotato: "Blotato" };
/** Where each app's connection is fixed when it expires. */
const RECONNECT: Record<ProviderKind, string> = { "upload-post": "Upload-Post → Manage Users", blotato: "Blotato → Accounts" };
/** Apps each provider can post a video to (both cover all eight). */
export const PROVIDER_APPS: PageApp[] = ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads", "pinterest"];
/** Apps that need a second pick: a Facebook Page or a Pinterest board (LinkedIn Page is optional). */
export const NEEDS_PAGE: Partial<Record<PageApp, { what: string; required: boolean }>> = {
  facebook: { what: "Page", required: true }, pinterest: { what: "Board", required: true }, linkedin: { what: "Page", required: false },
};

/**
 * One ticked account in a saved sender. account: Blotato account id (Upload-Post: the connected account's name, display
 * only); profile: the Upload-Post profile that holds it (one account per app in each); page: a Facebook Page or board.
 */
export type Target = { account: string; label: string; page?: string; pageLabel?: string; profile?: string };
export type ProviderSender = { kind: ProviderKind; name: string; targets: Partial<Record<PageApp, Target[]>>; apps: PageApp[] };
/** A ticked account's id inside its connection: the last part of its channel key. */
export const targetId = (t: Target) => [t.profile, t.account, t.page].filter(Boolean).join("/");
/**
 * The account a post goes to: the one its channel key names (connection:app:id), or the app's first ticked account
 * for a post without one. undefined: that account isn't ticked in this connection any more.
 */
export function targetFor(s: { targets: Partial<Record<PageApp, Target[]>> }, p: { app: PageApp; account?: string }): Target | undefined {
  const list = s.targets[p.app] ?? [];
  const id = p.account?.split(":").slice(2).join(":");
  return id ? list.find((t) => targetId(t) === id) : list[0];
}
/** A post's place in one send's results: app plus account. */
const slot = (p: { app: PageApp; account?: string }) => `${p.app}|${p.account ?? ""}`;
export type FoundAccount = { app: PageApp; id: string; label: string; handle?: string; profile?: string; expired?: boolean; pages?: { id: string; label: string }[] };
export type Found = { profiles?: { id: string; label: string }[]; accounts: FoundAccount[] };
export type ProviderResult = { app: PageApp; account?: string; status: PostStatus; id?: string; url?: string; error?: string; scheduledAt?: string };
export type ProviderSend = { ok: boolean; status: number; ms: number; posts: ProviderResult[]; error?: string };
type Opts = { base?: string; timeoutMs?: number; uploadTimeoutMs?: number };

const LIVE_BASE: Record<ProviderKind, string> = { "upload-post": "https://api.upload-post.com/api", blotato: "https://backend.blotato.com/v2" };
const ENV: Record<ProviderKind, string> = { "upload-post": "NAMI_UPLOAD_POST_URL", blotato: "NAMI_BLOTATO_URL" };
const isLocal = (u: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
/** The API address. Tests and local mocks may point it at this Mac only; anything else uses the real service. */
export function providerBase(kind: ProviderKind, override = process.env[ENV[kind]]): string {
  if (override) {
    const u = new URL(override);
    if (u.protocol === "http:" && isLocal(u)) return override.replace(/\/$/, "");
  }
  return LIVE_BASE[kind];
}
/** Blotato hands out upload addresses on its own storage; only https (or this Mac, for mocks) is accepted. */
const safeUploadUrl = (raw: unknown) => {
  const u = new URL(String(raw));
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLocal(u))) throw new Error("Blotato gave an upload address that isn't https");
  return u.toString();
};

const TIMEOUT = 60_000;
const UPLOAD_TIMEOUT = 15 * 60_000;
export async function call(url: string, init: RequestInit, timeoutMs = TIMEOUT) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, redirect: "error", headers: { "user-agent": "NamiCut", ...(init.headers as any) } });
    const text = await res.text().catch(() => "");
    let body: any = null;
    try { body = JSON.parse(text); } catch {}
    return { res, body, text };
  } finally {
    clearTimeout(timer);
  }
}
/** Did the request fail before anything reached the provider? Then nothing was sent and it's safe to say "failed". */
const neverSent = (e: any) => /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|certificate|bad port/i.test(`${e?.cause?.code ?? ""} ${e?.cause?.message ?? ""} ${e?.message ?? ""}`);
const sentence = (t: string) => (/[.!?)]$/.test(t) ? t : t + ".");
export const said = (body: any, text: string) => String(body?.message ?? body?.error ?? body?.errorMessage ?? text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);

/** The provider's error in plain words. Expired or revoked connections say where to reconnect. */
export function plainError(kind: ProviderKind, app: PageApp | null, raw: string, code?: string): string {
  const p = PROVIDER_NAME[kind];
  const who = app ? APP_NAMES[app] : "This app";
  if (code === "account_reauth_required" || code === "account_permission_denied" || /invalid_grant|reconnect|re-?auth|expired|revoked|unauthori[sz]ed|not authorized|access token|session has expired/i.test(raw))
    return `${who}'s connection in ${p} has expired or was removed. Reconnect it in ${RECONNECT[kind]}, then press Retry.`;
  if (/account \S+ not found/i.test(raw))
    return `${p} doesn't know that ${who} account any more (its id changes when it's reconnected). Pick it again in Settings → Posting → ${p}.`;
  if (code === "monthly_limit_reached" || /monthly limit/i.test(raw)) return `${p} says you've used this month's uploads. Nothing was posted to ${who}.`;
  if (code === "daily_cap_reached" || code === "instagram_publishing_limit_reached" || /daily limit/i.test(raw)) return `${p} says ${who} hit its daily posting limit. Try again tomorrow or schedule it.`;
  return `${p}: ${raw || "it failed but gave no reason"}`;
}
export function httpError(kind: ProviderKind, status: number, body: any, text: string): string {
  const p = PROVIDER_NAME[kind];
  const msg = said(body, text);
  if (status === 401) return `${p} refused the key. Check it in Settings → Posting.`;
  if (status === 403) return `${p} said no (403)${msg ? `: ${msg}` : ""}. API access needs a paid ${p} plan.`;
  if (status === 404 && body?.error_code === "profile_not_found") return `${p} has no profile with that name any more. Pick one again in Settings → Posting.`;
  if (status === 429) return msg && /limit/i.test(msg) && !/rate/i.test(msg) ? plainError(kind, null, msg, body?.error_code) : `${p} says too many requests. Try again in a minute.`;
  if (status >= 500) return /not found/i.test(msg) ? plainError(kind, null, msg) : `${p} had an error (${status})${msg ? `: ${msg}` : ""}.`;
  return `${p} refused it (${status})${msg ? `: ${msg}` : ""}.`;
}

/* ---------- Connect: check the key and load the accounts (read only, nothing is posted) ---------- */

export async function connect(kind: ProviderKind, key: string, opts: Opts = {}): Promise<Found & { ok: boolean; status: number; ms: number; error?: string }> {
  const base = opts.base ?? providerBase(kind);
  const started = Date.now();
  const fail = (status: number, error: string) => ({ ok: false, status, ms: Date.now() - started, error, accounts: [] });
  try {
    if (kind === "upload-post") {
      const h = { authorization: `Apikey ${key}` };
      const me = await call(`${base}/uploadposts/me`, { headers: h }, opts.timeoutMs ?? 15_000);
      if (!me.res.ok) return fail(me.res.status, httpError(kind, me.res.status, me.body, me.text));
      const users = await call(`${base}/uploadposts/users`, { headers: h }, opts.timeoutMs ?? 15_000);
      if (!users.res.ok) return fail(users.res.status, httpError(kind, users.res.status, users.body, users.text));
      const profiles: any[] = Array.isArray(users.body?.profiles) ? users.body.profiles : [];
      const accounts: FoundAccount[] = [];
      for (const pr of profiles) {
        for (const app of PROVIDER_APPS) {
          const a = pr?.social_accounts?.[app];
          if (!a || typeof a !== "object") continue;
          const found: FoundAccount = { app, id: String(a.username ?? a.handle ?? app), label: String(a.handle ? `@${String(a.handle).replace(/^@/, "")}` : a.display_name ?? a.username ?? app), profile: String(pr.username), ...(a.reauth_required ? { expired: true } : {}) };
          if (app === "facebook" || app === "pinterest") {
            const r = await call(`${base}/uploadposts/${app === "facebook" ? "facebook/pages" : "pinterest/boards"}?profile=${encodeURIComponent(pr.username)}`, { headers: h }, opts.timeoutMs ?? 15_000).catch(() => null);
            const list: any[] = r?.res.ok ? (app === "facebook" ? r.body?.pages : r.body?.boards) ?? [] : [];
            found.pages = list.filter((x) => x?.id).map((x) => ({ id: String(x.id), label: String(x.name ?? x.id) }));
          }
          accounts.push(found);
        }
      }
      return { ok: true, status: users.res.status, ms: Date.now() - started, profiles: profiles.map((p) => ({ id: String(p.username), label: String(p.display_name || p.username) })), accounts };
    }
    const h = { "blotato-api-key": key };
    const r = await call(`${base}/users/me/accounts`, { headers: h }, opts.timeoutMs ?? 15_000);
    if (!r.res.ok) return fail(r.res.status, httpError(kind, r.res.status, r.body, r.text));
    const items: any[] = Array.isArray(r.body?.items) ? r.body.items : [];
    const accounts: FoundAccount[] = [];
    for (const it of items) {
      const app: PageApp | undefined = it?.platform === "twitter" ? "x" : PROVIDER_APPS.find((a) => a === it?.platform);
      if (!app || !it.id) continue;
      const found: FoundAccount = { app, id: String(it.id), label: String(it.fullname || it.username || it.id) + (it.username && it.fullname ? ` (@${it.username})` : ""), handle: it.username ? `@${String(it.username).replace(/^@/, "")}` : String(it.fullname || it.id) };
      if (app === "facebook" || app === "linkedin") {
        const s = await call(`${base}/users/me/accounts/${encodeURIComponent(it.id)}/subaccounts`, { headers: h }, opts.timeoutMs ?? 15_000).catch(() => null);
        if (s?.res.status === 422) found.expired = true;
        found.pages = (s?.res.ok ? s.body?.items ?? [] : []).filter((x: any) => x?.id).map((x: any) => ({ id: String(x.id), label: String(x.name ?? x.id) }));
      }
      if (app === "pinterest") {
        const b = await call(`${base}/social/pinterest/boards?accountId=${encodeURIComponent(it.id)}`, { headers: h }, opts.timeoutMs ?? 15_000).catch(() => null);
        found.pages = (b?.res.ok ? b.body?.items ?? [] : []).filter((x: any) => x?.id).map((x: any) => ({ id: String(x.id), label: String(x.name ?? x.id) }));
      }
      accounts.push(found);
    }
    return { ok: true, status: r.res.status, ms: Date.now() - started, accounts };
  } catch (e: any) {
    return fail(0, (e?.name === "AbortError" ? `${PROVIDER_NAME[kind]} didn't answer in time.` : `Couldn't reach ${PROVIDER_NAME[kind]}.`) + " Check your internet connection.");
  }
}

/* ---------- The request each provider gets (pure: used for sending, the preview and tests) ---------- */

const YT_PRIVACY: Record<string, string> = { Public: "public", Unlisted: "unlisted", Private: "private" };
const TT_PRIVACY: Record<string, string> = { Public: "PUBLIC_TO_EVERYONE", Friends: "MUTUAL_FOLLOW_FRIENDS", "Only me": "SELF_ONLY" };
/** Apps where each service posts the first comment for you (their docs, 2026-11-30). Elsewhere you post it yourself. */
const COMMENTS: Record<ProviderKind, PageApp[]> = {
  "upload-post": ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads"],
  blotato: ["instagram", "facebook"],
};
export const postsComment = (kind: ProviderKind, app: PageApp) => COMMENTS[kind].includes(app);
/** Checks each app has what its provider requires. Returns the reason an app can't be sent, or null. */
export function missing(s: ProviderSender, p: PayloadPost): string | null {
  const t = targetFor(s, p);
  const where = `Settings → Posting → ${s.name}`;
  if (!t) return p.account && s.targets[p.app]?.length ? `That ${APP_NAMES[p.app]} account isn't ticked in ${s.name} any more. Tick it in ${where}.` : `${APP_NAMES[p.app]} isn't set up in ${s.name}. Add it in ${where}.`;
  if (NEEDS_PAGE[p.app]?.required && !t.page) return `${APP_NAMES[p.app]} needs a ${NEEDS_PAGE[p.app]!.what}. Pick one in ${where}.`;
  if (p.app === "youtube" && !p.title?.trim()) return "YouTube needs a title.";
  if (p.app === "youtube" && /[<>]/.test(p.title ?? "")) return "YouTube titles can't contain < or >.";
  if (s.kind === "upload-post" && !t.profile) return `Pick the Upload-Post profile in ${where}.`;
  return null;
}
/** Upload-Post: one multipart request for every app of one profile. Values only (files are added when sending). */
export function uploadPostFields(s: ProviderSender, payload: ReviewPayload, apps: PayloadPost[]): [string, string][] {
  const f: [string, string][] = [["user", (apps[0] && targetFor(s, apps[0])?.profile) ?? ""]];
  for (const p of apps) f.push(["platform[]", p.app]);
  const first = apps.find((p) => p.title)?.title ?? apps[0]?.text.slice(0, 100) ?? payload.project;
  f.push(["title", first]);
  for (const p of apps) {
    const t = targetFor(s, p);
    switch (p.app) {
      case "youtube":
        f.push(["youtube_title", p.title ?? ""], ["youtube_description", p.text], ["privacyStatus", YT_PRIVACY[p.privacy ?? "Public"] ?? "public"]);
        f.push(["containsSyntheticMedia", String(!!p.aiLabel)]);
        if (p.tags) for (const tag of p.tags.split(",").map((x) => x.trim()).filter(Boolean)) f.push(["tags[]", tag]);
        break;
      case "tiktok":
        f.push(["tiktok_title", p.text], ["privacy_level", TT_PRIVACY[p.privacy ?? "Public"] ?? "PUBLIC_TO_EVERYONE"], ["tiktok_is_ai_generated", String(!!p.aiLabel)]);
        break;
      case "instagram": f.push(["instagram_title", p.text], ["media_type", "REELS"]); if (p.aiLabel !== undefined) f.push(["is_ai_generated", String(!!p.aiLabel)]); break;
      case "facebook": f.push(["facebook_title", p.title ?? ""], ["facebook_description", p.text], ["facebook_page_id", t?.page ?? ""], ["facebook_media_type", "REELS"]); break;
      case "linkedin": f.push(["linkedin_title", p.title ?? ""], ["linkedin_description", p.text]); if (t?.page) f.push(["target_linkedin_page_id", t.page]); break;
      case "x": f.push(["x_title", p.text]); break;
      case "threads": f.push(["threads_title", p.text]); if (p.aiLabel !== undefined) f.push(["threads_is_made_with_ai", String(!!p.aiLabel)]); break;
      case "pinterest":
        f.push(["pinterest_title", p.title ?? ""], ["pinterest_description", p.text], ["pinterest_board_id", t?.page ?? ""]);
        if (p.link) f.push(["pinterest_link", p.link]);
        break;
    }
  }
  for (const p of apps) if (p.comment && postsComment("upload-post", p.app)) f.push([`${p.app}_first_comment`, p.comment]);
  // A time → Upload-Post schedules it (202 + job id). Now → it posts in the background (request id), so a big upload never times out.
  if (payload.when) f.push(["scheduled_date", new Date(payload.when).toISOString()]);
  else f.push(["async_upload", "true"]);
  // One request per profile: the first keeps the review id (so a send from before accounts is still found), the others add the profile.
  const prof = f[0][1], lead = profilesOf(s, payload.posts)[0];
  const rid = !prof || prof === lead ? payload.reviewId : `${payload.reviewId}-${prof}`.slice(0, 120);
  f.push(["request_id", rid], ["external_id", rid]);
  return f;
}
/** Upload-Post profiles of these posts, in order: one request (and job) each. */
export function profilesOf(s: ProviderSender, posts: PayloadPost[]): string[] {
  return [...new Set(posts.map((p) => targetFor(s, p)?.profile ?? ""))];
}
/** Blotato: one POST /posts per account. Scheduling sits at the root, next to post (nested, Blotato would post right away). */
export function blotatoBody(s: ProviderSender, payload: ReviewPayload, p: PayloadPost, media: { video: string; cover?: string }) {
  const t = targetFor(s, p)!;
  const platform = p.app === "x" ? "twitter" : p.app;
  let target: Record<string, unknown> = { targetType: platform };
  switch (p.app) {
    case "youtube": {
      const privacy = YT_PRIVACY[p.privacy ?? "Public"] ?? "public";
      target = { ...target, title: p.title ?? "", privacyStatus: privacy, shouldNotifySubscribers: privacy === "public", isMadeForKids: false, containsSyntheticMedia: !!p.aiLabel };
      break;
    }
    case "tiktok":
      target = { ...target, privacyLevel: TT_PRIVACY[p.privacy ?? "Public"] ?? "PUBLIC_TO_EVERYONE", disabledComments: false, disabledDuet: false, disabledStitch: false, isBrandedContent: false, isYourBrand: false, isAiGenerated: !!p.aiLabel };
      break;
    case "instagram": target = { ...target, mediaType: "reel", shareToFeed: true, ...(media.cover ? { coverImageUrl: media.cover } : {}) }; break;
    case "facebook": target = { ...target, pageId: t.page, mediaType: "reel" }; break;
    case "linkedin": if (t.page) target = { ...target, pageId: t.page }; break;
    case "pinterest": target = { ...target, boardId: t.page, ...(p.title ? { title: p.title } : {}), ...(p.link ? { link: p.link } : {}) }; break;
  }
  if (p.comment && postsComment("blotato", p.app)) target.firstComment = p.comment;
  return {
    post: { accountId: t.account, content: { text: p.text, mediaUrls: [media.video], platform }, target },
    ...(payload.when ? { scheduledTime: new Date(payload.when).toISOString() } : {}),
  };
}
/** "See what NamiCut sends", for a provider. */
export function previewRequest(s: ProviderSender, payload: ReviewPayload): string {
  const posts = payload.posts.filter((p) => s.apps.includes(p.app));
  if (s.kind === "upload-post") {
    const one = (list: PayloadPost[]) => uploadPostFields(s, payload, list).map(([k, v]) => `  ${k} = ${v.length > 70 ? v.slice(0, 70) + "…" : v}`).join("\n");
    const fields = profilesOf(s, posts).map((pr) => one(posts.filter((p) => (targetFor(s, p)?.profile ?? "") === pr))).join("\n\n");
    return `POST api.upload-post.com/api/upload   multipart/form-data${profilesOf(s, posts).length > 1 ? ", once per profile" : ""}
  Authorization: Apikey ••••   Idempotency-Key: the review id
  video = the mp4 file${payload.cover ? "\n  cover_image = the cover (Instagram/Facebook), thumbnail = the cover (YouTube)" : ""}
${fields}

Then NamiCut asks GET /uploadposts/status for each app's result.`;
  }
  const bodies = posts.map((p) => JSON.stringify(blotatoBody(s, payload, p, { video: "<uploaded video>", cover: payload.cover ? "<uploaded cover>" : undefined }), null, 2)).join("\n\n");
  return `1. POST backend.blotato.com/v2/media/uploads → PUT the mp4${payload.cover ? " (and the cover)" : ""}
2. POST /v2/posts, once per account:

${bodies}

3. Then NamiCut asks GET /v2/posts/{id} for each result.`;
}

/* ---------- Send ---------- */

const contentType = (file: string) => (/\.png$/i.test(file) ? "image/png" : /\.jpe?g$/i.test(file) ? "image/jpeg" : "video/mp4");
async function under(file: string | null | undefined, max: number) {
  if (!file) return false;
  try { return (await fs.stat(file)).size <= max; } catch { return false; }
}

/**
 * Sends one approved review with a provider. Apps missing a required field fail first, with the reason, and aren't sent.
 * Returns one result per app: scheduled, sending (NamiCut keeps asking), live, failed (nothing posted) or unknown (it may have posted).
 */
export async function deliverProvider(s: ProviderSender, key: string, payload: ReviewPayload, files: { video?: string; cover?: string | null }, opts: Opts = {}): Promise<ProviderSend> {
  if (!key) throw new Error(`${s.name} has no key. Add it in Settings → Posting.`);
  if (!files.video) throw new Error("The video file is missing");
  const base = opts.base ?? providerBase(s.kind);
  const started = Date.now();
  const out = new Map<string, ProviderResult>();
  const ready: PayloadPost[] = [];
  const result = (p: PayloadPost, r: Omit<ProviderResult, "app" | "account">) => out.set(slot(p), { app: p.app, ...(p.account ? { account: p.account } : {}), ...r });
  for (const p of payload.posts) {
    const why = missing(s, p);
    if (why) result(p, { status: "failed", error: why + " Nothing was posted." });
    else ready.push(p);
  }
  const done = (status: number, error?: string): ProviderSend => {
    const posts = payload.posts.map((p) => out.get(slot(p)) ?? { app: p.app, ...(p.account ? { account: p.account } : {}), status: "unknown" as PostStatus, error: "No result for this app." });
    return { ok: posts.every((p) => p.status !== "failed" && p.status !== "unknown"), status, ms: Date.now() - started, posts, ...(error ? { error } : {}) };
  };
  if (!ready.length) return done(0, "Nothing could be sent: see each app.");
  if (s.kind === "blotato") return sendBlotato(s, key, payload, ready, files, base, opts, result, done);
  // Upload-Post: one upload per profile (a profile holds one account per app).
  let status = 0, error: string | undefined;
  for (const pr of profilesOf(s, ready)) {
    const r = await sendUploadPost(s, key, payload, ready.filter((p) => (targetFor(s, p)?.profile ?? "") === pr), pr, files, base, opts, result);
    status = r.status || status;
    error ??= r.error;
  }
  return done(status, error);
}

type Result = (p: PayloadPost, r: Omit<ProviderResult, "app" | "account">) => void;
const accountName = (value: unknown) => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : "";
async function sendUploadPost(s: ProviderSender, key: string, payload: ReviewPayload, ready: PayloadPost[], profile: string, files: { video?: string; cover?: string | null }, base: string, opts: Opts,
  result: Result): Promise<{ status: number; error?: string }> {
  const h = { authorization: `Apikey ${key}` };
  const done = (status: number, error?: string) => ({ status, ...(error ? { error } : {}) });
  const notSent = (status: number, error: string) => {
    for (const p of ready) result(p, { status: "failed", error });
    return done(status, error);
  };
  // The profile is the upload target. Make sure its current accounts still match the selected accounts.
  try {
    const pr = await call(`${base}/uploadposts/users/${encodeURIComponent(profile)}`, { headers: h }, 15_000);
    if (pr.res.status === 401 || pr.res.status === 404) {
      const error = (pr.res.status === 401 ? httpError(s.kind, 401, pr.body, pr.text) : `Upload-Post has no profile called "${profile}" any more. Pick one again in Settings → Posting → ${s.name}.`) + " Nothing was posted.";
      return notSent(pr.res.status, error);
    }
    const acc = pr.res.ok ? (pr.body?.profile ?? pr.body)?.social_accounts : null;
    if (!acc || typeof acc !== "object") return notSent(pr.res.status, "Couldn't verify the accounts in Upload-Post. Check the connection before retrying.");
    for (const p of [...ready]) {
      const a = acc[p.app];
      const current = accountName(a?.username ?? a?.handle);
      const selected = accountName(targetFor(s, p)?.account);
      const why = !a || typeof a !== "object" ? `${APP_NAMES[p.app]} isn't connected in Upload-Post profile "${profile}" any more. Connect it in Upload-Post → Manage Users, then press Retry.`
        : a.reauth_required ? plainError(s.kind, p.app, "reauth", "account_reauth_required")
        : !selected || current !== selected ? `The ${APP_NAMES[p.app]} account in Upload-Post profile "${profile}" couldn't be matched. Reconnect the account in Settings → Posting before retrying.` : null;
      if (why) { result(p, { status: "failed", error: why }); ready.splice(ready.indexOf(p), 1); }
    }
  } catch { return notSent(0, "Couldn't verify the accounts in Upload-Post. Check the connection before retrying."); }
  if (!ready.length) return done(0, "Nothing could be sent: see each app.");
  const form = new FormData();
  const fields = uploadPostFields(s, payload, ready);
  const rid = fields.find(([k]) => k === "request_id")![1];
  for (const [k, v] of fields) form.append(k, v);
  form.append("video", await openAsBlob(files.video!, { type: "video/mp4" }), payload.video.file);
  const cover = files.cover && /\.jpe?g$/i.test(files.cover) ? files.cover : null;
  if (cover && ready.some((p) => p.app === "instagram" || p.app === "facebook") && (await under(cover, 8e6))) form.append("cover_image", await openAsBlob(cover, { type: "image/jpeg" }), path.basename(cover));
  if (files.cover && ready.some((p) => p.app === "youtube") && (await under(files.cover, 50e6))) form.append("thumbnail", await openAsBlob(files.cover, { type: contentType(files.cover) }), path.basename(files.cover));
  let r: Awaited<ReturnType<typeof call>>;
  try {
    r = await call(`${base}/upload`, { method: "POST", body: form, headers: { ...h, "idempotency-key": rid } }, opts.uploadTimeoutMs ?? UPLOAD_TIMEOUT);
  } catch (e: any) {
    if (neverSent(e)) { for (const p of ready) result(p, { status: "failed", error: "Couldn't reach Upload-Post. Nothing was sent." }); return done(0, "Couldn't reach Upload-Post. Nothing was sent."); }
    // It may be on its way: NamiCut sent our own request id, so it can still ask Upload-Post how it went. Never re-sent by itself.
    const error = payload.when ? "The connection dropped while sending. It may have been scheduled: check Upload-Post before sending again." : "The connection dropped while sending. NamiCut is asking Upload-Post how it went.";
    for (const p of ready) result(p, { status: payload.when ? "unknown" : "sending", id: `req:${rid}`, error });
    return done(0, error);
  }
  const { res, body, text } = r;
  if (!res.ok && res.status !== 202) {
    const error = httpError(s.kind, res.status, body, text) + " Nothing was posted.";
    for (const p of ready) result(p, { status: "failed", error });
    return done(res.status, error);
  }
  if (body?.job_id) {
    const at = body.scheduled_date ? new Date(body.scheduled_date).toISOString() : payload.when ?? undefined;
    for (const p of ready) result(p, { status: "scheduled", id: `job:${body.job_id}`, ...(at ? { scheduledAt: at } : {}) });
    return done(res.status);
  }
  if (body?.results && typeof body.results === "object") {
    for (const p of ready) { const { app: _a, ...x } = readUploadPostResult(p.app, body.results[p.app], `req:${body.request_id ?? rid}`); result(p, x); }
    return done(res.status);
  }
  // Async: accepted, results come later from /uploadposts/status.
  for (const p of ready) result(p, { status: "sending", id: `req:${body?.request_id ?? rid}` });
  return done(res.status);
}
function readUploadPostResult(app: PageApp, x: any, id: string): ProviderResult {
  // Each app's own status decides. `success` is false while a post is still queued, so it never means "failed" alone.
  if (!x) return { app, status: "sending", id };
  if (x.skipped || x.status === "skipped") return { app, status: "failed", id, error: `${APP_NAMES[app]} isn't connected in that Upload-Post profile. Connect it in Upload-Post → Manage Users, then press Retry.` };
  if (["queued", "processing", "retryable", "pending", "in_progress"].includes(x.status)) return { app, status: "sending", id };
  const why = String(x.error_message ?? x.error ?? x.message ?? "");
  if (x.status === "failed" || (x.success === false && (why || x.error_code))) return { app, status: "failed", id, error: plainError("upload-post", app, why, x.error_code) };
  if (x.fallback_to_inbox) return { app, status: "sent", id, error: "TikTok put it in your inbox (drafts) because of a daily limit. Open TikTok to publish it." };
  if (x.success !== true && x.status !== "completed") return { app, status: "sending", id };
  const url = typeof (x.post_url ?? x.url) === "string" && /^https?:\/\//.test(x.post_url ?? x.url) ? (x.post_url ?? x.url) : undefined;
  return { app, status: "live", id, ...(url ? { url } : {}) };
}

async function sendBlotato(s: ProviderSender, key: string, payload: ReviewPayload, ready: PayloadPost[], files: { video?: string; cover?: string | null }, base: string, opts: Opts,
  result: Result, done: (status: number, error?: string) => ProviderSend): Promise<ProviderSend> {
  const h = { "blotato-api-key": key, "content-type": "application/json" };
  const failAll = (status: number, error: string) => { for (const p of ready) result(p, { status: "failed", error }); return done(status, error); };
  // Blotato account ids change when an account is reconnected: check them first, so a stale one fails in plain words, not mid-send.
  try {
    const acc = await call(`${base}/users/me/accounts`, { headers: h }, 15_000);
    if (!acc.res.ok) return failAll(acc.res.status, httpError(s.kind, acc.res.status, acc.body, acc.text) + " Nothing was posted.");
    const ids = new Set((acc.body?.items ?? []).map((x: any) => String(x.id)));
    for (const p of [...ready]) if (!ids.has(targetFor(s, p)!.account)) {
      result(p, { status: "failed", error: plainError(s.kind, p.app, `Account ${targetFor(s, p)!.account} not found`) + " Nothing was posted." });
      ready.splice(ready.indexOf(p), 1);
    }
  } catch (e: any) {
    return failAll(0, "Couldn't reach Blotato. Nothing was sent.");
  }
  if (!ready.length) return done(0, "Nothing could be sent: see each app.");
  // 1. Upload the video (and the cover, for Instagram) to Blotato's storage.
  const upload = async (file: string, name: string) => {
    const slot = await call(`${base}/media/uploads`, { method: "POST", headers: h, body: JSON.stringify({ filename: name }) });
    if (!slot.res.ok) throw new Error(httpError(s.kind, slot.res.status, slot.body, slot.text));
    const put = await fetch(safeUploadUrl(slot.body?.presignedUrl), { method: "PUT", body: await openAsBlob(file, { type: contentType(file) }), headers: { "content-type": contentType(file) }, signal: AbortSignal.timeout(opts.uploadTimeoutMs ?? UPLOAD_TIMEOUT) });
    if (!put.ok) throw new Error(`Blotato didn't take the file (upload ${put.status}).`);
    return String(slot.body.publicUrl);
  };
  let media: { video: string; cover?: string };
  try {
    media = { video: await upload(files.video!, `namicut-${payload.reviewId.slice(0, 12)}${path.extname(payload.video.file) || ".mp4"}`) };
    if (files.cover && ready.some((p) => p.app === "instagram") && (await under(files.cover, 8e6))) media.cover = await upload(files.cover, `namicut-${payload.reviewId.slice(0, 12)}-cover${path.extname(files.cover)}`).catch(() => undefined);
  } catch (e: any) {
    return failAll(0, `${e?.name === "TimeoutError" ? "The video upload to Blotato took too long." : e?.message ?? "The video upload to Blotato failed."} Nothing was posted.`);
  }
  // 2. One post per account. Each is sent once: a doubt after sending is "unknown", never a second try.
  let last = 201;
  for (const p of ready) {
    let r: Awaited<ReturnType<typeof call>>;
    try {
      r = await call(`${base}/posts`, { method: "POST", headers: h, body: JSON.stringify(blotatoBody(s, payload, p, media)) }, opts.timeoutMs ?? TIMEOUT);
    } catch (e: any) {
      result(p, neverSent(e)
        ? { status: "failed", error: "Couldn't reach Blotato. Nothing was sent." }
        : { status: "unknown", error: "The connection dropped after sending. It may have posted: check Blotato → Posts before sending again." });
      continue;
    }
    last = r.res.status;
    if (!r.res.ok) { result(p, { status: "failed", error: sentence(r.res.status === 422 || r.res.status === 400 ? `Blotato refused the ${APP_NAMES[p.app]} post: ${said(r.body, r.text) || "a field was wrong"}` : httpError(s.kind, r.res.status, r.body, r.text)) + " Nothing was posted." }); continue; }
    const id = r.body?.postSubmissionId;
    if (!id) { result(p, { status: "unknown", error: "Blotato said OK but gave no submission id, so NamiCut can't follow it. Check Blotato → Posts." }); continue; }
    const at = r.body?.scheduledTime ? new Date(r.body.scheduledTime).toISOString() : payload.when ?? undefined;
    result(p, { status: payload.when || r.body?.scheduledTime ? "scheduled" : "sending", id: String(id), ...(at && (payload.when || r.body?.scheduledTime) ? { scheduledAt: at } : {}) });
  }
  return done(last);
}

/* ---------- Status ---------- */

/** Asks the provider how each tracked app is doing. null for an app = couldn't tell this time (ask again later). */
export async function pollProvider(kind: ProviderKind, key: string, items: { app: PageApp; account?: string; id: string }[], opts: Opts = {}): Promise<ProviderResult[]> {
  const base = opts.base ?? providerBase(kind);
  const out: ProviderResult[] = [];
  if (kind === "upload-post") {
    // One job or request per profile, holding at most one account per app: its results are by app.
    const byId = new Map<string, PageApp[]>();
    for (const it of items) byId.set(it.id, [...(byId.get(it.id) ?? []), it.app]);
    const acct = (id: string, app: PageApp) => { const a = items.find((x) => x.id === id && x.app === app)?.account; return a ? { account: a } : {}; };
    const push = (id: string, r: ProviderResult) => out.push({ ...r, ...acct(id, r.app) });
    for (const [id, apps] of byId) {
      const [type, raw] = id.split(":");
      if (!raw || (type !== "job" && type !== "req")) continue;
      const r = await call(`${base}/uploadposts/status?${type === "job" ? "job_id" : "request_id"}=${encodeURIComponent(raw)}`, { headers: { authorization: `Apikey ${key}` } }, 15_000).catch(() => null);
      if (!r || !r.res.ok) {
        if (r?.res.status === 404) for (const app of apps) push(id, { app, status: "unknown", id, error: "Upload-Post has no record of this send. Check Upload-Post before sending again." });
        continue;
      }
      const results: any[] = Array.isArray(r.body?.results) ? r.body.results : [];
      for (const app of apps) {
        const x = results.find((y) => y?.platform === app);
        const waiting = type === "job" && ["pending", "queued"].includes(r.body?.status);
        if (x && !(waiting && readUploadPostResult(app, x, id).status === "sending")) push(id, readUploadPostResult(app, x, id));
        else if (r.body?.status === "failed") push(id, { app, status: "failed", id, error: plainError(kind, app, String(r.body?.message ?? "")) });
        else if (type === "job" && (r.body?.status === "pending" || r.body?.status === "queued")) push(id, { app, status: "scheduled", id });
        else push(id, { app, status: "sending", id });
      }
    }
    return out;
  }
  for (const it of items) {
    const r = await call(`${base}/posts/${encodeURIComponent(it.id)}`, { headers: { "blotato-api-key": key } }, 15_000).catch(() => null);
    if (!r || !r.res.ok) continue;
    const st = r.body?.status;
    const a = it.account ? { account: it.account } : {};
    if (st === "published") out.push({ app: it.app, ...a, status: "live", id: it.id, ...(typeof r.body.publicUrl === "string" && /^https?:\/\//.test(r.body.publicUrl) ? { url: r.body.publicUrl } : {}) });
    else if (st === "failed") out.push({ app: it.app, ...a, status: "failed", id: it.id, error: plainError(kind, it.app, String(r.body?.errorMessage ?? "")) });
    else if (st === "scheduled") out.push({ app: it.app, ...a, status: "scheduled", id: it.id, ...(r.body.scheduledTime ? { scheduledAt: new Date(r.body.scheduledTime).toISOString() } : {}) });
    else out.push({ app: it.app, ...a, status: "sending", id: it.id });
  }
  return out;
}
/**
 * When to ask next, from the open records: soon while sending (Blotato asks for ≥10 s), just after a scheduled time,
 * and not at all once every app is live or failed. Gives up after a day; reopening the Post tab asks again.
 */
export function nextCheck(open: { status: PostStatus; scheduledAt?: string }[], age: number, now = Date.now()): number | null {
  if (!open.length || age > 24 * 3600e3) return null;
  const sending = open.some((p) => p.status === "sending");
  const waitFor = open.filter((p) => p.status === "scheduled" && p.scheduledAt).map((p) => Date.parse(p.scheduledAt!) - now);
  const sendingDelay = age < 10 * 60e3 ? 15_000 : age < 3600e3 ? 60_000 : 600_000;
  if (sending) return sendingDelay;
  if (waitFor.length) {
    const soonest = Math.min(...waitFor);
    return soonest > 0 ? Math.min(soonest + 30_000, 6 * 3600e3) : (-soonest < 3600e3 ? 60_000 : 600_000);
  }
  return open.some((p) => p.status === "scheduled") ? 600_000 : null;
}
