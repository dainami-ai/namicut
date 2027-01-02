/**
 * Senders NamiCut runs itself: "Your own API" and "Webhook".
 * Every sender gets the same request (the one fixed contract) and the same safety:
 * keys live encrypted with the Mac keychain, a send only happens after a review was approved in the app,
 * and a send that may have arrived is never sent again by itself.
 */
import { moveFile } from "../../packages/project-core/files";
import { words } from "../../packages/project-core/platform-words";
import { promises as fs, openAsBlob } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../packages/project-core/page";
import type { ReviewPayload, PostStatus } from "../../packages/project-core/posts";
import { accountName, type ConnectionInfo } from "../../packages/project-core/posting";
import { PROVIDERS, PROVIDER_APPS, PROVIDER_NAME, NEEDS_PAGE, connect, providerBase, targetId, type ProviderKind, type Target, type Found } from "./providers";

export type SenderKind = "custom" | "webhook" | ProviderKind;
export const isProvider = (k: unknown): k is ProviderKind => PROVIDERS.includes(k as ProviderKind);
export type AuthKind = "bearer" | "header" | "none";
export type Sender = {
  id: string;
  kind: SenderKind;
  name: string;
  url: string;
  authKind: AuthKind;
  headerName?: string;
  apps: PageApp[];
  /** Blotato: the ticked accounts of each app (account, plus a Facebook or LinkedIn Page or a Pinterest board). */
  targets?: Partial<Record<PageApp, Target[]>>;
  lastTest?: { ok: boolean; status: number; ms: number; at: string };
  /** Blotato said 401/403 to the saved key: it needs its key again (Reconnect). A good check clears it. */
  keyDead?: true;
  /** Blotato account ids its list no longer has (unlinked at Blotato): those rows say Reconnect until a check finds them. */
  gone?: string[];
};
/** A saved sender as Settings → Integrations's channels see it: each app's ticked accounts, by id and name. */
export const connectionInfo = (s: Sender): ConnectionInfo => ({ id: s.id, kind: s.kind, name: s.name, apps: s.apps, ...(s.keyDead ? { keyDead: true } : {}),
  ...(s.targets ? { targets: Object.fromEntries(Object.entries(s.targets).map(([app, list]) => [app, (list ?? []).map((t) => ({ id: targetId(t), label: accountName(t), ...(t.unavailable || s.gone?.includes(t.account) ? { gone: true } : {}) }))])) } : {}) });
/** What the screen and agents may see: never the key. */
export type SenderView = Sender & { hasKey: boolean };
/** Can NamiCut post with it by itself? Blotato needs a key that works; Webhook and Your own API only their address. */
export const connected = (s: SenderView) => !isProvider(s.kind) || (s.hasKey && !s.keyDead);
/** Blotato's answer meaning the key itself is refused (not one account or one post). */
export const keyRefused = (status: number) => status === 401 || status === 403;
/** What an agent is told when it asks NamiCut to post and nothing is connected. */
export const NOT_CONNECTED = "Nothing is connected, so NamiCut can't post or schedule this. Ask the user to connect an account in NamiCut: the Connect accounts window is open there now. Or post it yourself with sender \"agent\".";
/** The same, when the saved Blotato key was refused. */
export const KEY_DEAD = "Blotato refused the saved key, so NamiCut can't post or schedule this. Ask the user to reconnect it in NamiCut: the Connect accounts window is open there now. Or post it yourself with sender \"agent\".";
/** editor_publish_send's when: "now" (or left out), "next" (each account's next free slot) or an ISO time. */
export function sendWhen(v: unknown): { when: string | null; slot?: true } {
  if (v === undefined || v === null || v === "" || v === "now") return { when: null };
  if (v === "next") return { when: null, slot: true };
  if (typeof v !== "string" || !Number.isFinite(Date.parse(v))) throw new Error('when must be "now", "next" (the next free slot) or an ISO time');
  return { when: new Date(v).toISOString() };
}
/** "next" only works where the service has posting slots: anywhere else the null time would post right away. */
export function needSlots(at: { slot?: true }, saved?: { kind: string; name: string }) {
  if (at.slot && saved?.kind !== "blotato") throw new Error(`${saved ? saved.name : "Your own tools"} has no posting slots. Use "now" or an ISO time.`);
}
/** Encrypts keys with the OS keychain (Electron safeStorage in the app; a stand-in in tests). */
export type Vault = { available(): boolean; encrypt(text: string): Buffer; decrypt(data: Buffer): string };
export type AppResult = { app: PageApp; account?: string; status: PostStatus; id?: string; url?: string; error?: string; scheduledAt?: string };
export type SendResult = { ok: boolean; status: number; ms: number; posts: AppResult[]; statusUrl?: string; error?: string };

