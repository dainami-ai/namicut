/**
 * The built-in sender: Blotato. It takes the same approved payload as every other sender, maps it to Blotato's API
 * through the field table (post-fields.ts), uploads the video and covers and asks for each app's result while NamiCut is open.
 * API facts checked against https://backend.blotato.com/openapi.json on 2026-12-31.
 * A create request that may have arrived is never sent again by itself: a doubt is recorded as "unknown".
 */
import { openAsBlob, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { APP_NAMES, type PageApp } from "../../packages/project-core/page";
import type { PayloadPost, PostStatus, ReviewPayload } from "../../packages/project-core/posts";
import { blotatoSendsCover, blotatoSendsText, blotatoTarget, sends, type Value } from "../../packages/project-core/post-fields";

export type ProviderKind = "blotato";
export const PROVIDERS: ProviderKind[] = ["blotato"];
export const PROVIDER_NAME: Record<ProviderKind, string> = { blotato: "Blotato" };
/** Where each app's connection is fixed when it expires. */
const RECONNECT: Record<ProviderKind, string> = { blotato: "Blotato → Accounts" };
/** Apps Blotato can post a video to. */
export const PROVIDER_APPS: PageApp[] = ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads", "pinterest", "bluesky", "telegram", "discord", "googlebusiness"];
/** Apps that need a second pick: a Facebook Page, a Pinterest board, a Discord channel, a Google location (LinkedIn Page is optional). */
export const NEEDS_PAGE: Partial<Record<PageApp, { what: string; required: boolean }>> = {
  facebook: { what: "Page", required: true }, pinterest: { what: "Board", required: true }, linkedin: { what: "Page", required: false },
  discord: { what: "Channel", required: true }, googlebusiness: { what: "Location", required: true },
};
/**
 * Where an app's places are listed: Discord channels, Google locations. Only the ones already connected in
 * Blotato (isActive) can be posted to. Discord forum channels are left out: a post there needs a forum title.
 */
const PLACE_LIST: Partial<Record<PageApp, string>> = {
  discord: "/integrations/oauth2/discord/channels", googlebusiness: "/integrations/oauth2/googlebusiness/locations",
};
/** The post.target field each app's place goes in. */
const PLACE_WIRE: Partial<Record<PageApp, string>> = { facebook: "pageId", linkedin: "pageId", pinterest: "boardId", discord: "channelId", googlebusiness: "locationId" };

/** One ticked account in a saved sender. account: Blotato account id; page: a Facebook or LinkedIn Page, or a board. */
export type Target = { unavailable?: true; account: string; label: string; page?: string; pageLabel?: string };
export type ProviderSender = { kind: ProviderKind; name: string; targets: Partial<Record<PageApp, Target[]>>; apps: PageApp[] };
/** A ticked account's id inside its connection: the last part of its channel key. */
export const targetId = (t: Target) => [t.account, t.page].filter(Boolean).join("/");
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
export type ProviderSend = { ok: boolean; status: number; ms: number; posts: ProviderResult[]; error?: string; /** The account ids Blotato listed while sending. */ live?: string[] };
type Opts = { base?: string; timeoutMs?: number; uploadTimeoutMs?: number };

const LIVE_BASE: Record<ProviderKind, string> = { blotato: "https://backend.blotato.com/v2" };
const ENV: Record<ProviderKind, string> = { blotato: "NAMI_BLOTATO_URL" };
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
  // The app refused the file itself ("Failed to upload video to Bluesky: Unauthorized"): reconnecting does not fix that, so its own words show.
  const upload = !code && /\bupload/i.test(raw);
  if (code === "account_reauth_required" || code === "account_permission_denied" || !upload && /invalid_grant|reconnect|re-?auth|expired|revoked|unauthori[sz]ed|not authorized|access token|session has expired/i.test(raw))
    return `${who}'s connection in ${p} has expired or was removed. Reconnect it in ${RECONNECT[kind]}, then press Retry.`;
  if (/account \S+ not found/i.test(raw))
    return `${p} doesn't know that ${who} account any more (its id changes when it's reconnected). Pick it again in Settings → Integrations → ${p}.`;
  if (code === "monthly_limit_reached" || /monthly limit/i.test(raw)) return `${p} says you've used this month's uploads. Nothing was posted to ${who}.`;
  if (code === "daily_cap_reached" || code === "instagram_publishing_limit_reached" || /daily limit/i.test(raw)) return `${p} says ${who} hit its daily posting limit. Try again tomorrow or schedule it.`;
  return `${p}: ${raw || "it failed but gave no reason"}`;
}
export function httpError(kind: ProviderKind, status: number, body: any, text: string): string {
  const p = PROVIDER_NAME[kind];
  const msg = said(body, text);
  if (status === 401) return `${p} refused the key. Paste a working one in Connect accounts.`;
  if (status === 403) return `${p} said no (403)${msg ? `: ${msg}` : ""}. API access needs a paid ${p} plan.`;
  if (status === 429) return msg && /limit/i.test(msg) && !/rate/i.test(msg) ? plainError(kind, null, msg, body?.error_code) : `${p} says too many requests. Try again in a minute.`;
  if (status >= 500) return /not found/i.test(msg) ? plainError(kind, null, msg) : `${p} had an error (${status})${msg ? `: ${msg}` : ""}.`;
  return `${p} refused it (${status})${msg ? `: ${msg}` : ""}.`;
}

