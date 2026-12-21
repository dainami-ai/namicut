import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import type { Channel } from "../../../packages/project-core/posting";
import { AppIcon, ServiceLogo } from "./app-logos";
import { Pop, useMenu } from "./layer";
import "./publishing-settings.css";
import "./post-tab.css";

type Kind = "custom" | "webhook" | "upload-post" | "blotato";
type Provider = "upload-post" | "blotato";
type Target = { account: string; label: string; page?: string; pageLabel?: string; profile?: string };
const tid = (t: Target) => [t.profile, t.account, t.page].filter(Boolean).join("/");
/** A saved sender as the screen sees it: no key, only whether one is set. */
export type SenderView = {
  id: string; kind: Kind; name: string; url: string;
  authKind: "bearer" | "header" | "none"; headerName?: string; apps: PageApp[];
  targets?: Partial<Record<PageApp, Target[]>>;
  lastTest?: { ok: boolean; status: number; ms: number; at: string }; hasKey: boolean;
};
type FoundAccount = { app: PageApp; id: string; label: string; profile?: string; expired?: boolean; pages?: { id: string; label: string }[] };
type Found = { profiles?: { id: string; label: string }[]; accounts: FoundAccount[] };
type TestResult = { ok: boolean; status: number; ms: number; error?: string; posts: { app: string; status: string }[]; sample: string; found?: Found };