export const CONTRACT_VERSION = 1;
const TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 15_000;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const HEADER = /^[A-Za-z0-9-]{1,64}$/;

/** https anywhere; plain http only to this Mac (local servers and n8n on localhost). */
export function checkUrl(raw: string) {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error("Send to must be a full web address, like https://example.com/publish"); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) throw new Error(`Use an https:// address (plain http only works for this ${words.computer}, e.g. http://localhost:5678)`);
  if (u.username || u.password) throw new Error("Put the key in Sign in with, not in the address");
  return u.toString();
}
const TEXT_ID = /^[^\u0000-\u001f]{1,200}$/;
/**
 * Blotato: a name, the key (stored apart) and the ticked accounts of each app. Its address is fixed.
 * A sender saved before accounts had one account per app: it reads as a list of one.
 */
function cleanProvider(s: any, name: string): Sender {
  const kind = s.kind as ProviderKind;
  const targets: Partial<Record<PageApp, Target[]>> = {};
  for (const [app, raw] of Object.entries(s.targets ?? {}) as [PageApp, any][]) {
    if (!PROVIDER_APPS.includes(app) || !raw) continue;
    const list: Target[] = [];
    for (const t of Array.isArray(raw) ? raw : [raw]) {
      if (!t || !TEXT_ID.test(String(t.account ?? ""))) throw new Error(`Pick the ${APP_NAMES[app]} account`);
      const page = t.page ? String(t.page) : undefined;
      if (page && !TEXT_ID.test(page)) throw new Error(`Invalid ${APP_NAMES[app]} ${NEEDS_PAGE[app]?.what ?? "page"}`);
      if (!page && NEEDS_PAGE[app]?.required && (s.apps ?? Object.keys(s.targets)).includes(app)) throw new Error(`Pick the ${APP_NAMES[app]} ${NEEDS_PAGE[app]!.what}`);
      const target: Target = { ...(t.unavailable === true ? { unavailable: true } : {}), account: String(t.account), label: String(t.label ?? t.account).slice(0, 120), ...(page ? { page, pageLabel: String(t.pageLabel ?? page).slice(0, 120) } : {}) };
      if (list.some((x) => targetId(x) === targetId(target))) continue;
      list.push(target);
    }
    if (list.length) targets[app] = list;
  }
  const apps = (Array.isArray(s.apps) ? s.apps : Object.keys(targets)).filter((a: PageApp) => targets[a]);
  if (!apps.length) throw new Error(`Pick at least one app ${PROVIDER_NAME[kind]} posts to`);
  return {
    id: ID.test(String(s.id ?? "")) ? s.id : randomUUID(), kind, name, url: "", authKind: "header",
    apps: [...new Set(apps as PageApp[])], targets,
    ...(s.lastTest ? { lastTest: s.lastTest } : {}),
  };
}
export function cleanSender(s: any): Sender {
  if (!s || typeof s !== "object") throw new Error("Invalid sender");
  if (!["custom", "webhook", ...PROVIDERS].includes(s.kind)) throw new Error("Sender type must be Your own API, Webhook or Blotato");
  const name = String(s.name ?? "").trim();
  if (!name || name.length > 60) throw new Error("Give the sender a name (up to 60 characters)");
  if (isProvider(s.kind)) return cleanProvider(s, name);
  if (!["bearer", "header", "none"].includes(s.authKind)) throw new Error("Sign in with must be Bearer token, Custom header or None");
  if (s.authKind === "header" && !HEADER.test(String(s.headerName ?? ""))) throw new Error("Header name must be letters, numbers or -, like X-Api-Key");
  if (!Array.isArray(s.apps) || !s.apps.length || s.apps.some((a: unknown) => !PAGE_APPS.includes(a as PageApp))) throw new Error("Pick at least one app it can post to");
  return {
    id: ID.test(String(s.id ?? "")) ? s.id : randomUUID(),
    kind: s.kind, name, url: checkUrl(String(s.url ?? "")), authKind: s.authKind,
    ...(s.authKind === "header" ? { headerName: s.headerName } : {}),
    apps: [...new Set(s.apps as PageApp[])],
    ...(s.lastTest ? { lastTest: s.lastTest } : {}),
  };
}
/** A saved key only goes where it was saved for: the same service at the same web address (any page of it). */
const sameHome = (a: Sender, b: Pick<Sender, "kind" | "url">) => a.kind === b.kind && (isProvider(a.kind) || new URL(a.url).origin === new URL(b.url).origin);
/** A fingerprint of everything a test proves: where it goes, how it signs in, and the key. */
const fingerprint = (s: Sender, key: string) => createHash("sha256").update(JSON.stringify(isProvider(s.kind) ? [s.kind, providerBase(s.kind), key] : [s.kind, s.url, s.authKind, s.headerName ?? "", key])).digest("hex");

