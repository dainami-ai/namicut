import React, { useEffect, useState } from "react";
import type { AccountView } from "../account";
import { suggestedName } from "../../accounts/identity";

export function ProfileAvatar({
  name,
  large = false,
}: {
  name: string;
  large?: boolean;
}) {
  return (
    <span
      className={`nami-profile-avatar ${large ? "is-large" : ""}`}
      aria-hidden="true"
    >
      {name.trim() ? (
        Array.from(name.trim())[0].toLocaleUpperCase()
      ) : (
        <svg
          width={large ? 26 : 18}
          height={large ? 26 : 18}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        >
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20v-1a7 7 0 0 1 14 0v1" />
        </svg>
      )}
    </span>
  );
}

export function useProfile() {
  const [view, set] = useState<AccountView>();
  useEffect(() => {
    if (!window.nami) return;
    let revision = 0;
    const unsubscribe = window.nami.subscribe((event: any) => {
      if (event?.type === "account") {
        revision++;
        set(event.view);
      }
    });
    const refresh = () => {
      const current = ++revision;
      void window.nami.call("accountState", {}).then((v: AccountView) => {
        if (revision === current) set(v);
      }).catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      revision++;
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, []);
  // Keep the old guest label and each signed-in account's nickname separate.
  const key = view?.email ? (view.profileKey && "namiProfileName:" + view.profileKey) : "namiProfileName";
  const [revision, update] = useState(0);
  useEffect(() => {
    const refresh = () => update(value => value + 1);
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);
  const nickname = React.useMemo(() => key ? localStorage.getItem(key) || "" : "", [key, revision]);
  const fallback = view?.email ? suggestedName(view.email) : "";
  function save(value: string) {
    if (!key) return;
    if (value && value !== fallback) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    update(current => current + 1);
  }
  return {view, key, name: nickname || fallback, fallback, save};
}

export type Profile = ReturnType<typeof useProfile>;

export function AccountSettings({profile}: {profile: Profile}) {
  const {view, name, fallback} = profile;
  const [draft, edit] = useState<string>();
  const [error, setError] = useState("");
  function call(method: string) {
    setError("");
    void window.nami.call(method, {}).catch(() => setError("Couldn’t open your account."));
  }
  return (
    <section className="nami-settings-profile nami-account" aria-label="NamiCut account">
      <div className="nami-settings-row">
        <div className="nami-profile-summary">
          <ProfileAvatar name={name} large />
          <div>
            <div className="nami-profile-title">
              <h3>{name || (view?.enabled ? "Guest" : "Local profile")}</h3>
              {profile.key && !view?.pending && <button className="nami-edit-name" aria-label="Edit display name"
                title="Edit display name" aria-expanded={draft !== undefined}
                onClick={() => { edit(draft === undefined ? name : undefined); setError(""); }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1ZM14 6l4 4"/>
                </svg>
              </button>}
            </div>
            <p role="status">{view?.pending ? <>Match <strong>{view.pending}</strong> in your browser</>
              : view?.email || (view?.enabled ? "Sign in to link this device" : "Stored on this device")}</p>
            {view?.temporary && <p>This session only</p>}
          </div>
        </div>
        {view?.enabled && <span className="nami-account-actions">
          {view.pending ? <button onClick={() => call("accountCancel")}>Cancel</button>
            : view.email ? <>
              <button onClick={() => call(view.offline ? "accountState" : "accountManage")}>
                {view.offline ? "Retry" : <>Manage devices<svg width="14" height="14" viewBox="0 0 24 24"
                  fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M6 18 18 6M7 6h11v11"/></svg></>}
              </button>
              <button onClick={() => call("accountSignOut")}>Sign out</button>
            </> : <button className="nami-sign-in" onClick={() => {edit(undefined); call("accountStart");}}>Sign in</button>}
        </span>}
      </div>
      {draft !== undefined && <form onSubmit={e => {
        e.preventDefault();
        try {
          profile.save(draft.trim());
          edit(undefined);
          setError("");
        } catch {
          setError("Couldn’t save your display name.");
        }
      }} onKeyDown={e => {
        if (e.key === "Escape") { e.stopPropagation(); edit(undefined); }
      }}>
        <label htmlFor="nami-display-name">Display name on this device</label>
        <div className="nami-profile-name-row">
          <input id="nami-display-name" autoFocus autoComplete="nickname" maxLength={80}
            placeholder={fallback || "Your name"} value={draft} onChange={e => edit(e.target.value)} />
          <button type="button" onClick={() => edit(undefined)}>Cancel</button>
          <button type="submit" disabled={draft.trim() === name}>Save</button>
        </div>
      </form>}
      {(error || view?.message) && <p role="alert">{error || view?.message}</p>}
    </section>
  );
}
