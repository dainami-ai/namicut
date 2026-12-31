import React, { useEffect, useState } from "react";
import { PAGE_APPS, APP_NAMES } from "../../../packages/project-core/page";
import type { Channel } from "../../../packages/project-core/posting";
import { onApp } from "./app-events";
import { AppIcon, LogoState, ServicePic } from "./app-logos";
import { Pop, useMenu } from "./layer";
import { KINDS, KIND_TITLE, connectAccounts, type Kind, type Sender } from "./connect-accounts";
import { SettingsIcon } from "./settings-icons";
import "./publishing-settings.css";
import "./post-tab.css";

function ServiceCardMenu({
  kind,
  items,
  onEdit,
  onAdd,
  onDisconnect,
}: {
  kind: Kind;
  items: Sender[];
  onEdit: (s: Sender) => void;
  onAdd: () => void;
  onDisconnect: (s: Sender) => void;
}) {
  const menu = useMenu();
  const single = items.length === 1 ? items[0] : null;
  return (
    <span ref={menu.anchor}>
      <button
        className="sx-ghost"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={`Options for ${KIND_TITLE[kind]}`}
        title="Options"
        onClick={menu.toggle}
      >
        <SettingsIcon name="dots" size={18} strokeWidth={2.4} />
      </button>
      <Pop m={menu} right className="sx-pop-menu" label={`${KIND_TITLE[kind]} options`}>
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

/**
 * Settings → Integrations. "Post with": one row per way to post (Blotato with the apps it posts to, a webhook, your
 * own API). "Accounts": every account they reach, each with its state as a badge on its logo. Connecting, editing and
 * reconnecting all open the Connect accounts pop-up.
 */
export function PostingSettings() {
  const [list, setList] = useState<Sender[]>([]);
  const [posting, setPosting] = useState<{ askBeforePosting: boolean; channels: Channel[] } | null>(null);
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

  // Main says "posting" when a check finds a key or an account broken (or working again).
  useEffect(() => {
    void load();
    return onApp((e: any) => { if (e.type === "posting") void load(); });
  }, []);

  const set = (change: { askBeforePosting?: boolean; channel?: string; on?: boolean }) =>
    void window.nami
      .call("postingSet", change)
      .then((p) => {
        setPosting(p);
        window.dispatchEvent(new Event("namicut:posting"));
      })
      .catch(fail);

  const connect = (r: { id?: string; kind?: Kind; fresh?: boolean } = {}) => {
    setError("");
    void connectAccounts({ ...r, onSaved: () => void load() });
  };

  async function disconnect(s: Sender) {
    setError("");
    try {
      await window.nami.call("publishingDelete", { id: s.id });
      await load();
    } catch (e) {
      fail(e);
    }
  }

  const channels = posting?.channels ?? [];
  const multiConnection = list.length > 1;
  const reconnect = (id: string) => (
    <>
      <span className="sx-state">Needs reconnect</span>
      <button className="sx-btn" onClick={() => connect({ id })}>
        Reconnect
      </button>
    </>
  );

  return (
    <>
      {error && (
        <p className="nami-settings-error sx-top-error" role="alert">
          {error}
        </p>
      )}

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Post with</h3>
        </div>
        {KINDS.map((k) => {
          const matches = list.filter((s) => s.kind === k);
          // A connection whose key the service refused.
          const dead = matches.find((s) => channels.some((c) => c.connectionId === s.id && c.keyDead));
          const logo = (
            <span className="sx-logo">
              <ServicePic kind={k} />
            </span>
          );
          return (
            <div className="sx-row sx-chan sx-svc" key={k} data-service={k}>
              {matches.length ? <LogoState bad={!!dead}>{logo}</LogoState> : logo}
              <b>{KIND_TITLE[k]}</b>
              <span className="sx-posts-to">
                {k === "blotato" && PAGE_APPS.map((a) => <AppIcon key={a} app={a} title={APP_NAMES[a]} />)}
              </span>
              <div className="sx-right">
                {dead ? reconnect(dead.id) : matches.length > 0 && <span className="sx-state">{matches.length > 1 ? `${matches.length} connected` : "Connected"}</span>}
                {matches.length ? (
                  <ServiceCardMenu kind={k} items={matches} onEdit={(s) => connect({ id: s.id })} onAdd={() => connect({ kind: k, fresh: true })} onDisconnect={(s) => void disconnect(s)} />
                ) : (
                  <button className={`sx-btn ${k === "blotato" ? "is-main" : ""}`} onClick={() => connect({ kind: k })}>
                    Connect
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {list.length > 0 && posting && (
        <section className="sx-sec">
          <div className="sx-head">
            <h3>Accounts</h3>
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
          </div>
          {channels.map((c) => {
            const name = `${APP_NAMES[c.app]}${c.handle ? ` · ${c.handle}` : ""}`;
            // A refused key breaks every account at once: the service row above carries Reconnect, these show the badge.
            const bad = !!(c.keyDead || c.gone);
            return (
              <div className="sx-row sx-chan" key={c.key}>
                <LogoState bad={bad}>
                  <AppIcon app={c.app} className="sx-plat" />
                </LogoState>
                <b title={name}>{c.handle || APP_NAMES[c.app]}</b>
                {multiConnection && <span className="sx-chan-meta">{c.connectionName}</span>}
                <div className="sx-right">
                  {c.gone && !c.keyDead ? (
                    reconnect(c.connectionId)
                  ) : (
                    <button
                      className={`nami-settings-switch ${c.on ? "on" : ""}`}
                      role="switch"
                      aria-checked={c.on}
                      aria-label={`${name} through ${c.connectionName}`}
                      onClick={() => set({ channel: c.key, on: !c.on })}
                    />
                  )}
                </div>
              </div>
            );
          })}
          <button className="sx-btn sx-add-account" onClick={() => connect()}>
            <SettingsIcon name="plus" size={14} strokeWidth={2} />
            Add account
          </button>
        </section>
      )}
    </>
  );
}
