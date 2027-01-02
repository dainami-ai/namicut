import React, { useEffect, useRef, useState } from "react";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import { accountName } from "../../../packages/project-core/posting";
import { AppIcon, LogoState, ServicePic } from "./app-logos";
import { useDialogFocus } from "./dialog-focus";
import { Dialog, Opt, Pop, useMenu } from "./layer";
import { SettingsIcon } from "./settings-icons";
import "./post-tab.css";
import "./publish-pack.css";
import "./publishing-settings.css";
import "./connect-accounts.css";

/* Connect accounts: the one pop-up every door opens. A tab per way to post: Blotato, a webhook, or your own API. */

export type Kind = "blotato" | "webhook" | "custom";
export const KINDS: readonly Kind[] = ["blotato", "webhook", "custom"];
export const KIND_TITLE: Record<Kind, string> = { blotato: "Blotato", webhook: "Webhook", custom: "Your own API" };

/** One ticked account in a saved Blotato connection (the same shape main keeps). */
export type Target = { account: string; label: string; page?: string; pageLabel?: string; profile?: string; unavailable?: boolean };
export type FoundAccount = { app: PageApp; id: string; label: string; handle?: string; expired?: boolean; pages?: { id: string; label: string }[] };
/** A saved connection as the renderer sees it: never the key, only whether one is set. */
export type Sender = {
  id: string; kind: Kind; name: string; url: string; authKind: "bearer" | "header" | "none"; headerName?: string; apps: PageApp[];
  targets?: Partial<Record<PageApp, Target[]>>; lastTest?: { ok: boolean; status: number; ms: number; at: string }; hasKey: boolean;
};
/**
 * What each saved connection is called. The only one of its service: the service's name. Several: what tells them apart,
 * Blotato's accounts ("@sample.studio +1") or the name given to a webhook or API, numbered when two are alike.
 */
export function connectionNames(senders: Sender[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of KINDS) {
    const same = senders.filter((s) => s.kind === kind), used = new Set<string>();
    for (const s of same) {
      const accounts = [...new Set(PAGE_APPS.flatMap((a) => s.targets?.[a] ?? []).map(accountName))];
      const base = same.length === 1 ? KIND_TITLE[kind] : accounts.length ? accounts[0] + (accounts.length > 1 ? ` +${accounts.length - 1}` : "") : s.name;
      let name = base;
      for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
      used.add(name);
      out[s.id] = name;
    }
  }
  return out;
}
type Check = { ok: boolean; error?: string; found?: { accounts: FoundAccount[] } };
type TestResult = { ok: boolean; status: number; ms: number; error?: string };

export const BLOTATO = {
  signUp: "https://blotato.com/?ref=dainamiai",
  accounts: "https://my.blotato.com/accounts",
  key: "https://my.blotato.com/settings/api",
};
/** Where an app needs a place picked at connect. LinkedIn may post as you (no page) or as a page. */
const PLACE: Partial<Record<PageApp, { what: string; required: boolean }>> = {
  facebook: { what: "Page", required: true },
  pinterest: { what: "Board", required: true },
  linkedin: { what: "Page", required: false },
  discord: { what: "Channel", required: true },
  googlebusiness: { what: "Location", required: true },
};
const YOU = "";

/* ---------- Opening it from anywhere ---------- */

type Request = { senders: Sender[]; kind: Kind; id?: string; onSaved?: () => void };
let current: Request | null = null;
const hosts = new Set<(r: Request | null) => void>();
const show = (r: Request | null) => { current = r; for (const h of hosts) h(r); };

/**
 * Every door (Post tab, Settings → Integrations, an agent): opens the pop-up on a saved connection (`id`), on a
 * service's tab (`kind`), or on a new connection of that service (`fresh`). With none named: Blotato, on its saved
 * connection when there is one (its account list, or the steps with its error when the key was refused).
 */
export async function connectAccounts(r: { id?: string; kind?: Kind; fresh?: boolean; onSaved?: () => void } = {}) {
  const senders: Sender[] = await window.nami.call("publishingList").catch(() => []);
  const named = senders.find((x) => x.id === r.id);
  const kind = named?.kind ?? r.kind ?? "blotato";
  show({ senders: r.fresh ? senders.filter((x) => x.kind !== kind) : senders, kind, id: named?.id, onSaved: r.onSaved });
}