const KIND: Record<Kind, { title: string; icon: string; blurb: string }> = {
  custom: { title: "Your own API", icon: "{ }", blurb: "Any URL and key. NamiCut sends the pack and files; your server replies per app." },
  webhook: { title: "Webhook", icon: "⚡", blurb: "n8n, Zapier or Make. Same request, no code." },
  "upload-post": { title: "Upload-Post", icon: "U", blurb: "8 apps with one key. NamiCut uploads the video and posts for you." },
  blotato: { title: "Blotato", icon: "B", blurb: "Uses the accounts you connected in Blotato." },
};
const isProvider = (k: unknown): k is Provider => k === "upload-post" || k === "blotato";
/** Where to find the key and where to fix an expired account, per provider. */
/** signUpUrl: where a new user makes an account (NamiCut's partner links). */
const WHERE: Record<Provider, { key: string; reconnect: string; keyUrl: string; accountsUrl: string; signUpUrl: string; note: string }> = {
  "upload-post": {
    key: "Upload-Post → API Keys", reconnect: "Upload-Post → Manage Users",
    keyUrl: "https://app.upload-post.com/api-keys", accountsUrl: "https://app.upload-post.com/manage-users",
    signUpUrl: "https://www.upload-post.com/?linkId=lp_144414&sourceId=dainami-ai&tenantId=upload-post-app",
    note: "Make a profile there and connect your apps to it.",
  },
  blotato: {
    key: "Blotato → Settings → API", reconnect: "Blotato → Accounts",
    keyUrl: "https://my.blotato.com/settings/api", accountsUrl: "https://my.blotato.com/accounts",
    signUpUrl: "https://blotato.com/?ref=dainamiai",
    note: "The API needs a paid Blotato plan. Making a key during the free trial starts the paid plan.",
  },
};
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});
const NEEDS_PAGE: Partial<Record<PageApp, { what: string; required: boolean }>> = { facebook: { what: "Page", required: true }, pinterest: { what: "Board", required: true }, linkedin: { what: "Page", required: false } };
const ms = (n: number) => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Settings → Posting: ask before posting, your channels (one app through one connection) and the connections. */
export function PostingSettings() {
  const [list, setList] = useState<SenderView[]>([]);
  const [posting, setPosting] = useState<{ askBeforePosting: boolean; channels: Channel[] } | null>(null);
  const [editing, setEditing] = useState<Partial<SenderView> | null>(null);
  const add = useMenu();
  const [error, setError] = useState("");
  const fail = (e: unknown) => setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
  const load = () => Promise.all([window.nami.call("publishingList"), window.nami.call("postingRead")])
    .then(([l, p]) => { setList(l); setPosting(p); window.dispatchEvent(new Event("namicut:posting")); }).catch(fail);
  useEffect(() => { void load(); }, []);
  const set = (change: { askBeforePosting?: boolean; channel?: string; on?: boolean }) =>
    void window.nami.call("postingSet", change).then((p) => { setPosting(p); window.dispatchEvent(new Event("namicut:posting")); }).catch(fail);
  const channels = posting?.channels ?? [];
  const start = (k: Kind) => {
    add.close();
    setEditing(isProvider(k) ? { kind: k, authKind: "header", apps: [], name: KIND[k].title, url: "", targets: {} } : { kind: k, authKind: k === "custom" ? "bearer" : "none", apps: ["youtube", "tiktok", "instagram"], name: "", url: "" });
  };
  return (
    <section className="nami-settings-section post-settings">
      <h3>Posting</h3>
      <div className="post-settings-row">
        <span>Ask before posting</span>
        <button className={`nami-settings-switch ${posting?.askBeforePosting !== false ? "on" : ""}`} role="switch" aria-checked={posting?.askBeforePosting !== false}
          aria-label="Ask before posting" disabled={!posting} onClick={() => set({ askBeforePosting: !posting!.askBeforePosting })} />
      </div>
      {channels.length > 0 && (
        <>
          <span className="post-settings-label">Channels</span>
          <div className="post-settings-rows">
            {channels.map((c) => (
              <div className="post-settings-r" key={c.key}>
                <AppIcon app={c.app} />
                <span className="post-settings-name">{APP_NAMES[c.app]}{c.handle ? ` · ${c.handle}` : ""}</span>
                <span className="post-settings-conn">{c.connectionName}</span>
                <button className={`nami-settings-switch ${c.on ? "on" : ""}`} role="switch" aria-checked={c.on} aria-label={`${APP_NAMES[c.app]}${c.handle ? ` · ${c.handle}` : ""} through ${c.connectionName}`}
                  onClick={() => set({ channel: c.key, on: !c.on })} />
              </div>
            ))}
          </div>
        </>
      )}
      {list.length > 0 && (
        <>
          <span className="post-settings-label">Connections</span>
          <div className="post-settings-rows">
            {list.map((s) => {
              const n = channels.filter((c) => c.connectionId === s.id).length;
              return (
                <div className="post-settings-r" key={s.id}>
                  {isProvider(s.kind) ? <ServiceLogo kind={s.kind} /> : <span className={`pub-icon ${s.kind}`}>{KIND[s.kind].icon}</span>}
                  <span className="post-settings-name">{s.name}</span>
                  <span className="post-settings-conn">{n} {isProvider(s.kind) ? `account${n === 1 ? "" : "s"}` : `app${n === 1 ? "" : "s"}`}</span>
                  <button className="post-settings-edit" onClick={() => setEditing(s)}>Edit</button>
                </div>
              );
            })}
          </div>
        </>
      )}
      <div className="post-settings-add" ref={add.anchor}>
        <button aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          Add connection
          <svg className="post-settings-chev" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
        </button>
        <Pop m={add}>
            {(["blotato", "upload-post"] as const).map((k) => <button key={k} role="menuitem" onClick={() => start(k)}><ServiceLogo kind={k} />{KIND[k].title}</button>)}
            <hr />
            {(["webhook", "custom"] as const).map((k) => <button key={k} role="menuitem" onClick={() => start(k)}><span className={`pub-icon ${k}`}>{KIND[k].icon}</span>{KIND[k].title}</button>)}
          </Pop>
      </div>
      {error && <p className="nami-settings-error" role="alert">{error}</p>}
      {editing && (isProvider(editing.kind)
        ? <ProviderSheet key={editing.id ?? editing.kind} start={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />
        : <SenderSheet key={editing.id ?? editing.kind} start={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />)}
    </section>
  );
}

/** Add or edit one sender. Save stays off until a test passes with these exact settings. */
function SenderSheet({ start, onClose, onSaved }: { start: Partial<SenderView>; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<Partial<SenderView>>(start);
  const [key, setKey] = useState<string | undefined>(undefined);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<"" | "test" | "save" | "delete">("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);
  const kind = (s.kind ?? "custom") as "custom" | "webhook";
  const set = (v: Partial<SenderView>) => { setS((x) => ({ ...x, ...v })); setTest(null); };
  const keyed = s.authKind !== "none";
  // Renaming or changing apps keeps the tested address, sign-in and key, so it needs no new test.
  const sameLink = !!start.id && key === undefined && s.url === start.url && s.authKind === start.authKind && (s.headerName ?? "") === (start.headerName ?? "");
  useEffect(() => {
    if (preview && !payload) void window.nami.call("publishingPreview", { apps: s.apps }).then((p: unknown) => setPayload(p ?? "none")).catch(() => setPayload("none"));
  }, [preview]);
  const run = async (what: "test" | "save" | "delete", fn: () => Promise<void>) => {
    setBusy(what); setError("");
    try { await fn(); } catch (e) { setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "")); } finally { setBusy(""); }
  };
  const example = payload && payload !== "none" ? payload : { project: "Claude made me $10K", when: "2026-11-27T09:00:00+08:00", cover: "publish-files/cover-b.jpg", posts: [{ app: "youtube", title: "…", text: "…", privacy: "Public" }, { app: "tiktok", text: "…" }] };
  // Its own window over the whole app, so it never gets cut off by the Settings panel.
  return createPortal(
    <div className="modal-backdrop pub-sheet" role="dialog" aria-modal="true" aria-label={KIND[kind].title}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" && !busy) onClose(); }}>
      <div className="pub-sheet-box">
        <header>
          <h3>{start.id ? `Edit ${start.name}` : `Add ${KIND[kind].title === "Webhook" ? "a webhook" : "“Your own API”"}`}</h3>
          <button className="pub-x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="pub-form">
          <label><span>Name</span><input autoFocus value={s.name ?? ""} maxLength={60} placeholder={kind === "webhook" ? "My n8n" : "My poster"} onChange={(e) => set({ name: e.target.value })} /></label>
          <label><span>Send to</span><input className="mono" value={s.url ?? ""} placeholder={kind === "webhook" ? "https://n8n.example.com/webhook/namicut" : "https://example.com/api/publish"} onChange={(e) => set({ url: e.target.value })} /></label>
          <div className="pub-form-row">
            <span>Sign in with</span>
            <div className="pub-auth">
              <select value={s.authKind ?? "bearer"} onChange={(e) => set({ authKind: e.target.value as SenderView["authKind"] })}>
                <option value="bearer">Bearer token</option>
                <option value="header">Custom header</option>
                <option value="none">None</option>
              </select>
              {s.authKind === "header" && <input className="pub-header" value={s.headerName ?? ""} placeholder="X-Api-Key" onChange={(e) => set({ headerName: e.target.value })} />}
              {keyed && (
                <input type="password" autoComplete="off" value={key ?? ""} placeholder={s.hasKey && key === undefined ? "Key set ✓ — type to replace" : "Paste the key"}
                  onChange={(e) => { setKey(e.target.value); setTest(null); }} />
              )}
            </div>
          </div>
          <div className="pub-form-row">
            <span>Video goes as</span>
            <span className="pub-static">File upload (with the cover image)</span>
          </div>
          <div className="pub-form-row top">
            <span>Can post to</span>
            <div className="pub-apps">
              {PAGE_APPS.map((a) => {
                const on = s.apps?.includes(a);
                return (
                  <button key={a} className={`pub-app ${on ? "on" : ""}`} aria-pressed={on}
                    onClick={() => set({ apps: on ? s.apps!.filter((x) => x !== a) : [...(s.apps ?? []), a] })}>
                    {APP_NAMES[a]}{on ? " ✓" : ""}
                  </button>
                );
              })}
            </div>
          </div>
          <button className="pub-disclosure" aria-expanded={preview} onClick={() => setPreview(!preview)}>
            <span className={`pub-caret ${preview ? "open" : ""}`} aria-hidden="true" />See what NamiCut sends
          </button>
          {preview && (
            <pre className="pub-preview">{`POST ${host(s.url ?? "") || "your address"}   multipart/form-data
  payload = ${JSON.stringify(example, null, 2).replace(/\n/g, "\n  ")}
  video   = the mp4 file
  cover   = the cover image
  headers: Idempotency-Key = the review id (the same on a retry)

${kind === "webhook" ? "reply: any 2xx. NamiCut marks it Sent; the result stays unknown\nunless the reply uses the format below." : "reply (required):"}
{ "posts": [ { "app": "youtube", "id": "…", "status": "scheduled" } ],
  "statusUrl": "optional — NamiCut checks it while open" }
status: scheduled | live (+ url) | failed (+ error) | sent`}</pre>
          )}
        </div>
        {error && <p className="connect-error pub-error" role="alert">{error}</p>}
        <footer>
          <button disabled={!!busy || !s.url || !s.name || !s.apps?.length || (keyed && !key && !s.hasKey)} onClick={() => void run("test", async () => {
            setTest(await window.nami.call("publishingTest", { sender: s, ...(key !== undefined ? { key } : {}) }));
          })}>{busy === "test" ? "Testing…" : "Send a test"}</button>
          {test && (
            <span className={`pub-test ${test.ok ? "ok" : "bad"}`}>
              {test.ok ? `✓ ${test.status} OK in ${test.ms < 1000 ? `${test.ms} ms` : `${(test.ms / 1000).toFixed(1)} s`}` : `✕ ${test.error ?? "Failed"}`}
            </span>
          )}
          <span className="pub-spacer" />
          {start.id && <button className="pub-delete" disabled={!!busy} onClick={() => void run("delete", async () => { await window.nami.call("publishingDelete", { id: start.id }); onSaved(); })}>Delete</button>}
          <button onClick={onClose}>Cancel</button>
          <button className="home-primary" disabled={!!busy || !s.name || !s.apps?.length || !(test?.ok || sameLink)} title={test?.ok || sameLink ? "" : "Send a test first"} onClick={() => void run("save", async () => {
            await window.nami.call("publishingSave", { sender: s, ...(key !== undefined ? { key } : {}) });
            onSaved();
          })}>{busy === "save" ? "Saving…" : "Save"}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Every account the service has for an app, each one tickable: a Facebook Page or Pinterest board is its own account
 * (LinkedIn: your own profile and each Page). Upload-Post lists the accounts of all your profiles.
 */
function optionsOf(found: Found, app: PageApp): Target[] {
  return found.accounts.filter((a) => a.app === app).flatMap((a): Target[] => {
    const base: Target = { account: a.id, label: a.label, ...(a.profile ? { profile: a.profile } : {}) };
    const need = NEEDS_PAGE[app];
    const pages = (a.pages ?? []).map((p) => ({ ...base, page: p.id, pageLabel: p.label }));
    return !need ? [base] : need.required ? pages : [base, ...pages];
  });
}

/**
 * Add or edit Upload-Post / Blotato: paste the key, NamiCut checks it and loads your accounts (read only, nothing is posted),
 * then you pick where each app goes. Save stays off until the key has passed a check.
 */
function ProviderSheet({ start, onClose, onSaved }: { start: Partial<SenderView>; onClose: () => void; onSaved: () => void }) {
  const kind = start.kind as Provider;
  const name0 = KIND[kind].title;
  const [name, setName] = useState(start.name ?? name0);
  const [key, setKey] = useState<string | undefined>(undefined);
  const [test, setTest] = useState<TestResult | null>(null);
  // The ticked accounts of each app (a Facebook Page or board is its own account here).
  const [targets, setTargets] = useState<Partial<Record<PageApp, Target[]>>>(start.targets ?? {});
  const [busy, setBusy] = useState<"" | "test" | "save" | "delete">("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const run = async (what: "test" | "save" | "delete", fn: () => Promise<void>) => {
    setBusy(what); setError("");
    try { await fn(); } catch (e) { setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "")); } finally { setBusy(""); }
  };
  const found = test?.ok ? test.found : undefined;
  const check = (k?: string) => run("test", async () => {
    const r: TestResult = await window.nami.call("publishingTest", { sender: { id: start.id, kind, name }, ...(k !== undefined ? { key: k } : {}) });
    setTest(r);
    if (!r.ok || !r.found) return;
    // Keep each saved tick that still exists (names refreshed); new accounts start off.
    setTargets((t) => {
      const next: Partial<Record<PageApp, Target[]>> = {};
      for (const app of PAGE_APPS) {
        const keep = optionsOf(r.found!, app).filter((o) => (t[app] ?? []).some((x) => tid(x) === tid(o)));
        if (keep.length) next[app] = keep;
      }
      return next;
    });
  });
  // Editing: check the saved key straight away, so the accounts (and any expired one) show.
  useEffect(() => { if (start.id && start.hasKey) void check(); }, []);
  const apps = PAGE_APPS.filter((a) => targets[a]?.length);
  const keyChanged = key !== undefined;
  const keyOk = !!test?.ok || (!!start.id && !keyChanged && !!start.hasKey);
  const canSave = !busy && !!name.trim() && apps.length > 0 && keyOk;
  const saveHint = !keyOk ? "Check the key first" : !apps.length ? "Tick at least one account" : "";
  const profiles = new Set((found?.accounts ?? []).flatMap((a) => (a.profile ? [a.profile] : [])));
  const tick = (app: PageApp, o: Target, on: boolean) => setTargets((t) => {
    // Upload-Post holds one account per app in each profile: ticking one there unticks the other.
    const rest = (t[app] ?? []).filter((x) => tid(x) !== tid(o) && !(on && kind === "upload-post" && x.profile === o.profile));
    const list = on ? [...rest, o] : rest;
    return { ...t, [app]: list.length ? list : undefined };
  });
  const sender = { id: start.id, kind, name: name.trim(), authKind: "header", targets: Object.fromEntries(apps.map((a) => [a, targets[a]])), apps };
  useEffect(() => { if (preview !== null) void window.nami.call("publishingPreview", { sender }).then((p: string | null) => setPreview(p || "Tick at least one account to see the request.")).catch(() => setPreview("")); }, [preview !== null, JSON.stringify(targets)]);
  const expired = (found?.accounts ?? []).filter((a) => a.expired);
  return createPortal(
    <div className="modal-backdrop pub-sheet" role="dialog" aria-modal="true" aria-label={KIND[kind].title}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" && !busy) onClose(); }}>
      <div className="pub-sheet-box">
        <header>
          <h3 className="pub-title"><ServiceLogo kind={kind} />{start.id ? `Edit ${start.name}` : `Add ${name0}`}</h3>
          <button className="pub-x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="pub-form">
          {!start.id && (
            <div className="pub-form-row top">
              <span>Set up</span>
              <ol className="pub-steps">
                <li><span>No {name0} account yet? <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].signUpUrl)}>Sign up ↗</button></span></li>
                <li><span>Connect your apps in {name0}. <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>Open {name0} accounts ↗</button></span></li>
                <li><span>Copy your API key. <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].keyUrl)}>Get your key ↗</button></span></li>
                <li><span>Paste it below and press Check key. Nothing is posted.</span></li>
                <small>{WHERE[kind].note}</small>
              </ol>
            </div>
          )}
          <label><span>Name</span><input autoFocus value={name} maxLength={60} placeholder={name0} onChange={(e) => setName(e.target.value)} /></label>
          <label><span>API key</span>
            <input type="password" autoComplete="off" value={key ?? ""} placeholder={start.hasKey && key === undefined ? "Key set ✓ — type to replace" : `Paste the key from ${WHERE[kind].key}`}
              onChange={(e) => { setKey(e.target.value); setTest(null); }} />
          </label>
          <div className="pub-form-row top">
            <span>Posts to</span>
            {!found ? (
              <span className="pub-static pub-wait">{busy === "test" ? `Loading your ${name0} accounts…` : start.id && start.apps?.length ? start.apps.flatMap((a) => (start.targets?.[a] ?? []).map((t) => `${APP_NAMES[a]} · ${t.pageLabel ?? t.label}`)).join("\n") : `Check the key to load your ${name0} accounts.`}</span>
            ) : (
              <div className="pub-accts">
                {PAGE_APPS.flatMap((app) => optionsOf(found, app).map((o) => {
                  const isOn = (targets[app] ?? []).some((x) => tid(x) === tid(o));
                  const acct = found.accounts.find((a) => a.app === app && a.id === o.account && (a.profile ?? "") === (o.profile ?? ""));
                  const what = `${o.pageLabel ?? o.label}${o.profile && profiles.size > 1 ? ` · ${o.profile}` : ""}`;
                  return (
                    <div className={`pub-acct ${isOn ? "on" : ""}`} key={`${app}/${tid(o)}`}>
                      <AppIcon app={app} />
                      <span className="pub-acct-text">
                        <b>{APP_NAMES[app]}</b>
                        <small title={what}>{what}</small>
                        {acct?.expired && <small className="bad">Expired · <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>Reconnect in {name0} ↗</button></small>}
                      </span>
                      <button role="switch" aria-checked={isOn} aria-label={`Post to ${APP_NAMES[app]} · ${what}`} className={`pack-switch ${isOn ? "on" : ""}`} onClick={() => tick(app, o, !isOn)} />
                    </div>
                  );
                }))}
                {(() => {
                  const missing = PAGE_APPS.filter((app) => !optionsOf(found, app).length);
                  if (!missing.length) return null;
                  return (
                    <div className="pub-acct-missing">
                      <span className="pub-acct-missing-icons">{missing.map((app) => <AppIcon key={app} app={app} />)}</span>
                      <small>{missing.map((a) => APP_NAMES[a]).join(", ")} not connected · <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>Connect in {name0} ↗</button></small>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
          <button className="pub-disclosure" aria-expanded={preview !== null} onClick={() => setPreview(preview === null ? "" : null)}>
            <span className={`pub-caret ${preview !== null ? "open" : ""}`} aria-hidden="true" />See what NamiCut sends
          </button>
          {preview !== null && <pre className="pub-preview">{preview || "…"}</pre>}
        </div>
        {error && <p className="connect-error pub-error" role="alert">{error}</p>}
        <footer>
          <button disabled={!!busy || (!key && !start.hasKey)} onClick={() => void check(key)}>{busy === "test" ? "Checking…" : "Check key"}</button>
          {test && (
            <span className={`pub-test ${test.ok ? (expired.length ? "warn" : "ok") : "bad"}`}>
              {test.ok
                ? expired.length ? `✓ Key works · ${expired.map((a) => APP_NAMES[a.app]).join(", ")} expired` : ((n) => `✓ Key works · ${n} account${n === 1 ? "" : "s"} in ${ms(test.ms)}`)(found?.accounts.length ?? 0)
                : `✕ ${test.error ?? "Failed"}`}
            </span>
          )}
          <span className="pub-spacer" />
          {start.id && <button className="pub-delete" disabled={!!busy} onClick={() => void run("delete", async () => { await window.nami.call("publishingDelete", { id: start.id }); onSaved(); })}>Delete</button>}
          <button onClick={onClose}>Cancel</button>
          <button className="home-primary" disabled={!canSave} title={canSave ? "" : saveHint} onClick={() => void run("save", async () => {
            await window.nami.call("publishingSave", { sender, ...(keyChanged ? { key } : {}) });
            onSaved();
          })}>{busy === "save" ? "Saving…" : "Save"}</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
