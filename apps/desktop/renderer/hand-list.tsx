import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { DeliveryManifest } from "../../../packages/project-core/delivery";
import type { PageApp } from "../../../packages/project-core/page";
import { appName, type Pack, type PackApp } from "../../../packages/project-core/publish-pack";
import type { Route } from "../../../packages/project-core/post-fields";
import { handItems, UPLOAD_PAGE, type HandCover, type HandItem } from "../../../packages/project-core/hand-list";
import { lengthText } from "../../../packages/project-core/posting";
import { AppIcon } from "./app-logos";
import { Dialog } from "./layer";
import { SettingsIcon } from "./settings-icons";
import "./hand-list.css";

/* The hand list: everything you copy or drag yourself. One dialog, two uses: Post by hand and Finish on <app>. */

export type HandSection = {
  key: string; app: PageApp; accountName?: string; items: HandItem[];
  /** Next to the app's name: how the post went (Live, Scheduled, Failed…). */
  badge?: React.ReactNode; error?: string;
  /** Buttons for this app alone, when the dialog holds more than one. */
  actions?: React.ReactNode;
};

const clean = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "");
export const openUpload = (app: PageApp) => void window.nami.call("pageOpenLink", { url: UPLOAD_PAGE[app].url }).catch(() => {});
const coverURL = (projectId: string, path: string) => `nami-media://publish/${projectId}/${encodeURIComponent(path.slice("publish-files/".length))}`;

/** The button that opens the app's own upload page. */
export const UploadButton = ({ app }: { app: PageApp }) => (
  <button className="post-button" onClick={() => openUpload(app)}>{UPLOAD_PAGE[app].label}<SettingsIcon name="out" size={13} strokeWidth={2} /></button>
);

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const t = setTimeout(() => setDone(false), 1200); return () => clearTimeout(t); }, [done]);
  return (
    <button className="post-icon-button" aria-label={`Copy ${label}`} title={done ? "Copied" : "Copy"}
      onClick={() => void navigator.clipboard?.writeText(text).then(() => setDone(true))}>
      {done ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
        : <SettingsIcon name="copy" size={15} strokeWidth={1.9} />}
    </button>
  );
}

/** The video record behind an export id: its file name and length. */
function useExport(exportId: string | null) {
  const [rec, setRec] = useState<{ name: string; duration: number } | null>(null);
  useEffect(() => {
    if (!exportId) return;
    let live = true;
    void window.nami.call("delivery").then((d: DeliveryManifest) => {
      const r = d.exports.find((x) => x.id === exportId);
      if (live && r) setRec({ name: r.path.split(/[\\/]/).pop() ?? "", duration: r.duration });
    }).catch(() => {});
    return () => { live = false; };
  }, [exportId]);
  return rec;
}