/** Mounted once at the app root; draws the pop-up when something asks for it. */
export function ConnectHost() {
  const [r, setR] = useState<Request | null>(current);
  useEffect(() => { hosts.add(setR); return () => { hosts.delete(setR); }; }, []);
  if (!r) return null;
  return <ConnectAccounts key={`${r.kind}/${r.id ?? ""}`} senders={r.senders} kind={r.kind} id={r.id} onClose={() => show(null)} onSaved={() => { show(null); r.onSaved?.(); }} />;
}

/* ---------- One row per saved destination, including unavailable ones ---------- */

export type Row = { app: PageApp; account: FoundAccount; on: boolean; place: string; kept?: Target; missingPlace?: Target; removed?: boolean };
export const rowKey = (r: Row) => JSON.stringify([r.app, r.account.id, r.place]);

/** The place menu's choices for an account: its pages or boards, with "You" first where the app allows it. */
export function placesOf(a: FoundAccount): { id: string; label: string }[] {
  const need = PLACE[a.app];
  if (!need) return [];
  const pages = a.pages ?? [];
  return need.required ? pages : [{ id: YOU, label: "You" }, ...pages];
}

function choice(r: Row): Target {
  const page = placesOf(r.account).find(p => p.id === r.place);
  return r.missingPlace ?? r.kept ?? { account: r.account.id, label: r.account.label, ...(page?.id ? { page: page.id, pageLabel: page.label } : {}) };
}

/** A refresh reconciles the current edits, even when one login owns several pages. */
export function rowsOf(accounts: FoundAccount[], saved: Partial<Record<PageApp, Target[]>> | undefined, prev: Row[] = [], keep = false): Row[] {
  const rows: Row[] = [];
  for (const app of PAGE_APPS) {
    const live = accounts.filter(a => a.app === app);
    const before = prev.filter(r => r.app === app);
    const selected = saved?.[app] ?? [];
    const ids = new Set(live.map(a => a.id));
    if (keep) for (const t of selected) ids.add(t.account);
    for (const r of before) ids.add(r.account.id);
    for (const id of ids) {
      const a = live.find(x => x.id === id);
      const edits = before.filter(r => r.account.id === id);
      const targets = edits.length ? edits.map(choice) : selected.filter(t => t.account === id);
      const places = a ? placesOf(a) : [];
      if (!targets.length && a) {
        const on = !saved && !prev.length && (!PLACE[app]?.required || !!places.length);
        rows.push({ app, account: a, place: places[0]?.id ?? YOU, on });
      }
      targets.forEach((t, i) => {
        if (edits[i]?.removed) { rows.push(edits[i]); return; }
        const place = t.page ?? YOU, on = edits[i]?.on ?? !t.unavailable;
        if (!a || a.expired) {
          rows.push({ app, account: a ?? { app, id, label: t.pageLabel ?? t.label, expired: true }, on, place, kept: t });
        } else if (place && !places.some(p => p.id === place)) {
          // Preserve the row identity even when switched off. Never borrow a sibling’s place.
          const unavailable = on ? { ...t, unavailable: true } : t;
          rows.push({ app, account: a, place, on: false, missingPlace: unavailable });
        } else {
          const available = places.some(p => p.id === place) ? place : places[0]?.id ?? YOU;
          rows.push({ app, account: a, place: available, on: on && (!PLACE[app]?.required || !!available) });
        }
      });
    }
  }
  return rows;
}

/** An unavailable selection stays saved but cannot route a post. */
export function targetsOf(rows: Row[]): Partial<Record<PageApp, Target[]>> {
  const out: Partial<Record<PageApp, Target[]>> = {};
  for (const r of rows) {
    if (r.removed || (!r.on && !r.missingPlace?.unavailable)) continue;
    (out[r.app] ??= []).push(choice(r));
  }
  return out;
}

/* ---------- The pop-up ---------- */

// Inside the pop-up, "in Connect accounts" is where the person already is.
const plain = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "").replace(" in Connect accounts.", ".");
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});
const Out = () => <SettingsIcon name="out" size={13} strokeWidth={2} />;
const Chev = () => <svg className="post-chev" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>;
const ms = (n: number) => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
type Pane = { name?: string; onClose: () => void; onSaved: () => void };