function authHeaders(s: Sender, key: string): Record<string, string> {
  if (s.authKind === "none") return {};
  if (!key) throw new Error("This sender needs a key. Add it in Settings → Integrations.");
  return s.authKind === "bearer" ? { authorization: `Bearer ${key}` } : { [s.headerName!.toLowerCase()]: key };
}
/** Polling reuses the sender's credentials. A bad optional link must leave the delivery result intact. */
function statusUrlFor(sender: Sender, raw: unknown): string | undefined {
  if (typeof raw !== "string") return;
  try {
    const url = checkUrl(raw);
    if (new URL(url).origin === new URL(sender.url).origin) return url;
  } catch {
    return;
  }
}
/** Reads a reply in the contract shape: { posts: [{ app, status, id?, url?, error? }], statusUrl? }. */
export function readReply(body: unknown, apps: PageApp[], sender?: Sender): { posts: AppResult[]; statusUrl?: string } | null {
  if (!body || typeof body !== "object" || !Array.isArray((body as any).posts)) return null;
  const posts: AppResult[] = [];
  for (const p of (body as any).posts) {
    if (!p || !apps.includes(p.app)) continue;
    const status: PostStatus = ["scheduled", "live", "failed", "sent", "sending"].includes(p.status) ? p.status : "unknown";
    const url = typeof p.url === "string" && /^https?:\/\//.test(p.url) ? p.url.slice(0, 2000) : undefined;
    posts.push({
      app: p.app, status,
      ...(p.id !== undefined ? { id: String(p.id).slice(0, 200) } : {}),
      ...(url ? { url } : {}),
      ...(status === "failed" ? { error: String(p.error || "The sender said it failed but gave no reason").slice(0, 500) } : {}),
    });
  }
  const statusUrl = sender && statusUrlFor(sender, (body as any).statusUrl);
  return { posts, ...(statusUrl ? { statusUrl } : {}) };
}
const plain = (status: number, text: string) =>
  status === 401 || status === 403 ? "The sender refused the key (sign-in failed). Check the key in Settings → Integrations."
  : status === 404 ? "Nothing answers at that address (404). Check Send to."
  : status === 413 ? "The video is too big for that sender (413)."
  : status === 429 ? "The sender says too many requests (429). Try again in a minute."
  : status >= 500 ? `The sender had an error (${status}).${text ? " It said: " + text.slice(0, 160) : ""}`
  : `The sender answered ${status}.${text ? " It said: " + text.slice(0, 160) : ""}`;

