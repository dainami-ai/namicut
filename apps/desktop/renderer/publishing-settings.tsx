import React, { useEffect, useState } from "react";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import type { Channel } from "../../../packages/project-core/posting";
import { AppIcon, ServiceLogo } from "./app-logos";
import { Pop, useMenu } from "./layer";
import { connectBlotato, openBlotatoConnect } from "./blotato-connect";
import { BrandGlyph, SettingsIcon } from "./settings-icons";
import type { SettingsSubHeader } from "./settings-ui";
import "./publishing-settings.css";
import "./post-tab.css";

type Kind = "blotato" | "webhook" | "custom";
type Target = { account: string; label: string; page?: string; pageLabel?: string; profile?: string };

/** A saved sender as the screen sees it: no key, only whether one is set. */
export type SenderView = {
  id: string;
  kind: Kind;
  name: string;
  url: string;
  authKind: "bearer" | "header" | "none";
  headerName?: string;
  apps: PageApp[];
  targets?: Partial<Record<PageApp, Target[]>>;
  lastTest?: { ok: boolean; status: number; ms: number; at: string };
  hasKey: boolean;
};

type TestResult = {
  ok: boolean;
  status: number;
  ms: number;
  error?: string;
  posts: { app: string; status: string }[];
  sample: string;
};

const CUSTOM: readonly Kind[] = ["webhook", "custom"];

const KIND: Record<Kind, { title: string }> = {
  blotato: { title: "Blotato" },
  webhook: { title: "Webhook" },
  custom: { title: "Your own API" },
};

