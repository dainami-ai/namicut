import React, { useEffect, useState } from "react";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import type { Channel } from "../../../packages/project-core/posting";
import { AppIcon, ServiceLogo } from "./app-logos";
import { Pop, useMenu } from "./layer";
import { BrandGlyph, SettingsIcon } from "./settings-icons";
import type { SettingsSubHeader } from "./settings-ui";
import "./publishing-settings.css";
import "./post-tab.css";

type Kind = "blotato" | "upload-post" | "webhook" | "custom";
type Provider = "upload-post" | "blotato";
type Target = { account: string; label: string; page?: string; pageLabel?: string; profile?: string };
const tid = (t: Target) => [t.profile, t.account, t.page].filter(Boolean).join("/");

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

type FoundAccount = {
  app: PageApp;
  id: string;
  label: string;
  profile?: string;
  expired?: boolean;
  pages?: { id: string; label: string }[];
};
type Found = { profiles?: { id: string; label: string }[]; accounts: FoundAccount[] };
type TestResult = {
  ok: boolean;
  status: number;
  ms: number;
  error?: string;
  posts: { app: string; status: string }[];
  sample: string;
  found?: Found;
};

const KINDS: readonly Kind[] = ["blotato", "upload-post", "webhook", "custom"];

const KIND: Record<Kind, { title: string }> = {
  blotato: { title: "Blotato" },
  "upload-post": { title: "Upload-Post" },
  webhook: { title: "Webhook" },
  custom: { title: "Your own API" },
};

const isProvider = (k: unknown): k is Provider => k === "upload-post" || k === "blotato";

/** Where to find the key and where to fix an expired account, per provider. */
const WHERE: Record<
  Provider,
  { key: string; reconnect: string; keyUrl: string; accountsUrl: string; signUpUrl: string; note: string }
> = {
  "upload-post": {
    key: "Upload-Post → API Keys",
    reconnect: "Upload-Post → Manage Users",
    keyUrl: "https://app.upload-post.com/api-keys",
    accountsUrl: "https://app.upload-post.com/manage-users",
    signUpUrl: "https://www.upload-post.com/?linkId=lp_144414&sourceId=dainami-ai&tenantId=upload-post-app",
    note: "Make a profile there and connect your apps to it.",
  },
  blotato: {
    key: "Blotato → Settings → API",
    reconnect: "Blotato → Accounts",
    keyUrl: "https://my.blotato.com/settings/api",
    accountsUrl: "https://my.blotato.com/accounts",
    signUpUrl: "https://blotato.com/?ref=dainamiai",
    note: "The API needs a paid Blotato plan. Making a key during the free trial starts the paid plan.",
  },
};

