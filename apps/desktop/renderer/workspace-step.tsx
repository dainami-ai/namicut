import React, { useEffect, useState } from "react";
import "./workspace-step.css";

let homeDir: Promise<{ path: string; home: string }> | undefined;
/** The suggested workspace (~/Documents/NamiCut) and the home folder, asked once. */
const workspaceDefault = () => (homeDir ??= window.nami.call("workspaceDefault", {}) as Promise<{ path: string; home: string }>);

export function useHomeDir() {
  const [home, setHome] = useState("");
  useEffect(() => { void workspaceDefault().then((d) => setHome(d.home)).catch(() => {}); }, []);
  return home;
}
/** /Users/me/Documents/NamiCut → ~/Documents/NamiCut */
export const tidyPath = (file: string, home: string) =>
  home && (file === home || file.startsWith(home + "/")) ? "~" + file.slice(home.length) : file;

/** First launch: where projects live. Later this only changes in Settings → Workspace. */
export function WorkspaceStep({ send }: { send: (m: string, a?: any) => Promise<any> }) {
  const [folder, setFolder] = useState(""), [home, setHome] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    void workspaceDefault().then((d) => { setFolder((f) => f || d.path); setHome(d.home); }).catch(() => {});
  }, []);
  return (
    <div className="workspace-step">
      <div className="workspace-step-card" role="dialog" aria-labelledby="workspace-step-title">
        <img className="workspace-step-mark" src="./brand-mark.svg" alt="" />
        <h1 id="workspace-step-title">Workspace</h1>
        <div className="workspace-step-row">
          <input aria-label="Workspace folder" value={tidyPath(folder, home)} title={folder} readOnly />
          <button disabled={busy} onClick={async () => {
            const picked = await send("workspacePick", { path: folder });
            if (picked) setFolder(picked);
          }}>Change…</button>
        </div>
        <div className="workspace-step-foot">
          <button className="home-primary" disabled={busy || !folder} onClick={async () => {
            setBusy(true);
            try { await send("workspace", { path: folder, confirmParent:true }); } finally { setBusy(false); }
          }}>Continue</button>
        </div>
      </div>
    </div>
  );
}