/** Items of one app, in one box: labels on one line, contents on one line, buttons on one line. */
export function HandRows({ projectId, items, setError }: { projectId: string; items: HandItem[]; setError: (s: string) => void }) {
  const video = items.find((i) => i.kind === "video");
  const rec = useExport(video?.kind === "video" ? video.exportId : null);
  const file = (action: "drag" | "reveal", kind: "video" | "cover", id: string) =>
    void window.nami.call("handFile", { action, projectId, kind, id }).catch((e: unknown) => setError(clean(e)));
  // Electron starts the drag from the main process; the page's own drag is cancelled.
  const drag = (kind: "video" | "cover", id: string) => (e: React.DragEvent) => { e.preventDefault(); file("drag", kind, id); };
  const folder = (kind: "video" | "cover", id: string) => (
    <button className="post-icon-button" aria-label="Show in Finder" title="Show in Finder" onClick={() => file("reveal", kind, id)}>
      <SettingsIcon name="folder" size={15} strokeWidth={1.9} />
    </button>
  );
  const thumb = (c: HandCover) => (
    <span key={c.id} className={`hl-thumb ${c.picked ? "on" : ""}`} draggable onDragStart={drag("cover", c.path)} title="Drag into an upload">
      <img src={coverURL(projectId, c.path)} alt={`Cover ${c.letter}`} draggable={false} />
      <span className="post-letter">{c.letter}</span>
    </span>
  );
  return (
    <div className="hl-kit">
      {items.map((it) => {
        switch (it.kind) {
          case "video":
            return (
              <div key="video">
                <span className="hl-label">{it.label}</span>
                <span className="hl-file" draggable onDragStart={drag("video", it.exportId)} title="Drag into an upload">
                  <video className="hl-mini" src={`nami-media://export/${it.exportId}#t=1`} muted preload="metadata" draggable={false} />
                  <b>{rec?.name ?? "Video"}</b>
                  {rec && <small>{lengthText(rec.duration)}</small>}
                </span>
                {folder("video", it.exportId)}
              </div>
            );
          case "covers": {
            const shown = it.covers.find((c) => c.picked) ?? it.covers[0];
            return (
              <div key={it.label}>
                <span className="hl-label">{it.label}</span>
                <span className="hl-thumbs">{it.covers.map(thumb)}</span>
                {folder("cover", shown.path)}
              </div>
            );
          }
          case "titles":
            return (
              <div key={it.label} className="top">
                <span className="hl-label">{it.label}</span>
                <span className="hl-vars">
                  {it.titles.map((t) => (
                    <span key={t.letter} className="hl-var">
                      {it.titles.length > 1 && <span className="post-letter">{t.letter}</span>}
                      <span className="hl-t" title={t.text}>{t.text}</span>
                      <CopyButton text={t.text} label={`title ${t.letter}`} />
                    </span>
                  ))}
                </span>
              </div>
            );
          case "text":
            return (
              <div key={it.label + it.text}>
                <span className="hl-label">{it.label}</span>
                <span className="hl-text" title={it.text}>{it.text}</span>
                <CopyButton text={it.text} label={it.label.toLowerCase()} />
              </div>
            );
          case "value":
            return (
              <div key={it.label}>
                <span className="hl-label">{it.label}</span>
                <span className="hl-text">{it.text}</span>
                <span />
              </div>
            );
        }
      })}
    </div>
  );
}

/** The dialog. One section per app; with one app its name sits on a line above the box (or in the title). */
export function HandListDialog({ projectId, title, badge, sections, vertical, footer, note, setError, onClose }: {
  projectId: string; title: string; badge?: React.ReactNode; sections: HandSection[]; vertical: boolean;
  footer: React.ReactNode; note?: string; setError: (s: string) => void; onClose: () => void;
}) {
  // "Finish on YouTube" already names the app: no line for it.
  const named = sections.length === 1 && title.endsWith(appName(sections[0].app, vertical));
  return (
    <Dialog label={title} className="hl-dialog" onClose={onClose}>
      <header>
        <h2>{title}</h2>{badge}<span className="hl-sp" />
        <button className="hl-x" aria-label="Close" onClick={onClose}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div className="hl-body">
        {sections.map((s) => (
          <section key={s.key} className="hl-section">
            {!named && (
              <div className="hl-app">
                <AppIcon app={s.app} /><b>{appName(s.app, vertical)}</b>{s.accountName && <small>{s.accountName}</small>}{s.badge}
                {s.actions && <><span className="hl-sp" />{s.actions}</>}
              </div>
            )}
            {s.error && <p className="hl-why">{s.error}</p>}
            {s.items.length > 0 && <HandRows projectId={projectId} items={s.items} setError={setError} />}
          </section>
        ))}
        {note && <p className="hl-why">{note}</p>}
      </div>
      <footer>{footer}</footer>
    </Dialog>
  );
}

/**
 * Opens the list for one Post-tab row ("Open list"): everything by hand on the By hand route, else only what the
 * route cannot send. `live` shows the Live badge. Returns a function that closes it.
 */
export function openHandList(o: { projectId: string; pack: Pack; row: PackApp; route: Route; vertical?: boolean; live?: boolean; onError?: (s: string) => void }) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => { root.unmount(); host.remove(); };
  const vertical = !!o.vertical, name = appName(o.row.app, vertical);
  const title = o.route === "manual" ? "Post by hand" : `Finish on ${name}`;
  root.render(
    <HandListDialog projectId={o.projectId} title={title} vertical={vertical} onClose={close} setError={o.onError ?? (() => {})}
      badge={o.live && o.route !== "manual" ? <span className="pack-badge ok">Live</span> : undefined}
      sections={[{ key: "row", app: o.row.app, items: handItems(o.route, o.pack, o.row) }]}
      footer={<><UploadButton app={o.row.app} /><span className="hl-sp" /><button className="post-button home-primary" onClick={close}>Done</button></>} />,
  );
  return close;
}