/* ---------- Connect: check the key and load the accounts (read only, nothing is posted) ---------- */

/** Discover just the places for this login. A failed lookup never substitutes a different place. */
async function placesFor(base: string, key: string, app: PageApp, account: string, timeout = 15_000) {
  const id = encodeURIComponent(account);
  const route = PLACE_LIST[app] ?? (app === "pinterest" ? "/social/pinterest/boards" : null);
  const url = route ? `${route}?accountId=${id}` : `/users/me/accounts/${id}/subaccounts`;
  const r = await call(base + url, { headers: { "blotato-api-key": key } }, timeout).catch(() => null);
  const items: any[] = r?.res.ok && Array.isArray(r.body?.items) ? r.body.items : [];
  const pages = items.filter(x => x?.id && (!PLACE_LIST[app] || (x.isActive && x.kind !== "forum")))
    .map(x => ({ id: String(x.id), label: app === "discord" ? "#" + String(x.name ?? x.id).replace(/^#/, "") : String(x.name ?? x.id) }));
  return { pages, ...(r?.res.status === 422 ? { expired: true } : {}) };
}

export async function connect(kind: ProviderKind, key: string, opts: Opts = {}): Promise<Found & { ok: boolean; status: number; ms: number; error?: string }> {
  const base = opts.base ?? providerBase(kind);
  const started = Date.now();
  const fail = (status: number, error: string) => ({ ok: false, status, ms: Date.now() - started, error, accounts: [] });
  try {
    const h = { "blotato-api-key": key };
    const r = await call(`${base}/users/me/accounts`, { headers: h }, opts.timeoutMs ?? 15_000);
    if (!r.res.ok) return fail(r.res.status, httpError(kind, r.res.status, r.body, r.text));
    const items: any[] = Array.isArray(r.body?.items) ? r.body.items : [];
    const accounts: FoundAccount[] = [];
    for (const it of items) {
      const app: PageApp | undefined = it?.platform === "twitter" ? "x" : PROVIDER_APPS.find((a) => a === it?.platform);
      if (!app || !it.id) continue;
      const found: FoundAccount = { app, id: String(it.id), label: String(it.fullname || it.username || it.id) + (it.username && it.fullname ? ` (@${it.username})` : ""), handle: it.username ? `@${String(it.username).replace(/^@/, "")}` : String(it.fullname || it.id) };
      if (NEEDS_PAGE[app]) Object.assign(found, await placesFor(base, key, app, found.id, opts.timeoutMs));
      accounts.push(found);
    }
    return { ok: true, status: r.res.status, ms: Date.now() - started, accounts };
  } catch (e: any) {
    return fail(0, (e?.name === "AbortError" ? `${PROVIDER_NAME[kind]} didn't answer in time.` : `Couldn't reach ${PROVIDER_NAME[kind]}.`) + " Check your internet connection.");
  }
}

/* ---------- The request each provider gets (pure: used for sending, the preview and tests) ---------- */

/** Does Blotato post the first comment on this app? (From the field table: elsewhere you post it yourself.) */
export const postsComment = (_kind: ProviderKind, app: PageApp) => sends("blotato", app, "extra.comment");
/** Checks each app has what its provider requires. Returns the reason an app can't be sent, or null. */
export function missing(s: ProviderSender, p: PayloadPost): string | null {
  const t = targetFor(s, p);
  const where = `Settings → Integrations → ${s.name}`;
  if (t?.unavailable) return `The selected ${APP_NAMES[p.app]} destination is unavailable. Choose it again in Integrations.`;
  if (!t) return p.account && s.targets[p.app]?.length ? `That ${APP_NAMES[p.app]} account isn't ticked in ${s.name} any more. Tick it in ${where}.` : `${APP_NAMES[p.app]} isn't set up in ${s.name}. Add it in ${where}.`;
  if (NEEDS_PAGE[p.app]?.required && !t.page) return `${APP_NAMES[p.app]} needs a ${NEEDS_PAGE[p.app]!.what}. Pick one in ${where}.`;
  if (p.app === "youtube" && !p.title?.trim()) return "YouTube needs a title.";
  if (p.app === "youtube" && /[<>]/.test(p.title ?? "")) return "YouTube titles can't contain < or >.";
  return null;
}
/** A row's values by field key, as the payload carries them. */
export const valuesOf = (p: PayloadPost): Record<string, Value | undefined> => ({
  ...p.set, privacy: p.privacy, aiLabel: p.aiLabel, "extra.tags": p.tags, "extra.link": p.link, "extra.comment": p.comment,
});
/**
 * Blotato: one POST /posts per account, its target built from the field table. Scheduling sits at the root, next to
 * post (nested, Blotato would post right away). media.cover: this row's uploaded cover.
 */
export function blotatoBody(s: ProviderSender, payload: ReviewPayload, p: PayloadPost, media: { video: string; cover?: string }) {
  const t = targetFor(s, p)!;
  const platform = p.app === "x" ? "twitter" : p.app;
  const values = valuesOf(p);
  const wire = PLACE_WIRE[p.app];
  const place = wire && (NEEDS_PAGE[p.app]?.required || t.page) ? { [wire]: t.page } : {};
  const target: Record<string, unknown> = { targetType: platform, ...place, ...blotatoTarget(p.app, values, { title: p.title, cover: media.cover }) };
  return {
    post: { accountId: t.account, content: { text: blotatoSendsText(p.app, values) ? p.text : "", mediaUrls: [media.video], platform }, target },
    ...(payload.slot ? { useNextFreeSlot: true } : payload.when ? { scheduledTime: new Date(payload.when).toISOString() } : {}),
  };
}
/** Next free slot: the account's next open posting-slot time at Blotato, or null (no slot set up, or no answer). */
export async function nextSlot(key: string, app: PageApp, t: Target, opts: Opts = {}): Promise<string | null> {
  const base = opts.base ?? providerBase("blotato");
  const body = { platform: app === "x" ? "twitter" : app, accountId: t.account, subaccountId: t.page ?? null };
  const r = await call(`${base}/schedule/slots/next-available`, { method: "POST", headers: { "blotato-api-key": key, "content-type": "application/json" }, body: JSON.stringify(body) }, 15_000).catch(() => null);
  const at = r?.res.ok ? r.body?.slot?.slotTime : undefined;
  return typeof at === "string" && Date.parse(at) ? new Date(at).toISOString() : null;
}
/** The cover a row posts with, inside the project (publish-files/…). Sends from before rows had covers use the pack's. */
export const coverOf = (payload: ReviewPayload, p: PayloadPost) => p.cover ?? payload.cover ?? undefined;
/** "See what NamiCut sends", for a provider. */
export function previewRequest(s: ProviderSender, payload: ReviewPayload): string {
  const posts = payload.posts.filter((p) => s.apps.includes(p.app));
  const bodies = posts.map((p) => JSON.stringify(blotatoBody(s, payload, p, { video: "<uploaded video>", cover: coverOf(payload, p) ? "<uploaded cover>" : undefined }), null, 2)).join("\n\n");
  return `1. POST backend.blotato.com/v2/media/uploads → PUT the mp4${posts.some((p) => coverOf(payload, p)) ? " (and the covers)" : ""}
2. POST /v2/posts, once per account:

${bodies}

3. Then NamiCut asks GET /v2/posts/{id} for each result.`;
}

/* ---------- Send ---------- */

/** video: the mp4; folder: the project, where each row's cover lives; cover: the pack's cover (for sends without a folder). */
export type Files = { video?: string; cover?: string | null; folder?: string };
/** Biggest cover each app takes through Blotato (its API description): YouTube 2 MB, Instagram 8 MB. JPEG or PNG. */
const COVER_MAX: Partial<Record<PageApp, number>> = { youtube: 2e6, instagram: 8e6 };
/**
 * A cover Blotato will take: the file itself when it is a small enough JPEG or PNG, else a JPEG made smaller step by step
 * (in the temp folder; the original is never changed). null when it can't be read.
 */
export async function fitCover(file: string, max: number): Promise<string | null> {
  try {
    const size = (await fs.stat(file)).size;
    if (size <= max && /\.(jpe?g|png)$/i.test(file)) return file;
    const sharp = (await import("sharp")).default;
    const out = path.join(os.tmpdir(), `namicut-cover-${createHash("sha1").update(`${file}|${size}|${max}`).digest("hex").slice(0, 16)}.jpg`);
    for (const [edge, quality] of [[1920, 90], [1280, 85], [1280, 70], [960, 60], [640, 50]] as const) {
      const buf = await sharp(file).rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#000" }).jpeg({ quality }).toBuffer();
      if (buf.length <= max) { await fs.writeFile(out, buf); return out; }
    }
    return null;
  } catch { return null; }
}

/** The cover file on this Mac for a row. */
function coverFile(payload: ReviewPayload, p: PayloadPost, files: Files): string | null {
  const rel = coverOf(payload, p);
  if (!rel) return null;
  if (files.folder) return path.join(files.folder, rel);
  return rel === payload.cover ? files.cover ?? null : null;
}
const contentType = (file: string) => (/\.png$/i.test(file) ? "image/png" : /\.jpe?g$/i.test(file) ? "image/jpeg" : "video/mp4");
/**
 * Sends one approved review with a provider. Apps missing a required field fail first, with the reason, and aren't sent.
 * Returns one result per app: scheduled, sending (NamiCut keeps asking), live, failed (nothing posted) or unknown (it may have posted).
 */
export async function deliverProvider(s: ProviderSender, key: string, payload: ReviewPayload, files: Files, opts: Opts = {}): Promise<ProviderSend> {
  if (!key) throw new Error(`${s.name} has no key. Add it in Settings → Integrations.`);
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
  return sendBlotato(s, key, payload, ready, files, base, opts, result, done);
}

const confirmedTime = (raw: unknown) => typeof raw === "string" && Number.isFinite(Date.parse(raw)) ? new Date(raw).toISOString() : undefined;

type Result = (p: PayloadPost, r: Omit<ProviderResult, "app" | "account">) => void;
async function sendBlotato(s: ProviderSender, key: string, payload: ReviewPayload, ready: PayloadPost[], files: Files, base: string, opts: Opts,
  result: Result, done: (status: number, error?: string) => ProviderSend): Promise<ProviderSend> {
  const h = { "blotato-api-key": key, "content-type": "application/json" };
  let live: string[] | undefined;
  const failAll = (status: number, error: string) => { for (const p of ready) result(p, { status: "failed", error }); return { ...done(status, error), live }; };
  // Blotato account ids change when an account is reconnected: check them first, so a stale one fails in plain words, not mid-send.
  try {
    const acc = await call(`${base}/users/me/accounts`, { headers: h }, 15_000);
    if (!acc.res.ok) return failAll(acc.res.status, httpError(s.kind, acc.res.status, acc.body, acc.text) + " Nothing was posted.");
    if (!Array.isArray(acc.body?.items)) return failAll(0, "Could not verify the accounts. Nothing was posted.");
    const ids = new Set<string>(acc.body.items.map((x: any) => String(x.id)));
    live = [...ids];
    const places = new Map<string, Set<string>>();
    for (const p of [...ready]) {
      const t = targetFor(s, p)!;
      let error = "";
      if (!acc.body.items.some((a: any) => String(a.id) === t.account && (!a.platform || a.platform === p.app || (p.app === "x" && a.platform === "twitter")))) {
        error = plainError(s.kind, p.app, `Account ${t.account} not found`);
      } else if (t.page) {
        const k = p.app + ":" + t.account;
        if (!places.has(k)) places.set(k, new Set((await placesFor(base, key, p.app, t.account, opts.timeoutMs)).pages.map(x => x.id)));
        if (!places.get(k)!.has(t.page)) error = `Couldn't verify the selected ${APP_NAMES[p.app]} destination. Check Integrations and try again.`;
      }
      if (error) {
        result(p, { status: "failed", error: error + " Nothing was posted to this destination." });
        ready.splice(ready.indexOf(p), 1);
      }
    }
  } catch (e: any) {
    return failAll(0, "Couldn't reach Blotato. Nothing was sent.");
  }
  if (!ready.length) return { ...done(0, "Nothing could be sent: see each app."), live };
  // 1. Upload the video, and each row's cover where the table sends one (YouTube thumbnail, Instagram cover).
  const upload = async (file: string, name: string) => {
    const slot = await call(`${base}/media/uploads`, { method: "POST", headers: h, body: JSON.stringify({ filename: name }) });
    if (!slot.res.ok) throw new Error(httpError(s.kind, slot.res.status, slot.body, slot.text));
    const put = await fetch(safeUploadUrl(slot.body?.presignedUrl), { method: "PUT", body: await openAsBlob(file, { type: contentType(file) }), headers: { "content-type": contentType(file) }, signal: AbortSignal.timeout(opts.uploadTimeoutMs ?? UPLOAD_TIMEOUT) });
    if (!put.ok) throw new Error(`Blotato didn't take the file (upload ${put.status}).`);
    return safeUploadUrl(slot.body?.publicUrl);
  };
  let video: string;
  const covers = new Map<PayloadPost, string>();
  try {
    video = await upload(files.video!, `namicut-${payload.reviewId.slice(0, 12)}${path.extname(payload.video.file) || ".mp4"}`);
    const seen = new Map<string, string | undefined>();
    for (const p of [...ready]) {
      const file = coverFile(payload, p, files), max = COVER_MAX[p.app];
      if (!coverOf(payload, p) || !max || !blotatoSendsCover(p.app, valuesOf(p))) continue; // a hidden cover is never uploaded
      const k = `${file}|${max}`;
      if (!seen.has(k)) {
        const fit = file && await fitCover(file, max);
        seen.set(k, fit ? await upload(fit, `namicut-${payload.reviewId.slice(0, 12)}-cover-${seen.size + 1}${path.extname(fit)}`).catch(() => undefined) : undefined);
      }
      const url = seen.get(k);
      if (url) covers.set(p, url);
      else {
        result(p, { status: "failed", error: `Couldn’t upload the ${APP_NAMES[p.app]} cover. This post wasn’t sent. Check the image and retry.` });
        ready.splice(ready.indexOf(p), 1);
      }
    }
  } catch (e: any) {
    return failAll(0, `${e?.name === "TimeoutError" ? "The video upload to Blotato took too long." : e?.message ?? "The video upload to Blotato failed."} Nothing was posted.`);
  }
  if (!ready.length) return { ...done(0, "Check the selected covers and try again."), live };
  // 2. One post per account. Each is sent once: a doubt after sending is "unknown", never a second try.
  let last = 201;
  for (const p of ready) {
    // The preview can be taken by another post. Only a provider response confirms a slot.
    let r: Awaited<ReturnType<typeof call>>;
    try {
      r = await call(`${base}/posts`, { method: "POST", headers: h, body: JSON.stringify(blotatoBody(s, payload, p, { video, cover: covers.get(p) })) }, opts.timeoutMs ?? TIMEOUT);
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
    const at = confirmedTime(r.body?.scheduledTime) ?? payload.when;
    result(p, { status: payload.when || payload.slot || r.body?.scheduledTime ? "scheduled" : "sending", id: String(id), ...(at ? { scheduledAt: at } : {}) });
  }
  return { ...done(last), live };
}

/* ---------- Status ---------- */

/** Asks the provider how each tracked app is doing. null for an app = couldn't tell this time (ask again later). */
export async function pollProvider(kind: ProviderKind, key: string, items: { app: PageApp; account?: string; id: string }[], opts: Opts = {}): Promise<ProviderResult[]> {
  const base = opts.base ?? providerBase(kind);
  const out: ProviderResult[] = [];
  for (const it of items) {
    const r = await call(`${base}/posts/${encodeURIComponent(it.id)}`, { headers: { "blotato-api-key": key } }, 15_000).catch(() => null);
    if (!r || !r.res.ok) continue;
    const st = r.body?.status;
    const a = it.account ? { account: it.account } : {};
    if (st === "published") out.push({ app: it.app, ...a, status: "live", id: it.id, ...(typeof r.body.publicUrl === "string" && /^https?:\/\//.test(r.body.publicUrl) ? { url: r.body.publicUrl } : {}) });
    else if (st === "failed") out.push({ app: it.app, ...a, status: "failed", id: it.id, error: plainError(kind, it.app, String(r.body?.errorMessage ?? "")) });
    else if (st === "scheduled") {
      const scheduledAt = confirmedTime(r.body.scheduledTime);
      out.push({ app: it.app, ...a, status: "scheduled", id: it.id, ...(scheduledAt ? { scheduledAt } : {}) });
    } else out.push({ app: it.app, ...a, status: "sending", id: it.id });
  }
  return out;
}
/**
 * When to ask next, from the open records: soon while sending (Blotato asks for ≥10 s), just after a scheduled time,
 * and not at all once every app is live or failed. Gives up after a day; reopening the Post tab asks again.
 */
export function nextCheck(open: { status: PostStatus; scheduledAt?: string }[], age: number, now = Date.now()): number | null {
  if (!open.length || age > 24 * 3600e3) return null;
  const sending = open.some((p) => p.status === "sending" || (p.status === "scheduled" && !p.scheduledAt));
  const waitFor = open.filter((p) => p.status === "scheduled" && p.scheduledAt).map((p) => Date.parse(p.scheduledAt!) - now);
  const sendingDelay = age < 10 * 60e3 ? 15_000 : age < 3600e3 ? 60_000 : 600_000;
  if (sending) return sendingDelay;
  if (waitFor.length) {
    const soonest = Math.min(...waitFor);
    return soonest > 0 ? Math.min(soonest + 30_000, 6 * 3600e3) : (-soonest < 3600e3 ? 60_000 : 600_000);
  }
  return open.some((p) => p.status === "scheduled") ? 600_000 : null;
}
