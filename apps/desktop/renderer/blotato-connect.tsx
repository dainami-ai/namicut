import React, { useEffect, useRef, useState } from "react";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import { AppIcon, ServiceLogo } from "./app-logos";
import { Dialog, Pop, useMenu } from "./layer";
import { SettingsIcon } from "./settings-icons";
import "./post-tab.css";
import "./publish-pack.css";
import "./blotato-connect.css";

/** One ticked account in a saved Blotato connection (the same shape main keeps). */
export type Target = { account: string; label: string; page?: string; pageLabel?: string };
export type FoundAccount = { app: PageApp; id: string; label: string; handle?: string; expired?: boolean; pages?: { id: string; label: string }[] };
/** A saved Blotato connection as the renderer sees it: never the key, only whether one is set. */
export type BlotatoSender = { id: string; name: string; targets?: Partial<Record<PageApp, Target[]>>; hasKey: boolean };
type Check = { ok: boolean; error?: string; found?: { accounts: FoundAccount[] } };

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
  slack: { what: "Channel", required: true },
  googlebusiness: { what: "Location", required: true },
};
const YOU = "";

/* ---------- Opening it from anywhere ---------- */

type Request = { sender?: BlotatoSender; onSaved?: () => void };
let current: Request | null = null;
const hosts = new Set<(r: Request | null) => void>();
const show = (r: Request | null) => { current = r; for (const h of hosts) h(r); };

/** Opens the Connect Blotato pop-up on a given saved connection (or a new one). */
export function openBlotatoConnect(r: Request = {}) { show(r); }
/**
 * Every door (Post tab, Settings card, agent): the saved Blotato connection when there is one (its account list, or
 * the steps with its error when the key was refused), else the four steps. id: that connection, when a row names it.
 */
export async function connectBlotato(r: Omit<Request, "sender"> & { id?: string } = {}) {
  const list: (BlotatoSender & { kind: string })[] = await window.nami.call("publishingList").catch(() => []);
  const blotato = list.filter((x) => x.kind === "blotato");
  const sender = blotato.find((x) => x.id === r.id) ?? blotato[0];
  show({ onSaved: r.onSaved, ...(sender ? { sender } : {}) });
}

/** Mounted once at the app root; draws the pop-up when something asks for it. */
export function BlotatoConnectHost() {
  const [r, setR] = useState<Request | null>(current);
  useEffect(() => { hosts.add(setR); return () => { hosts.delete(setR); }; }, []);
  if (!r) return null;
  return <BlotatoConnect key={r.sender?.id ?? "new"} start={r.sender} onClose={() => show(null)} onSaved={() => { show(null); r.onSaved?.(); }} />;
}

/* ---------- Rows: one per account, from the live list and what is saved ---------- */

export type Row = { app: PageApp; account: FoundAccount; on: boolean; place: string };
export const rowKey = (r: { app: PageApp; account: { id: string } }) => `${r.app}/${r.account.id}`;

/** The place menu's choices for an account: its pages or boards, with "You" first where the app allows it. */
export function placesOf(a: FoundAccount): { id: string; label: string }[] {
  const need = PLACE[a.app];
  if (!need) return [];
  const pages = a.pages ?? [];
  return need.required ? pages : [{ id: YOU, label: "You" }, ...pages];
}

/**
 * The account rows in app order. Saved accounts keep their switch and place. A new connection starts with every
 * account on, and so does an account that shows up when the list reads again (after "Link more"). An app that needs a
 * place it doesn't have can't be on.
 */
export function rowsOf(accounts: FoundAccount[], saved: Partial<Record<PageApp, Target[]>> | undefined, prev: Row[] = []): Row[] {
  const rows: Row[] = [];
  for (const app of PAGE_APPS)
    for (const a of accounts.filter((x) => x.app === app)) {
      const places = placesOf(a);
      const had = prev.find((r) => rowKey(r) === rowKey({ app, account: a }));
      const t = (saved?.[app] ?? []).find((x) => x.account === a.id);
      const pick = had?.place ?? t?.page ?? YOU;
      const place = !PLACE[app] ? YOU : places.some((p) => p.id === pick) ? pick : places[0]?.id ?? YOU;
      const usable = !PLACE[app]?.required || places.length > 0;
      const on = usable && (had ? had.on : prev.length || !saved ? true : !!t);
      rows.push({ app, account: a, on, place });
    }
  return rows;
}

/** What Save stores: the switched-on accounts per app, each with its place. */
export function targetsOf(rows: Row[]): Partial<Record<PageApp, Target[]>> {
  const out: Partial<Record<PageApp, Target[]>> = {};
  for (const r of rows.filter((x) => x.on)) {
    const page = r.place ? placesOf(r.account).find((p) => p.id === r.place) : undefined;
    (out[r.app] ??= []).push({ account: r.account.id, label: r.account.label, ...(page ? { page: page.id, pageLabel: page.label } : {}) });
  }
  return out;
}

/* ---------- The pop-up ---------- */

const plain = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "");
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});
const Out = () => <SettingsIcon name="out" size={13} strokeWidth={2} />;
const Chev = () => <svg className="post-chev" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>;