/** The multipart contract has one cover part, shared by every row in this request. */
export function multipartCover(payload: ReviewPayload) {
  const covers = new Set(payload.posts.map(p => p.cover ?? payload.cover));
  if (covers.size > 1) throw new Error("This connection sends one cover. Choose the same cover for these posts or send them separately.");
  return covers.values().next().value ?? null;
}

/**
 * Sends one approved payload. multipart/form-data: "payload" (JSON), "video" and "cover" (files).
 * A timeout or dropped connection after sending is "unknown", not "failed": it may have posted, so it's never resent by itself.
 */
export async function deliver(s: Sender, key: string, payload: ReviewPayload, files: { video?: string; cover?: string | null }, opts: { timeoutMs?: number } = {}): Promise<SendResult> {
  const cover = multipartCover(payload);
  if (cover !== payload.cover || (files.video && (cover ? !files.cover || path.basename(files.cover) !== path.basename(cover) : files.cover))) {
    throw new Error("The selected cover changed. Review the post again.");
  }
  const r = await deliverApps(s, key, payload, files, opts);
  // A webhook or your own API answers per app (one account each): each result carries its post's account.
  const acct = new Map(payload.posts.map((p) => [p.app, p.account]));
  return { ...r, posts: r.posts.map((p) => (acct.get(p.app) ? { ...p, account: acct.get(p.app) } : p)) };
}
async function deliverApps(s: Sender, key: string, payload: ReviewPayload, files: { video?: string; cover?: string | null }, opts: { timeoutMs?: number }): Promise<SendResult> {
  const apps = payload.posts.map((p) => p.app);
  const form = new FormData();
  form.append("payload", JSON.stringify({ contract: CONTRACT_VERSION, ...payload }));
  if (files.video) form.append("video", await openAsBlob(files.video, { type: "video/mp4" }), payload.video.file);
  if (files.cover) form.append("cover", await openAsBlob(files.cover, { type: files.cover.endsWith(".png") ? "image/png" : "image/jpeg" }), path.basename(files.cover));
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(s.url, { method: "POST", body: form, signal: controller.signal, redirect: "error", headers: { ...authHeaders(s, key), "idempotency-key": payload.reviewId, "user-agent": "NamiCut" } });
  } catch (e: any) {
    clearTimeout(timer);
    const ms = Date.now() - started;
    const refused = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|certificate|bad port/i.test(`${e?.cause?.code ?? ""} ${e?.cause?.message ?? ""} ${e?.message ?? ""}`);
    const error = controller.signal.aborted
      ? `No reply in ${Math.round((opts.timeoutMs ?? TIMEOUT_MS) / 1000)} s. It may or may not have posted: check before sending again.`
      : refused ? `Couldn't reach ${new URL(s.url).host}. Nothing was sent.` : `The connection dropped. It may or may not have posted: check before sending again.`;
    return { ok: false, status: 0, ms, error, posts: apps.map((app) => ({ app, status: refused ? "failed" : "unknown", error })) };
  }
  clearTimeout(timer);
  const ms = Date.now() - started;
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try { body = JSON.parse(text); } catch {}
  if (!res.ok) {
    const error = plain(res.status, text);
    return { ok: false, status: res.status, ms, error, posts: apps.map((app) => ({ app, status: "failed", error })) };
  }
  const reply = readReply(body, apps, s);
  if (s.kind === "webhook") {
    // Webhooks only promise "received": unknown per app, unless the workflow answers in the contract shape.
    const byApp = new Map((reply?.posts ?? []).map((p) => [p.app, p]));
    return { ok: true, status: res.status, ms, ...(reply?.statusUrl ? { statusUrl: reply.statusUrl } : {}), posts: apps.map((app) => byApp.get(app) ?? { app, status: "sent" }) };
  }
  if (!reply) {
    const error = "The sender said OK but its reply wasn't in NamiCut's format ({ posts: [{ app, status }] }), so it's unclear what posted.";
    return { ok: false, status: res.status, ms, error, posts: apps.map((app) => ({ app, status: "unknown", error })) };
  }
  const byApp = new Map(reply.posts.map((p) => [p.app, p]));
  return {
    ok: true, status: res.status, ms, ...(reply.statusUrl ? { statusUrl: reply.statusUrl } : {}),
    posts: apps.map((app) => byApp.get(app) ?? { app, status: "unknown", error: "The sender's reply didn't mention this app." }),
  };
}
/** Asks a sender's statusUrl how its posts are doing (same reply shape). */
export async function checkStatus(s: Sender, key: string, statusUrl: string, apps: PageApp[]): Promise<AppResult[] | null> {
  const url = statusUrlFor(s, statusUrl);
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { ...authHeaders(s, key), "user-agent": "NamiCut" }, signal: controller.signal, redirect: "error" });
    if (!res.ok) return null;
    return readReply(await res.json().catch(() => null), apps)?.posts ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
