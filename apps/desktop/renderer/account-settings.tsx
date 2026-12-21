import React, { useEffect, useState } from "react";
import type { AccountView } from "../account";

export function AccountSettings() {
  const [view, set] = useState<AccountView>();
  const [error, setError] = useState("");
  function call(method: string) {
    setError("");
    void window.nami.call(method, {}).catch(() => setError("Couldn’t open your account."));
  }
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
  if (!view?.enabled) return null;
  return (
    <section className="nami-settings-section nami-account" aria-labelledby="nami-account-title">
      <div className="nami-settings-row">
        <div>
          <h3 id="nami-account-title">NamiCut account</h3>
          <p role="status">{view.pending ? <>Confirm <strong>{view.pending}</strong> in your browser</>
            : view.email ? <>{view.email}{view.temporary && " · This session only"}</> : "Signed out"}</p>
        </div>
        <span className="nami-account-actions">
          {view.pending ? <button onClick={() => call("accountCancel")}>Cancel</button>
            : view.email ? <>
              <button onClick={() => call(view.offline ? "accountState" : "accountManage")}>{view.offline ? "Retry" : "Devices"}</button>
              <button onClick={() => call("accountSignOut")}>Sign out</button>
            </> : <button className="nami-sign-in" onClick={() => call("accountStart")}>Sign in</button>}
        </span>
      </div>
      {(error || view.message) && <p role="alert">{error || view.message}</p>}
    </section>
  );
}