const ms = (n: number) => (n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`);
const host = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function ServiceCardMenu({
  kind,
  items,
  onEdit,
  onAdd,
  onDisconnect,
}: {
  kind: Kind;
  items: SenderView[];
  onEdit: (s: SenderView) => void;
  onAdd: () => void;
  onDisconnect: (s: SenderView) => void;
}) {
  const menu = useMenu();
  const single = items.length === 1 ? items[0] : null;
  return (
    <span ref={menu.anchor}>
      <button
        className="sx-ghost"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={`Options for ${KIND[kind].title}`}
        title="Options"
        onClick={menu.toggle}
      >
        <SettingsIcon name="dots" size={18} strokeWidth={2.4} />
      </button>
      <Pop m={menu} right className="sx-pop-menu" label={`${KIND[kind].title} options`}>
        {single ? (
          <>
            <button
              role="menuitem"
              onClick={() => {
                menu.close();
                onEdit(single);
              }}
            >
              <SettingsIcon name="pencil" size={15} />
              Edit
            </button>
            <button
              role="menuitem"
              onClick={() => {
                menu.close();
                onAdd();
              }}
            >
              <SettingsIcon name="plus" size={15} />
              Add another
            </button>
            <hr />
            <button
              role="menuitem"
              className="danger"
              onClick={() => {
                menu.close();
                onDisconnect(single);
              }}
            >
              <SettingsIcon name="close" size={15} />
              Disconnect
            </button>
          </>
        ) : (
          <>
            {items.map((item) => (
              <button
                key={item.id}
                role="menuitem"
                onClick={() => {
                  menu.close();
                  onEdit(item);
                }}
              >
                <SettingsIcon name="pencil" size={15} />
                Edit {item.name}
              </button>
            ))}
            <hr />
            <button
              role="menuitem"
              onClick={() => {
                menu.close();
                onAdd();
              }}
            >
              <SettingsIcon name="plus" size={15} />
              Add another
            </button>
          </>
        )}
      </Pop>
    </span>
  );
}

/** Settings → Integrations: Posting service cards, Ask before posting, and Channels. */
export function PostingSettings({ onHeader }: { onHeader?: (h: SettingsSubHeader) => void }) {
  const [list, setList] = useState<SenderView[]>([]);
  const [posting, setPosting] = useState<{ askBeforePosting: boolean; channels: Channel[] } | null>(null);
  const [editing, setEditing] = useState<Partial<SenderView> | null>(null);
  const [error, setError] = useState("");

  const fail = (e: unknown) =>
    setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));

  const load = () =>
    Promise.all([window.nami.call("publishingList"), window.nami.call("postingRead")])
      .then(([l, p]) => {
        setList(l);
        setPosting(p);
        window.dispatchEvent(new Event("namicut:posting"));
      })
      .catch(fail);

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!onHeader) return;
    if (!editing) {
      onHeader(null);
      return;
    }
    const kind = (editing.kind ?? "custom") as Kind;
    const title = editing.id ? editing.name || KIND[kind].title : KIND[kind].title;
    onHeader({ title, onBack: () => setEditing(null) });
    return () => onHeader(null);
  }, [editing, onHeader]);

  const set = (change: { askBeforePosting?: boolean; channel?: string; on?: boolean }) =>
    void window.nami
      .call("postingSet", change)
      .then((p) => {
        setPosting(p);
        window.dispatchEvent(new Event("namicut:posting"));
      })
      .catch(fail);

  const start = (k: Kind) => {
    setError("");
    if (k === "blotato") return void connectBlotato({ onSaved: () => void load() });
    setEditing({ kind: k, authKind: k === "custom" ? "bearer" : "none", apps: ["youtube", "tiktok", "instagram"], name: "", url: "" });
  };
  const edit = (s: SenderView) =>
    s.kind === "blotato" ? openBlotatoConnect({ sender: s, onSaved: () => void load() }) : setEditing(s);

  async function disconnect(s: SenderView) {
    setError("");
    try {
      await window.nami.call("publishingDelete", { id: s.id });
      await load();
    } catch (e) {
      fail(e);
    }
  }

  if (editing) {
    return (
      <SenderSetup
        key={editing.id ?? editing.kind}
        start={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
      />
    );
  }

  const channels = posting?.channels ?? [];
  const multiConnection = list.length > 1;

  function card(k: Kind, top: React.ReactNode, wide = false) {
    const matches = list.filter((s) => s.kind === k);
    return (
      <div className={`sx-app-card ${wide ? "is-wide" : ""}`} key={k} data-service={k}>
        <div className="sx-app-card-top">
          <span className="sx-logo">
            {k === "blotato" ? <ServiceLogo kind="blotato" /> : <SettingsIcon name={k === "webhook" ? "bolt" : "tools"} size={20} strokeWidth={1.8} />}
          </span>
          {matches.length ? (
            <span className="sx-state">
              <i className="sx-dot ok" />
              {matches.length > 1 ? `${matches.length} connected` : "Connected"}
            </span>
          ) : top}
        </div>
        <div className="sx-app-card-foot">
          <b>{KIND[k].title}</b>
          {matches.length ? (
            <ServiceCardMenu kind={k} items={matches} onEdit={edit} onAdd={() => start(k)} onDisconnect={(s) => void disconnect(s)} />
          ) : (
            <button className={`sx-btn ${k === "blotato" ? "is-main" : ""}`} onClick={() => start(k)}>
              Connect
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {error && (
        <p className="nami-settings-error sx-top-error" role="alert">
          {error}
        </p>
      )}

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Posting</h3>
          {list.length > 0 && posting && (
            <label className="sx-ask">
              <span>Ask before posting</span>
              <button
                className={`nami-settings-switch ${posting.askBeforePosting !== false ? "on" : ""}`}
                role="switch"
                aria-checked={posting.askBeforePosting !== false}
                aria-label="Ask before posting"
                onClick={() => set({ askBeforePosting: !posting.askBeforePosting })}
              />
            </label>
          )}
        </div>
        <div className="sx-grid">
          {card(
            "blotato",
            <span className="sx-mini" aria-hidden="true">
              {PAGE_APPS.map((a) => (
                <AppIcon key={a} app={a} className="sx-plat" />
              ))}
            </span>,
            true,
          )}
        </div>
      </section>

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Custom</h3>
        </div>
        <div className="sx-grid">
          {CUSTOM.map((k) =>
            card(
              k,
              k === "webhook" ? (
                <span className="sx-mini" aria-hidden="true">
                  <span className="sx-flow" title="n8n">
                    <BrandGlyph name="n8n" size={14} />
                  </span>
                  <span className="sx-flow" title="Make">
                    <BrandGlyph name="make" size={14} />
                  </span>
                </span>
              ) : null,
            ),
          )}
        </div>
      </section>

      {channels.length > 0 && (
        <section className="sx-sec">
          <div className="sx-head">
            <h3>Channels</h3>
          </div>
          {channels.map((c) => (
            <div className="sx-row sx-chan" key={c.key}>
              <AppIcon app={c.app} className="sx-plat" />
              <b title={`${APP_NAMES[c.app]}${c.handle ? ` · ${c.handle}` : ""}`}>
                {c.handle || APP_NAMES[c.app]}
              </b>
              {multiConnection && <span className="sx-chan-meta">{c.connectionName}</span>}
              <div className="sx-right">
                <button
                  className={`nami-settings-switch ${c.on ? "on" : ""}`}
                  role="switch"
                  aria-checked={c.on}
                  aria-label={`${APP_NAMES[c.app]}${c.handle ? ` · ${c.handle}` : ""} through ${c.connectionName}`}
                  onClick={() => set({ channel: c.key, on: !c.on })}
                />
              </div>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** Add or edit Webhook / Your own API inline inside the Settings pane. */
function SenderSetup({
  start,
  onClose,
  onSaved,
}: {
  start: Partial<SenderView>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [s, setS] = useState<Partial<SenderView>>(start);
  const [key, setKey] = useState<string | undefined>(undefined);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<"" | "test" | "save" | "delete">("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [payload, setPayload] = useState<unknown>(null);

  const kind = (s.kind ?? "custom") as "custom" | "webhook";
  const set = (v: Partial<SenderView>) => {
    setS((x) => ({ ...x, ...v }));
    setTest(null);
  };
  const keyed = s.authKind !== "none";
  const sameLink =
    !!start.id &&
    key === undefined &&
    s.url === start.url &&
    s.authKind === start.authKind &&
    (s.headerName ?? "") === (start.headerName ?? "");

  useEffect(() => {
    if (preview && !payload) {
      void window.nami
        .call("publishingPreview", { apps: s.apps })
        .then((p: unknown) => setPayload(p ?? "none"))
        .catch(() => setPayload("none"));
    }
  }, [preview]);

  const run = async (what: "test" | "save" | "delete", fn: () => Promise<void>) => {
    setBusy(what);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
    } finally {
      setBusy("");
    }
  };

  const example =
    payload && payload !== "none"
      ? payload
      : {
          project: "My video",
          when: "2026-11-27T09:00:00+08:00",
          cover: "publish-files/cover-b.jpg",
          posts: [
            { app: "youtube", title: "…", text: "…", privacy: "Public" },
            { app: "tiktok", text: "…" },
          ],
        };

  return (
    <div className="sx-subform">
      <div className="sx-two">
        <label className="sx-field">
          <b>Name</b>
          <input
            autoFocus
            value={s.name ?? ""}
            maxLength={60}
            placeholder={kind === "webhook" ? "My n8n" : "My poster"}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label className="sx-field">
          <b>Send to</b>
          <input
            className="mono"
            value={s.url ?? ""}
            placeholder={kind === "webhook" ? "https://n8n.example.com/webhook/namicut" : "https://example.com/api/publish"}
            onChange={(e) => set({ url: e.target.value })}
          />
        </label>
      </div>

      <section className="sx-sec is-compact">
        <div className="sx-row is-top-clean">
          <b>Key type</b>
          <div className="sx-right">
            <select
              className="sx-select"
              aria-label="Key type"
              value={s.authKind ?? "bearer"}
              onChange={(e) => set({ authKind: e.target.value as SenderView["authKind"] })}
            >
              <option value="none">None</option>
              <option value="bearer">Bearer token</option>
              <option value="header">Custom header</option>
            </select>
          </div>
        </div>
        {s.authKind === "header" && (
          <div className="sx-keyline sx-inline-fields">
            <label className="sx-field">
              <b>Header name</b>
              <input
                value={s.headerName ?? ""}
                placeholder="X-Api-Key"
                onChange={(e) => set({ headerName: e.target.value })}
              />
            </label>
            <label className="sx-field">
              <b>Key</b>
              <input
                type="password"
                autoComplete="off"
                value={key ?? ""}
                placeholder={s.hasKey && key === undefined ? "Key set — type to replace" : "Paste your key"}
                onChange={(e) => {
                  setKey(e.target.value);
                  setTest(null);
                }}
              />
            </label>
          </div>
        )}
        {s.authKind === "bearer" && (
          <div className="sx-keyline sx-inline-fields">
            <label className="sx-field">
              <b>Bearer token</b>
              <input
                type="password"
                autoComplete="off"
                value={key ?? ""}
                placeholder={s.hasKey && key === undefined ? "Key set — type to replace" : "Paste your token"}
                onChange={(e) => {
                  setKey(e.target.value);
                  setTest(null);
                }}
              />
            </label>
          </div>
        )}
        <div className="sx-row">
          <b>Test</b>
          <div className="sx-right">
            {busy === "test" ? (
              <span className="sx-state">
                <i className="sx-spin" />
                Sending…
              </span>
            ) : (
              test && (
                <span className={`sx-state ${test.ok ? "" : "is-error"}`}>
                  {test.ok ? (
                    <>
                      <i className="sx-tick">
                        <SettingsIcon name="check" size={18} strokeWidth={2.2} />
                      </i>
                      {test.status} OK ({ms(test.ms)})
                    </>
                  ) : (
                    test.error ?? "Failed"
                  )}
                </span>
              )
            )}
            <button
              className="sx-btn"
              disabled={!!busy || !s.url || !s.name || !s.apps?.length || (keyed && !key && !s.hasKey)}
              onClick={() =>
                void run("test", async () => {
                  setTest(
                    await window.nami.call("publishingTest", {
                      sender: s,
                      ...(key !== undefined ? { key } : {}),
                    }),
                  );
                })
              }
            >
              Send a test
            </button>
          </div>
        </div>
      </section>

      <section className="sx-sec is-compact">
        <div className="sx-head">
          <h3>Post to</h3>
        </div>
        <div className="sx-chips">
          {PAGE_APPS.map((a) => {
            const on = !!s.apps?.includes(a);
            return (
              <button
                key={a}
                className={on ? "on" : ""}
                aria-pressed={on}
                onClick={() =>
                  set({ apps: on ? s.apps!.filter((x) => x !== a) : [...(s.apps ?? []), a] })
                }
              >
                <AppIcon app={a} className="sx-plat" />
                {APP_NAMES[a]}
              </button>
            );
          })}
        </div>
      </section>

      <button className="pub-disclosure sx-disclosure" aria-expanded={preview} onClick={() => setPreview(!preview)}>
        <span className={`pub-caret ${preview ? "open" : ""}`} aria-hidden="true" />
        See what NamiCut sends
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

      {error && (
        <p className="nami-settings-error" role="alert">
          {error}
        </p>
      )}

      <div className="sx-foot">
        {start.id && (
          <button
            className="sx-btn is-danger"
            disabled={!!busy}
            onClick={() =>
              void run("delete", async () => {
                await window.nami.call("publishingDelete", { id: start.id });
                onSaved();
              })
            }
          >
            Disconnect
          </button>
        )}
        <span className="sx-spacer" />
        <button className="sx-btn is-plain" disabled={!!busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="sx-btn is-main"
          disabled={!!busy || !s.name || !s.apps?.length || !(test?.ok || sameLink)}
          title={test?.ok || sameLink ? "" : "Send a test first"}
          onClick={() =>
            void run("save", async () => {
              await window.nami.call("publishingSave", {
                sender: s,
                ...(key !== undefined ? { key } : {}),
              });
              onSaved();
            })
          }
        >
          {busy === "save" ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
