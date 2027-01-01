import React, { useEffect, useRef, useState } from "react";
import { APP_VERSION, NAMICUT_URLS, openExternalLink, useUpdates } from "./settings-ui";
import { BrandGlyph, SettingsIcon } from "./settings-icons";
import { toast } from "./toast";
import "./update-notice.css";

const plain = (e: any) => toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
const answer = (action: "later" | "news" | "star") => void window.nami.call("updateNotice", { action }).catch(plain);
const restart = () => void window.nami.call("updateInstall").catch(plain);

/** Top bar: there while a downloaded update waits. */
export function UpdateButton() {
  const view = useUpdates();
  const last = useRef(view?.phase);
  useEffect(() => {
    if (last.current === "installing" && view?.phase === "error" && view.message) toast(view.message);
    last.current = view?.phase;
  }, [view?.phase]);
  if (!view?.next || (view.phase !== "ready" && view.phase !== "installing")) return null;
  return (
    <button className="home-button topbar-update" aria-label="Restart to update" data-tip={`Restart to update to ${view.next.version}`}
      data-more={view.blocked || undefined} aria-disabled={!!view.blocked || view.phase === "installing"}
      onClick={() => { if (view.blocked) toast(view.blocked); else if (view.phase === "ready") restart(); }}>
      <SettingsIcon name="refresh" size={14} strokeWidth={2} />
      <span className="tb-label">Update</span>
    </button>
  );
}

/** Home, bottom right, one card: downloading, ready, then what the update changed. It stays until it is closed. */
export function UpdateCard() {
  const view = useUpdates();
  // Closing the download only hides its progress. The card comes back when the update is ready.
  const [quiet, setQuiet] = useState("");
  if (view?.next && view.phase === "downloading" && quiet !== view.next.version) {
    const percent = view.percent ?? 0;
    return (
      <section className="update-card" aria-label="Downloading update">
        <header>
          <span className="update-logo"><img src="./brand-mark.svg" alt="" draggable={false} /></span>
          <div className="update-progress">
            <h4>{percent < 100 ? "Downloading" : "Preparing"} NamiCut {view.next.version}</h4>
            <span className="update-bar" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><i style={{ width: `${percent}%` }} /></span>
          </div>
          <span className="update-percent">{percent}%</span>
          <button className="update-close" aria-label="Close" onClick={() => setQuiet(view.next!.version)}><SettingsIcon name="close" size={14} strokeWidth={2} /></button>
        </header>
      </section>
    );
  }
  const waiting = view?.phase === "ready" || view?.phase === "installing";
  if (view?.next && waiting && !view.later)
    return (
      <section className="update-card" role="status" aria-label="Update ready">
        <header>
          <span className="update-logo"><img src="./brand-mark.svg" alt="" draggable={false} /></span>
          <h4>{view.phase === "installing" ? `Updating to NamiCut ${view.next.version}` : `NamiCut ${view.next.version} is ready`}</h4>
          <button className="update-button is-main" disabled={!!view.blocked || view.phase === "installing"} title={view.blocked || undefined} onClick={restart}>
            <SettingsIcon name="refresh" size={14} strokeWidth={2} />
            {view.phase === "installing" ? "Restarting…" : "Restart to update"}
          </button>
          {view.phase === "ready" && <button className="update-close" aria-label="Close" onClick={() => answer("later")}><SettingsIcon name="close" size={14} strokeWidth={2} /></button>}
        </header>
      </section>
    );
  if (!view?.news) return null;
  return (
    <section className="update-card is-news" aria-label="What's new">
      <header>
        <span className="update-logo"><img src="./brand-mark.svg" alt="" draggable={false} /></span>
        <h4>New in NamiCut {view.version || APP_VERSION}</h4>
        <button className="update-close" aria-label="Close" onClick={() => answer("news")}><SettingsIcon name="close" size={14} strokeWidth={2} /></button>
      </header>
      <ul>
        {view.news.items.map((item) => <li key={item}><SettingsIcon name="check" size={16} strokeWidth={2.2} /><span>{item}</span></li>)}
      </ul>
      <button className="update-link" onClick={() => openExternalLink(NAMICUT_URLS.changelog)}>
        See all changes
        <SettingsIcon name="out" size={13} strokeWidth={2} />
      </button>
      {view.news.star && (
        <footer>
          <BrandGlyph name="github" size={20} />
          <b>Enjoying NamiCut?</b>
          <button className="update-button" onClick={() => { openExternalLink(NAMICUT_URLS.github); answer("star"); }}>
            <SettingsIcon name="star" size={14} strokeWidth={2} className="is-star" />
            Star on GitHub
          </button>
        </footer>
      )}
    </section>
  );
}