export function BlotatoConnect({ start, onClose, onSaved }: { start?: BlotatoSender; onClose: () => void; onSaved: () => void }) {
  const [key, setKey] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<"" | "check" | "save">("");
  const [error, setError] = useState("");
  const typed = useRef<string | undefined>(undefined);

  /** Reads the accounts live. No key: the saved one (main keeps it). */
  const check = async (k?: string, quiet = false) => {
    if (!quiet) { setBusy("check"); setError(""); }
    try {
      const r: Check = await window.nami.call("publishingTest", { sender: { id: start?.id, kind: "blotato", name: start?.name ?? "Blotato" }, ...(k !== undefined ? { key: k } : {}) });
      if (!r.ok || !r.found) { if (!quiet) setError(r.error ?? "Key check failed."); return; }
      typed.current = k;
      setRows((prev) => rowsOf(r.found!.accounts, start?.targets, prev ?? []));
    } catch (e) {
      if (!quiet) setError(plain(e));
    } finally {
      if (!quiet) setBusy("");
    }
  };

  useEffect(() => { if (start?.hasKey) void check(); }, []);

  // "Link more" sends people to Blotato; the list reads again when they come back.
  useEffect(() => {
    if (!rows) return;
    const back = () => void check(typed.current, true);
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [!!rows]);

  const save = async () => {
    if (!rows) return;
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

  const set = (k: string, change: Partial<Row>) => setRows((rs) => rs && rs.map((r) => (rowKey(r) === k ? { ...r, ...change } : r)));

  return (
    <Dialog label="Connect Blotato" className="bc-dialog" onClose={onClose}>
      <header>
        <ServiceLogo kind="blotato" />
        <h2>Connect Blotato</h2>
        {rows && <span className="pack-badge ok">Key works</span>}
        <span className="bc-sp" />
        <button className="bc-x" aria-label="Close" onClick={onClose}><SettingsIcon name="close" size={14} strokeWidth={2.2} /></button>
      </header>
      {rows ? (
        <Accounts rows={rows} onSwitch={(k, on) => set(k, { on })} onPlace={(k, place) => set(k, { place })} />
      ) : (
        <Steps value={key} busy={busy === "check"} hasKey={!!start?.hasKey} onChange={(v) => { setKey(v); setError(""); }} onCheck={() => void check(key)} />
      )}
      {error && <p className="bc-error" role="alert">{error}</p>}
      <footer>
        {rows && <button className="post-button" onClick={() => openLink(BLOTATO.accounts)}>Link more<Out /></button>}
        <span className="bc-sp" />
        <button className="post-button" disabled={busy === "save"} onClick={onClose}>Cancel</button>
        <button className={`post-button ${rows ? "home-primary" : ""}`} disabled={!rows || !!busy || !rows.some((r) => r.on)} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
      </footer>
    </Dialog>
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
          <span className="bc-col"><b>Get Blotato</b><small>Keeps NamiCut free: we earn a commission, you pay the same.</small></span>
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

/** After the key works: one row per account (mock-up 7). */
export function Accounts({ rows, onSwitch, onPlace }: { rows: Row[]; onSwitch: (key: string, on: boolean) => void; onPlace: (key: string, place: string) => void }) {
  return (
    <div className="bc-accts" role="list">
      {rows.length === 0 && <div className="bc-empty" role="listitem">No accounts</div>}
      {rows.map((r) => {
        const k = rowKey(r), name = APP_NAMES[r.app], who = r.account.handle ?? r.account.label;
        const places = placesOf(r.account);
        const usable = !PLACE[r.app]?.required || places.length > 0;
        return (
          <div key={k} className={r.on ? "" : "off"} role="listitem" data-row={k}>
            <AppIcon app={r.app} />
            <b>{name}</b>
            <span className="bc-h" title={r.account.label}>{who}</span>
            {r.account.expired && <span className="pack-badge warn">Expired</span>}
            <span className="bc-sp" />
            {PLACE[r.app] && <PlaceMenu what={PLACE[r.app]!.what} app={name} places={places} value={r.place} onPick={(p) => onPlace(k, p)} />}
            <button className={`post-switch ${r.on ? "on" : ""}`} role="switch" aria-checked={r.on} disabled={!usable}
              aria-label={`Post to ${name} · ${who}`} onClick={() => onSwitch(k, !r.on)} />
          </div>
        );
      })}
    </div>
  );
}

function PlaceMenu({ what, app, places, value, onPick }: { what: string; app: string; places: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  const m = useMenu();
  const picked = places.find((p) => p.id === value);
  return (
    <div className="post-menu-wrap" ref={m.anchor}>
      <button className="post-select" aria-haspopup="listbox" aria-expanded={m.open} aria-label={`${app} ${what}`} disabled={!places.length} onClick={m.toggle}>
        <span>{picked?.label ?? `No ${what.toLowerCase()}s`}</span><Chev />
      </button>
      <Pop m={m} right role="listbox" label={`${app} ${what}`} className="post-menu">
        {places.map((p) => (
          <button key={p.id || "you"} role="option" aria-selected={p.id === value} onClick={() => { m.close(); onPick(p.id); }}>{p.label}</button>
        ))}
      </Pop>
    </div>
  );
}