const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});
const NEEDS_PAGE: Partial<Record<PageApp, { what: string; required: boolean }>> = {
  facebook: { what: "Page", required: true },
  pinterest: { what: "Board", required: true },
  linkedin: { what: "Page", required: false },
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
    setEditing(
      isProvider(k)
        ? { kind: k, authKind: "header", apps: [], name: KIND[k].title, url: "", targets: {} }
        : {
            kind: k,
            authKind: k === "custom" ? "bearer" : "none",
            apps: ["youtube", "tiktok", "instagram"],
            name: "",
            url: "",
          },
    );
  };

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
    return isProvider(editing.kind) ? (
      <ProviderSetup
        key={editing.id ?? editing.kind}
        start={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          void load();
        }}
      />
    ) : (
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

  function renderLogo(k: Kind) {
    if (isProvider(k)) {
      return (
        <span className="sx-logo">
          <ServiceLogo kind={k} />
        </span>
      );
    }
    return (
      <span className="sx-logo">
        <SettingsIcon name={k === "webhook" ? "bolt" : "tools"} size={20} strokeWidth={1.8} />
      </span>
    );
  }

  function renderTopRight(k: Kind, connected: SenderView[]) {
    if (connected.length) {
      return (
        <span className="sx-state">
          <i className="sx-dot ok" />
          {connected.length > 1 ? `${connected.length} connected` : "Connected"}
        </span>
      );
    }
    if (isProvider(k)) {
      return (
        <span className="sx-mini" aria-hidden="true">
          <AppIcon app="youtube" className="sx-plat" />
          <AppIcon app="instagram" className="sx-plat" />
          <AppIcon app="tiktok" className="sx-plat" />
        </span>
      );
    }
    if (k === "webhook") {
      return (
        <span className="sx-mini" aria-hidden="true">
          <span className="sx-flow" title="n8n">
            <BrandGlyph name="n8n" size={14} />
          </span>
          <span className="sx-flow" title="Make">
            <BrandGlyph name="make" size={14} />
          </span>
        </span>
      );
    }
    return null;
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
          {KINDS.map((k) => {
            const matches = list.filter((s) => s.kind === k);
            const connected = matches.length > 0;
            return (
              <div className="sx-app-card" key={k} data-service={k}>
                <div className="sx-app-card-top">
                  {renderLogo(k)}
                  {renderTopRight(k, matches)}
                </div>
                <div className="sx-app-card-foot">
                  <b>{KIND[k].title}</b>
                  {connected ? (
                    <ServiceCardMenu
                      kind={k}
                      items={matches}
                      onEdit={(s) => setEditing(s)}
                      onAdd={() => start(k)}
                      onDisconnect={(s) => void disconnect(s)}
                    />
                  ) : (
                    <button className="sx-btn" onClick={() => start(k)}>
                      Connect
                    </button>
                  )}
                </div>
              </div>
            );
          })}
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

function optionsOf(found: Found, app: PageApp): Target[] {
  return found.accounts
    .filter((a) => a.app === app)
    .flatMap((a): Target[] => {
      const base: Target = { account: a.id, label: a.label, ...(a.profile ? { profile: a.profile } : {}) };
      const need = NEEDS_PAGE[app];
      const pages = (a.pages ?? []).map((p) => ({ ...base, page: p.id, pageLabel: p.label }));
      return !need ? [base] : need.required ? pages : [base, ...pages];
    });
}

/** Add or edit Upload-Post / Blotato inline inside the Settings pane. */
function ProviderSetup({
  start,
  onClose,
  onSaved,
}: {
  start: Partial<SenderView>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const kind = start.kind as Provider;
  const name0 = KIND[kind].title;
  const [name, setName] = useState(start.name ?? name0);
  const [key, setKey] = useState<string | undefined>(undefined);
  const [test, setTest] = useState<TestResult | null>(null);
  const [targets, setTargets] = useState<Partial<Record<PageApp, Target[]>>>(start.targets ?? {});
  const [busy, setBusy] = useState<"" | "test" | "save" | "delete">("");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<string | null>(null);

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

  const found = test?.ok ? test.found : undefined;

  const check = (k?: string) =>
    run("test", async () => {
      const r: TestResult = await window.nami.call("publishingTest", {
        sender: { id: start.id, kind, name },
        ...(k !== undefined ? { key: k } : {}),
      });
      setTest(r);
      if (!r.ok || !r.found) return;
      setTargets((t) => {
        const next: Partial<Record<PageApp, Target[]>> = {};
        for (const app of PAGE_APPS) {
          const keep = optionsOf(r.found!, app).filter((o) =>
            (t[app] ?? []).some((x) => tid(x) === tid(o)),
          );
          if (keep.length) next[app] = keep;
        }
        return next;
      });
    });

  useEffect(() => {
    if (start.id && start.hasKey) void check();
  }, []);

  const apps = PAGE_APPS.filter((a) => targets[a]?.length);
  const keyChanged = key !== undefined;
  const keyOk = !!test?.ok || (!!start.id && !keyChanged && !!start.hasKey);
  const canSave = !busy && !!name.trim() && apps.length > 0 && keyOk;
  const saveHint = !keyOk ? "Check the key first" : !apps.length ? "Switch on at least one channel" : "";
  const profiles = new Set((found?.accounts ?? []).flatMap((a) => (a.profile ? [a.profile] : [])));

  const tick = (app: PageApp, o: Target, on: boolean) =>
    setTargets((t) => {
      const rest = (t[app] ?? []).filter(
        (x) => tid(x) !== tid(o) && !(on && kind === "upload-post" && x.profile === o.profile),
      );
      const list = on ? [...rest, o] : rest;
      return { ...t, [app]: list.length ? list : undefined };
    });

  const sender = {
    id: start.id,
    kind,
    name: name.trim(),
    authKind: "header",
    targets: Object.fromEntries(apps.map((a) => [a, targets[a]])),
    apps,
  };

  useEffect(() => {
    if (preview !== null) {
      void window.nami
        .call("publishingPreview", { sender })
        .then((p: string | null) => setPreview(p || "Switch on at least one channel to see the request."))
        .catch(() => setPreview(""));
    }
  }, [preview !== null, JSON.stringify(targets)]);

  const expired = (found?.accounts ?? []).filter((a) => a.expired);
  const missingApps = found ? PAGE_APPS.filter((app) => !optionsOf(found, app).length) : [];

  return (
    <div className="sx-subform">
      {!start.id && (
        <div className="sx-links">
          <button className="sx-link" onClick={() => openLink(WHERE[kind].signUpUrl)}>
            <b>Sign up</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
          <button className="sx-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>
            <b>Link channels</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
          <button className="sx-link" onClick={() => openLink(WHERE[kind].keyUrl)}>
            <b>Get your key</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
        </div>
      )}

      <div className="sx-keyline">
        <label className="sx-field">
          <b>API key</b>
          <input
            autoFocus={!start.id}
            type="password"
            autoComplete="off"
            value={key ?? ""}
            placeholder={
              start.hasKey && key === undefined
                ? "Key set — type to replace"
                : `Paste key from ${WHERE[kind].key}`
            }
            onChange={(e) => {
              setKey(e.target.value);
              setTest(null);
            }}
          />
        </label>
        {busy === "test" ? (
          <span className="sx-state">
            <i className="sx-spin" />
            Checking…
          </span>
        ) : test?.ok ? (
          <span className="sx-state">
            <i className="sx-tick">
              <SettingsIcon name="check" size={18} strokeWidth={2.2} />
            </i>
            Key works
          </span>
        ) : (
          <button
            className="sx-btn"
            disabled={!!busy || (!key && !start.hasKey)}
            onClick={() => void check(key)}
          >
            Check key
          </button>
        )}
      </div>

      {test && !test.ok && (
        <p className="nami-settings-error sx-top-error" role="alert">
          {test.error ?? "Key check failed."}
        </p>
      )}
      {!start.id && <p className="sx-note-line">{WHERE[kind].note}</p>}

      {start.id && (
        <div className="sx-keyline sx-inline-fields">
          <label className="sx-field">
            <b>Connection name</b>
            <input value={name} maxLength={60} placeholder={name0} onChange={(e) => setName(e.target.value)} />
          </label>
        </div>
      )}

      {found && (
        <section className="sx-sec is-compact">
          <div className="sx-head">
            <h3>Channels</h3>
            {expired.length > 0 && (
              <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>
                Reconnect expired in {name0} ↗
              </button>
            )}
          </div>
          {PAGE_APPS.flatMap((app) =>
            optionsOf(found, app).map((o) => {
              const isOn = (targets[app] ?? []).some((x) => tid(x) === tid(o));
              const acct = found.accounts.find(
                (a) => a.app === app && a.id === o.account && (a.profile ?? "") === (o.profile ?? ""),
              );
              const what = `${o.pageLabel ?? o.label}${o.profile && profiles.size > 1 ? ` · ${o.profile}` : ""}`;
              return (
                <div className="sx-row sx-chan" key={`${app}/${tid(o)}`}>
                  <AppIcon app={app} className="sx-plat" />
                  <b title={`${APP_NAMES[app]} · ${what}`}>{what}</b>
                  {acct?.expired && (
                    <span className="sx-state is-error">Expired</span>
                  )}
                  <div className="sx-right">
                    <button
                      className={`nami-settings-switch ${isOn ? "on" : ""}`}
                      role="switch"
                      aria-checked={isOn}
                      aria-label={`Post to ${APP_NAMES[app]} · ${what}`}
                      onClick={() => tick(app, o, !isOn)}
                    />
                  </div>
                </div>
              );
            }),
          )}
          {missingApps.length > 0 && (
            <div className="sx-missing-channels">
              <span className="sx-mini">
                {missingApps.map((app) => (
                  <AppIcon key={app} app={app} className="sx-plat is-dim" />
                ))}
              </span>
              <button className="pack-inline-link" onClick={() => openLink(WHERE[kind].accountsUrl)}>
                Connect more in {name0} ↗
              </button>
            </div>
          )}
        </section>
      )}

      <button
        className="pub-disclosure sx-disclosure"
        aria-expanded={preview !== null}
        onClick={() => setPreview(preview === null ? "" : null)}
      >
        <span className={`pub-caret ${preview !== null ? "open" : ""}`} aria-hidden="true" />
        See what NamiCut sends
      </button>
      {preview !== null && <pre className="pub-preview">{preview || "…"}</pre>}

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
          disabled={!canSave}
          title={canSave ? "" : saveHint}
          onClick={() =>
            void run("save", async () => {
              await window.nami.call("publishingSave", {
                sender,
                ...(keyChanged ? { key } : {}),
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