/** The one question before a connection and its key are removed. A failure stays in it. */
export function DisconnectDialog({ sender, name, onClose, onDone }: { sender: Sender; name: string; onClose: () => void; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useDialogFocus(box, true);
  const close = () => { if (!busy) onClose(); };
  const confirm = async () => {
    setBusy(true);
    setError("");
    try { await window.nami.call("publishingDelete", { id: sender.id }); } catch (e) { setError(plain(e)); setBusy(false); return; }
    onDone();
  };
  return (
    <Dialog label={`Disconnect ${name}`} className="modal trash-dialog" onClose={close}>
      <div ref={box}>
        <h2>Disconnect {name}?</h2>
        <p>{sender.hasKey && "The key is deleted here. "}Scheduled posts still go out.</p>
        {error && <p role="alert">{error}</p>}
        <div className="trash-actions">
          <button disabled={busy} onClick={close}>Cancel</button>
          <button className="danger" disabled={busy} onClick={() => void confirm()}>Disconnect</button>
        </div>
      </div>
    </Dialog>
  );
}
/** Disconnect at the left of a pane's footer, for a saved connection. */
function Disconnect({ start, name, disabled, onDone }: { start?: Sender; name?: string; disabled: boolean; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!start) return null;
  return (
    <>
      <button className="post-button bc-danger" disabled={disabled} onClick={() => setAsking(true)}>Disconnect</button>
      {asking && <DisconnectDialog sender={start} name={name ?? start.name} onClose={() => setAsking(false)} onDone={onDone} />}
    </>
  );
}

export function ConnectAccounts({ senders, kind: first, id, onClose, onSaved }: { senders: Sender[]; kind: Kind; id?: string } & Pane) {
  const [kind, setKind] = useState<Kind>(first);
  // A tab opens on the connection asked for, else on its service's first saved one, else new.
  const start = senders.find((x) => x.id === id && x.kind === kind) ?? senders.find((x) => x.kind === kind);
  const name = start && connectionNames(senders)[start.id];
  return (
    <Dialog label="Connect accounts" className="bc-dialog" onClose={onClose}>
      <header>
        <h2>Connect accounts</h2>
        <span className="bc-sp" />
        <button className="bc-x" aria-label="Close" onClick={onClose}><SettingsIcon name="close" size={14} strokeWidth={2.2} /></button>
      </header>
      <div className="bc-services">
        <div className="post-seg" role="radiogroup" aria-label="Service">
          {KINDS.map((k) => (
            <button key={k} role="radio" aria-checked={k === kind} className={k === kind ? "on" : ""} onClick={() => setKind(k)}><ServicePic kind={k} />{KIND_TITLE[k]}</button>
          ))}
        </div>
      </div>
      {kind === "blotato" ? <BlotatoPane key={start?.id ?? "new"} start={start} name={name} onClose={onClose} onSaved={onSaved} />
        : <SenderPane key={start?.id ?? kind} kind={kind} start={start} name={name} onClose={onClose} onSaved={onSaved} />}
    </Dialog>
  );
}

function BlotatoPane({ start, name, onClose, onSaved }: { start?: Sender } & Pane) {
  const [key, setKey] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "save">("");
  const [error, setError] = useState("");
  // Slow focus refreshes must not replace a newer discovery or a saved choice.
  const latest = useRef(0);
  const typed = useRef<string | undefined>(undefined);

  /** Reads the accounts live. No key: the saved one (main keeps it). */
  const check = async (k?: string, quiet = false) => {
    const request = ++latest.current;
    if (!quiet) { setBusy("check"); setError(""); }
    try {
      const r: Check = await window.nami.call("publishingTest", { sender: { id: start?.id, kind: "blotato", name: start?.name ?? "Blotato" }, ...(k !== undefined ? { key: k } : {}) });
      if (request !== latest.current) return;
      if (!r.ok || !r.found) { if (!quiet) setError(r.error ? plain(r.error) : "Key check failed."); return; }
      typed.current = k;
      setRows((prev) => rowsOf(r.found!.accounts, start?.targets, prev ?? [], k === undefined));
    } catch (e) {
      if (!quiet && request === latest.current) setError(plain(e));
    } finally {
      if (!quiet) setBusy("");
    }
  };

  useEffect(() => { if (start?.hasKey) void check(); }, []);

  // "Link more" sends people to Blotato; the list reads again when they come back.
  useEffect(() => {
    if (!rows || busy) return;
    const back = () => void check(typed.current, true);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [!!rows, busy]);

  const save = async () => {
    if (!rows) return;
    ++latest.current;
    const targets = targetsOf(rows);
    const apps = PAGE_APPS.filter((a) => targets[a]?.length);
    setBusy("save");
    setError("");
    try {
      await window.nami.call("publishingSave", {
        sender: { id: start?.id, kind: "blotato", name: start?.name ?? "Blotato", authKind: "header", targets, apps },
        ...(typed.current !== undefined ? { key: typed.current } : {}),
      });
      onSaved();
    } catch (e) {
      setError(plain(e));
    } finally {
      setBusy("");
    }
  };

  const set = (k: string, change: Partial<Row>) => setRows(rs => rs && rs.map(r =>
    !r.removed && rowKey(r) === k ? { ...r, ...change } : r));

  return (
    <>
      {rows ? (
        <Accounts rows={rows} onSwitch={(k, on) => set(k, { on })} onPlace={(k, place) => set(k, { place, missingPlace: undefined })} onRemove={k => set(k, { removed: true })} />
      ) : (
        <Steps value={key} busy={busy === "check"} hasKey={!!start?.hasKey} onChange={(v) => { setKey(v); setError(""); }} onCheck={() => void check(key)} />
      )}
      {error && <p className="bc-error" role="alert">{error}</p>}
      <footer>
        <Disconnect start={start} name={name} disabled={busy === "save"} onDone={onSaved} />
        {rows && <button className="post-button" onClick={() => openLink(BLOTATO.accounts)}>Link more<Out /></button>}
        <span className="bc-sp" />
        <button className="post-button" disabled={busy === "save"} onClick={onClose}>Cancel</button>
        <button className={`post-button ${rows ? "home-primary" : ""}`} disabled={!rows || !!busy || !rows.some((r) => !r.removed && (r.on || r.missingPlace?.unavailable))} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
      </footer>
    </>
  );
}

/** Before the key works: the four steps (mock-up 2). The two small lines are the only notes the pop-up has. */
export function Steps({ value, busy, hasKey, onChange, onCheck }: { value: string; busy: boolean; hasKey: boolean; onChange: (v: string) => void; onCheck: () => void }) {
  return (
    <>
      <div className="bc-apps" aria-hidden="true">{PAGE_APPS.map((a) => <AppIcon key={a} app={a} />)}</div>
      <ol className="bc-steps">
        <li>
          <i>1</i>
          <span className="bc-col"><b>Get Blotato</b><small>Affiliate link: we earn a commission, you pay the same.</small></span>
          <span className="bc-sp" />
          <button className="post-button home-primary" onClick={() => openLink(BLOTATO.signUp)}>Sign up<Out /></button>
        </li>
        <li>
          <i>2</i>
          <b>Link your channels</b>
          <span className="bc-sp" />
          <button className="post-button" onClick={() => openLink(BLOTATO.accounts)}>Open<Out /></button>
        </li>
        <li>
          <i>3</i>
          <span className="bc-col"><b>Copy your API key</b><small>Needs a paid Blotato plan.</small></span>
          <span className="bc-sp" />
          <button className="post-button" onClick={() => openLink(BLOTATO.key)}>Open<Out /></button>
        </li>
        <li>
          <i>4</i>
          <input className="post-field" type="password" autoComplete="off" autoFocus={!hasKey} aria-label="API key" placeholder={hasKey ? "Key set" : "Paste your API key"}
            value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && value.trim() && !busy && onCheck()} />
          <button className="post-button" disabled={busy || !value.trim()} onClick={onCheck}>{busy ? "Checking…" : "Check key"}</button>
        </li>
      </ol>
    </>
  );
}

/** After the key works: one row per account. Its state is the small badge on its logo; words and Reconnect only when it needs relinking. */
export function Accounts({ rows, onSwitch, onPlace, onRemove }: { rows: Row[]; onRemove?: (key: string) => void; onSwitch: (key: string, on: boolean) => void; onPlace: (key: string, place: string) => void }) {
  return (
    <div className="bc-accts" role="list">
      {rows.length === 0 && <div className="bc-empty" role="listitem">No accounts</div>}
      {rows.filter(r => !r.removed).map((r) => {
        const k = rowKey(r), name = APP_NAMES[r.app], who = r.account.handle ?? r.account.label;
        const places = placesOf(r.account).filter(p => !rows.some(other => other !== r && !other.removed &&
          other.app === r.app && other.account.id === r.account.id && other.place === p.id));
        const usable = !PLACE[r.app]?.required || places.length > 0;
        return (
          <div key={k} className={r.on ? "" : "off"} role="listitem" data-row={k}>
            <LogoState bad={r.account.expired}><AppIcon app={r.app} /></LogoState>
            <b>{name}</b>
            <span className="bc-h" title={r.account.label}>{r.missingPlace ? "Unavailable" : who}</span>
            <span className="bc-sp" />
            {r.account.expired ? (
              <>
                <span className="bc-state">Needs reconnect</span>
                <button className="post-button" onClick={() => openLink(BLOTATO.accounts)}>Reconnect<Out /></button>
                {/* An account the service no longer lists can be switched off, which removes it on Save. */}
                {r.kept && <button className={`post-switch ${r.on ? "on" : ""}`} role="switch" aria-checked={r.on} aria-label={`Keep ${name} · ${who}`} onClick={() => onSwitch(k, !r.on)} />}
              </>
            ) : (
              <>
                {PLACE[r.app] && <PlaceMenu what={PLACE[r.app]!.what} app={name} places={places} unavailable={r.missingPlace?.pageLabel ?? r.missingPlace?.page} value={r.place} onPick={(p) => onPlace(k, p)} />}
                {r.missingPlace && <button className="post-button" onClick={() => onRemove?.(k)}>Remove</button>}
                <button className={`post-switch ${r.on ? "on" : ""}`} role="switch" aria-checked={r.on} disabled={!usable || !!r.missingPlace}
                  aria-label={`Post to ${name} · ${who}`} onClick={() => onSwitch(k, !r.on)} />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function PlaceMenu({ what, app, places, value, onPick, unavailable }: { unavailable?: string; what: string; app: string; places: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  const m = useMenu();
  const picked = places.find((p) => p.id === value);
  return (
    <div className="post-menu-wrap" ref={m.anchor}>
      <button className="post-select" aria-haspopup="listbox" aria-expanded={m.open} aria-label={`${app} ${what}${unavailable ? " · Unavailable" : ""}`} title={unavailable} disabled={!places.length} onClick={m.toggle}>
        <span>{unavailable ?? picked?.label ?? `No ${what.toLowerCase()}s`}</span><Chev />
      </button>
      <Pop m={m} right role="listbox" label={`${app} ${what}`}>
        {places.map((p) => (
          <Opt key={p.id || "you"} role="option" on={p.id === value} onClick={() => { m.close(); onPick(p.id); }}>{p.label}</Opt>
        ))}
      </Pop>
    </div>
  );
}

/* ---------- Webhook and Your own API: where NamiCut sends a post, the key, the apps ---------- */

const AUTH: { value: Sender["authKind"]; label: string }[] = [{ value: "none", label: "None" }, { value: "bearer", label: "Bearer token" }, { value: "header", label: "Custom header" }];
const EXAMPLE = {
  project: "My video", when: "2026-11-27T09:00:00+08:00", cover: "publish-files/cover-b.jpg",
  posts: [{ app: "youtube", title: "…", text: "…", privacy: "Public" }, { app: "tiktok", text: "…" }],
};

/** A saved key only works at the web address it was saved for: another one needs the key again (main checks it too). */
export const keyMoved = (from: string, to: string) => { try { return new URL(from).origin !== new URL(to).origin; } catch { return false; } };

function SenderPane({ kind, start, name, onClose, onSaved }: { kind: "webhook" | "custom"; start?: Sender } & Pane) {
  const [s, setS] = useState<Partial<Sender>>(start ?? { kind, authKind: kind === "custom" ? "bearer" : "none", apps: ["youtube", "tiktok", "instagram"], name: "", url: "" });
  const [key, setKey] = useState<string | undefined>(undefined);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<"" | "test" | "save">("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);
  const set = (v: Partial<Sender>) => { setS((x) => ({ ...x, ...v })); setTest(null); setError(""); };
  const keyed = s.authKind !== "none";
  // A saved connection whose address and key are untouched saves without a new test.
  const sameLink = !!start && key === undefined && s.url === start.url && s.authKind === start.authKind && (s.headerName ?? "") === (start.headerName ?? "");
  useEffect(() => {
    if (preview && !payload) void window.nami.call("publishingPreview", { apps: s.apps }).then((p: unknown) => setPayload(p ?? "none")).catch(() => setPayload("none"));
  }, [preview]);
  const run = async (what: "test" | "save", fn: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try { await fn(); } catch (e) { setError(plain(e)); } finally { setBusy(""); }
  };
  const keySet = !!s.hasKey && !(start && keyMoved(start.url, s.url ?? ""));
  const sent = { sender: s, ...(key !== undefined ? { key } : {}) };
  const keyField = (label: string, hint: string) => (
    <>
      <span className="post-acc-label">{label}</span>
      <input className="post-field" type="password" autoComplete="off" aria-label={label} value={key ?? ""} placeholder={keySet && key === undefined ? "Key set" : hint}
        onChange={(e) => { setKey(e.target.value); setTest(null); }} />
    </>
  );
  return (
    <>
      <div className="bc-body">
        <div className="bc-form">
          <span className="post-acc-label">Name</span>
          <input className="post-field" autoFocus={!start} aria-label="Name" value={s.name ?? ""} maxLength={60} placeholder={kind === "webhook" ? "My webhook" : "My poster"} onChange={(e) => set({ name: e.target.value })} />
          <span className="post-acc-label">Send to</span>
          <input className="post-field bc-mono" aria-label="Send to" value={s.url ?? ""} placeholder={kind === "webhook" ? "https://example.com/webhook/namicut" : "https://example.com/api/publish"} onChange={(e) => set({ url: e.target.value })} />
          <span className="post-acc-label">Key</span>
          <div className="post-seg" role="radiogroup" aria-label="Key type">
            {AUTH.map((o) => <button key={o.value} role="radio" aria-checked={s.authKind === o.value} className={s.authKind === o.value ? "on" : ""} onClick={() => set({ authKind: o.value })}>{o.label}</button>)}
          </div>
          {s.authKind === "header" && (
            <>
              <span className="post-acc-label">Header name</span>
              <input className="post-field" aria-label="Header name" value={s.headerName ?? ""} placeholder="X-Api-Key" onChange={(e) => set({ headerName: e.target.value })} />
            </>
          )}
          {s.authKind === "header" && keyField("Header key", "Paste your key")}
          {s.authKind === "bearer" && keyField("Token", "Paste your token")}
          <span className="post-acc-label">Post to</span>
          <div className="bc-chips">
            {PAGE_APPS.map((a) => {
              const on = !!s.apps?.includes(a);
              return <button key={a} className={on ? "on" : ""} aria-pressed={on} onClick={() => set({ apps: on ? s.apps!.filter((x) => x !== a) : [...(s.apps ?? []), a] })}><AppIcon app={a} />{APP_NAMES[a]}</button>;
            })}
          </div>
          <span className="post-acc-label">Test</span>
          <div className="bc-test">
            <button className="post-button" disabled={!!busy || !s.url || !s.name || !s.apps?.length || (keyed && !key && !keySet)}
              onClick={() => void run("test", async () => { const t: TestResult = await window.nami.call("publishingTest", sent); setTest(t); if (!t.ok) setError(t.error ?? "The test failed."); })}>
              {busy === "test" ? "Sending…" : "Send a test"}
            </button>
            {test?.ok && <span className="bc-state ok"><SettingsIcon name="check" size={15} strokeWidth={2.2} />{test.status} OK ({ms(test.ms)})</span>}
          </div>
        </div>
        <button className="pub-disclosure bc-disclosure" aria-expanded={preview} onClick={() => setPreview(!preview)}>
          <span className={`pub-caret ${preview ? "open" : ""}`} aria-hidden="true" />See what NamiCut sends
        </button>
        {preview && (
          <pre className="pub-preview">{`POST ${host(s.url ?? "") || "your address"}   multipart/form-data
  payload = ${JSON.stringify(payload && payload !== "none" ? payload : EXAMPLE, null, 2).replace(/\n/g, "\n  ")}
  video   = the mp4 file
  cover   = the cover image
  headers: Idempotency-Key = the review id (the same on a retry)

${kind === "webhook" ? "reply: any 2xx. NamiCut marks it Sent; the result stays unknown\nunless the reply uses the format below." : "reply (required):"}
{ "posts": [ { "app": "youtube", "id": "…", "status": "scheduled" } ],
  "statusUrl": "optional — NamiCut checks it while open" }
status: scheduled | live (+ url) | failed (+ error) | sent`}</pre>
        )}
      </div>
      {error && <p className="bc-error" role="alert">{error}</p>}
      <footer>
        <Disconnect start={start} name={name} disabled={!!busy} onDone={onSaved} />
        <span className="bc-sp" />
        <button className="post-button" disabled={busy === "save"} onClick={onClose}>Cancel</button>
        <button className="post-button home-primary" disabled={!!busy || !s.name || !s.apps?.length || !(test?.ok || sameLink)} title={test?.ok || sameLink ? "" : "Send a test first"}
          onClick={() => void run("save", async () => { await window.nami.call("publishingSave", sent); onSaved(); })}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
      </footer>
    </>
  );
}