/** The test request: marked test, no files, one line per app. A real sender must not post it. */
export function testPayload(s: Sender): ReviewPayload {
  return {
    reviewId: "test-" + randomUUID().slice(0, 8), test: true, project: "NamiCut test", when: null,
    video: { exportId: "test", file: "none.mp4" }, cover: null,
    posts: s.apps.map((app) => ({ app, text: "NamiCut test — this is a dry run, don't post it." })),
  };
}

/** Saved senders (publishing.json) and their keys (publishing-secrets.bin, encrypted). Both live in the app's user data. */
export class SenderStore {
  /** Passing tests, by fingerprint (address, sign-in, key): a new sender has no id until it is saved. */
  private passed = new Map<string, { at: number; status: number; ms: number }>();
  /** retired: told the names of saved connections to services NamiCut no longer posts through, once, as they are removed. */
  constructor(private dir: string, private vault: Vault, private send: typeof deliver = deliver, private connectProvider: typeof connect = connect,
    private retired: (names: string[]) => void = () => {}) {}
  private last: Promise<unknown> = Promise.resolve();
  /** One at a time: an address and its key are always read and written together, never half of a change. */
  private alone<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work);
    this.last = run.catch(() => {});
    return run;
  }
  private file = () => path.join(this.dir, "publishing.json");
  private secretsFile = () => path.join(this.dir, "publishing-secrets.bin");
  private async readAll(): Promise<Sender[]> {
    let raw: any[];
    try { raw = JSON.parse(await fs.readFile(this.file(), "utf8")).senders ?? []; }
    catch (e: any) { if (e.code === "ENOENT") return []; throw e; }
    // A connection to a service NamiCut no longer posts through is removed with its key, once, with one notice.
    const gone = raw.filter((s) => s && typeof s === "object" && !["custom", "webhook", ...PROVIDERS].includes(s.kind));
    // keyDead is NamiCut's own note, never taken from the screen: it is kept here and set by markKey.
    const all = raw.filter((s) => !gone.includes(s)).map((s) => ({ ...cleanSender(s), ...(s.keyDead === true && isProvider(s.kind) ? { keyDead: true as const } : {}),
      ...(Array.isArray(s.gone) && s.gone.length && isProvider(s.kind) ? { gone: s.gone.map(String) } : {}) }));
    if (gone.length) {
      const secrets = await this.readSecrets();
      for (const s of gone) delete secrets[s.id];
      await this.write(this.secretsFile(), secrets);
      await this.write(this.file(), { schemaVersion: 1, senders: all });
      this.retired(gone.map((s) => String(s.name || s.kind)));
    }
    return all;
  }
  private async readSecrets(): Promise<Record<string, string>> {
    try { return JSON.parse(await fs.readFile(this.secretsFile(), "utf8")); }
    catch (e: any) { if (e.code === "ENOENT") return {}; throw e; }
  }
  private async write(file: string, data: unknown) {
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = file + "." + randomUUID() + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await moveFile(tmp, file);
  }
  list(): Promise<SenderView[]> {
    return this.alone(async () => {
      const all = await this.readAll(), secrets = await this.readSecrets();
      return all.map((s) => ({ ...s, hasKey: !!secrets[s.id] }));
    });
  }
  async get(idOrName: string): Promise<Sender> {
    const all = await this.alone(() => this.readAll());
    const s = all.find((x) => x.id === idOrName) ?? all.find((x) => x.name.toLowerCase() === String(idOrName).toLowerCase());
    if (!s) throw new Error(`No sender called "${idOrName}". Add it in Settings → Integrations.`);
    return s;
  }
  /** The key, for sending only. Never returned to the screen or agents. */
  async key(id: string): Promise<string> {
    return this.decryptKey((await this.alone(() => this.readSecrets()))[id]);
  }
  private decryptKey(enc?: string): string {
    if (!enc) return "";
    if (!this.vault.available()) throw new Error(`The ${words.keys} isn't available, so the key can't be read.`);
    return this.vault.decrypt(Buffer.from(enc, "base64"));
  }
  /** The saved key for these settings ("" when none is saved or readable). Refused when they point somewhere else. */
  private heldKey(s: Pick<Sender, "id" | "kind" | "url">, all: Sender[], secrets: Record<string, string>): string {
    const before = all.find((x) => x.id === s.id);
    if (!before || !secrets[s.id]) return "";
    if (!sameHome(before, s)) throw new Error("The saved key belongs to another address. Paste the key for this one.");
    try { return this.decryptKey(secrets[s.id]); } catch { return ""; }
  }
  private savedKey(s: Pick<Sender, "id" | "kind" | "url">): Promise<string> {
    return this.alone(async () => this.heldKey(s, await this.readAll(), await this.readSecrets()));
  }
  /** Remembers that Blotato refused this connection's saved key (dead) or took it (not dead). */
  markKey(id: string, dead: boolean) { return this.alone(() => this.noteKey(id, dead)); }
  private async noteKey(id: string, dead: boolean) {
    const all = await this.readAll();
    const s = all.find((x) => x.id === id);
    if (!s || !isProvider(s.kind) || !!s.keyDead === dead) return false;
    await this.write(this.file(), { schemaVersion: 1, senders: all.map((x) => { if (x !== s) return x; const { keyDead: _d, ...rest } = x; return dead ? { ...rest, keyDead: true } : rest; }) });
    return true;
  }
  /** Notes which ticked accounts Blotato's live list (ids) no longer has, and clears the ones it has again. */
  markAccounts(id: string, live: string[]) { return this.alone(() => this.noteAccounts(id, live)); }
  private async noteAccounts(id: string, live: string[]) {
    const all = await this.readAll();
    const s = all.find((x) => x.id === id);
    if (!s || !isProvider(s.kind)) return false;
    const gone = [...new Set(Object.values(s.targets ?? {}).flat().map((t) => t!.account).filter((a) => !live.includes(a)))];
    if (JSON.stringify(gone) === JSON.stringify(s.gone ?? [])) return false;
    await this.write(this.file(), { schemaVersion: 1, senders: all.map((x) => { if (x !== s) return x; const { gone: _g, ...rest } = x; return gone.length ? { ...rest, gone } : rest; }) });
    return true;
  }
  /** Bind a custom destination to the saved endpoint and credentials without putting either in the queue. */
  async destination(sender: Sender) {
    const encrypted = sender.authKind === "none" ? "" : (await this.alone(() => this.readSecrets()))[sender.id] ?? "";
    return { version: fingerprint(sender, encrypted), key: () => this.decryptKey(encrypted) };
  }
  /** Sends the dry run. A pass is remembered for 10 minutes for exactly this address, sign-in and key. */
  async test(raw: unknown, newKey?: string): Promise<SendResult & { sample: string; found?: Found }> {
    if (isProvider((raw as any)?.kind)) {
      // Blotato: check the key and load the accounts. Read only: nothing is posted.
      const r = raw as any;
      const saved = newKey === undefined && ID.test(String(r.id ?? ""));
      const key = newKey ?? (saved ? await this.savedKey({ id: r.id, kind: r.kind, url: "" }) : "");
      if (!key) throw new Error("Paste the key first.");
      const c = await this.connectProvider(r.kind, key);
      if (saved && (c.ok || keyRefused(c.status))) await this.markKey(r.id, !c.ok);
      if (saved && c.ok) await this.markAccounts(r.id, c.accounts.map((a) => a.id));
      if (c.ok) this.passed.set(fingerprint({ kind: r.kind } as Sender, key), { at: Date.now(), status: c.status, ms: c.ms });
      return { ok: c.ok, status: c.status, ms: c.ms, posts: [], ...(c.error ? { error: c.error } : {}), sample: "", found: { accounts: c.accounts } };
    }
    const s = cleanSender(raw);
    const key = newKey ?? (s.authKind === "none" ? "" : await this.savedKey(s));
    if (s.authKind !== "none" && !key) throw new Error("Add the key first.");
    const payload = testPayload(s);
    const r = await this.send(s, key, payload, {}, { timeoutMs: TEST_TIMEOUT_MS });
    // A test passes when the sender answers 2xx and (for Your own API) in the contract shape.
    const ok = r.ok;
    if (ok) this.passed.set(fingerprint(s, key), { at: Date.now(), status: r.status, ms: r.ms });
    return { ...r, ok, sample: JSON.stringify(payload, null, 2) };
  }
  /** Save only after a passing test of the same address, sign-in and key. */
  save(raw: unknown, newKey?: string): Promise<SenderView> { return this.alone(() => this.keep(raw, newKey)); }
  private async keep(raw: unknown, newKey?: string): Promise<SenderView> {
    const s = cleanSender(raw);
    const all = await this.readAll();
    const secrets = await this.readSecrets();
    const before = all.find((x) => x.id === s.id);
    const key = newKey ?? (s.authKind === "none" ? "" : this.heldKey(s, all, secrets));
    if (s.authKind !== "none" && !key) throw new Error("Add the key first.");
    const changed = !before || fingerprint(before, key) !== fingerprint(s, key) || newKey !== undefined;
    const pass = this.passed.get(fingerprint(s, key));
    if (changed && !(pass && Date.now() - pass.at < 10 * 60_000))
      throw new Error("Send a test first. Save works once a test passes with this address and key.");
    if (newKey !== undefined && s.authKind !== "none") {
      if (!this.vault.available()) throw new Error(`The ${words.keys} isn't available, so NamiCut can't store the key safely.`);
      secrets[s.id] = this.vault.encrypt(newKey).toString("base64");
    }
    if (s.authKind === "none") delete secrets[s.id];
    // A new key that passed its check is alive; without one, a dead key stays dead.
    const next = { ...s, ...(newKey === undefined && before?.keyDead ? { keyDead: true as const } : {}), ...(before?.gone && newKey === undefined ? { gone: before.gone } : {}), ...(pass ? { lastTest: { ok: true, status: pass.status, ms: pass.ms, at: new Date(pass.at).toISOString() } } : before?.lastTest ? { lastTest: before.lastTest } : {}) };
    await this.write(this.secretsFile(), secrets);
    // An edited sender keeps its place: the first connection for an app is the one that posts it.
    await this.write(this.file(), { schemaVersion: 1, senders: before ? all.map((x) => (x.id === s.id ? next : x)) : [...all, next] });
    return { ...next, hasKey: !!secrets[s.id] };
  }
  remove(id: string) {
    return this.alone(async () => {
      const all = await this.readAll();
      const secrets = await this.readSecrets();
      delete secrets[id];
      await this.write(this.secretsFile(), secrets);
      await this.write(this.file(), { schemaVersion: 1, senders: all.filter((x) => x.id !== id) });
    });
  }
}
