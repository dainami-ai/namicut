import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import "./publishing-settings.css";

/** A saved sender as the screen sees it: no key, only whether one is set. */
export type SenderView = {
  id: string; kind: "custom" | "webhook"; name: string; url: string;
  authKind: "bearer" | "header" | "none"; headerName?: string; apps: PageApp[];
  lastTest?: { ok: boolean; status: number; ms: number; at: string }; hasKey: boolean;
};
type TestResult = { ok: boolean; status: number; ms: number; error?: string; posts: { app: string; status: string }[]; sample: string };

const KIND: Record<"custom" | "webhook", { title: string; icon: string; blurb: string }> = {
  custom: { title: "Your own API", icon: "{ }", blurb: "Any URL and key. NamiCut sends the pack and files; your server replies per app." },
  webhook: { title: "Webhook", icon: "⚡", blurb: "n8n, Zapier or Make. Same request, no code." },
};
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** Settings → Publishing: how a finished video leaves NamiCut. */
export function PublishingSettings() {
  const [list, setList] = useState<SenderView[]>([]);
  const [editing, setEditing] = useState<Partial<SenderView> | null>(null);
  const [error, setError] = useState("");
  const load = () => window.nami.call("publishingList").then(setList).catch((e: unknown) => setError(String(e)));
  useEffect(() => { void load(); }, []);
  return (
    <div className="pub-settings">
      <p className="connect-lead">Senders are how a finished video leaves NamiCut. Every sender gets the same pack, and you approve each send.</p>
      <span className="pub-label">READY TO USE</span>
      <div className="pub-rows">
        <div className="pub-row">
          <span className="pub-icon agent">✦</span>
          <span className="pub-row-text"><b>Your agent</b><small><i className="dot on" />Posts with its own tools, after you approve</small></span>
        </div>
        {list.map((s) => (
          <div className="pub-row" key={s.id}>
            <span className={`pub-icon ${s.kind}`}>{KIND[s.kind].icon}</span>
            <span className="pub-row-text">
              <b>{s.name}</b>
              <small>
                <i className={`dot ${s.lastTest?.ok ? "on" : ""}`} />
                {KIND[s.kind].title} · {host(s.url)} · {s.apps.map((a) => APP_NAMES[a]).join(", ")}
                {s.lastTest ? ` · last test ${s.lastTest.status} OK` : ""}
              </small>
            </span>
            <button onClick={() => setEditing(s)}>Edit</button>
          </div>
        ))}
        <div className="pub-row">
          <span className="pub-icon hand">✋</span>
          <span className="pub-row-text"><b>By hand</b><small>Always on · copy each part and post it yourself</small></span>
        </div>
      </div>
      <span className="pub-label">ADD A SENDER</span>
      <div className="pub-tiles">
        {(["custom", "webhook"] as const).map((k) => (
          <button className="pub-tile" key={k} onClick={() => setEditing({ kind: k, authKind: k === "custom" ? "bearer" : "none", apps: ["youtube", "tiktok", "instagram"], name: "", url: "" })}>
            <span className={`pub-icon ${k}`}>{KIND[k].icon}</span>
            <b>{KIND[k].title}</b>
            <small>{KIND[k].blurb}</small>
          </button>
        ))}
        {["Upload-Post", "Blotato"].map((n) => (
          <div className="pub-tile soon" key={n} aria-disabled="true">
            <span className="pub-icon soon">{n[0]}</span>
            <b>{n}</b>
            <small>Coming next. Paste your own key and NamiCut posts for you.</small>
          </div>
        ))}
      </div>
      {error && <p className="connect-error" role="alert">{error}</p>}
      <p className="connect-foot">Keys stay in this Mac's keychain. They never go in the project folder, and agents never see them.</p>
      {editing && <SenderSheet key={editing.id ?? editing.kind} start={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }} />}
    </div>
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
