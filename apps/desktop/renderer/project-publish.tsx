import { words } from "../../../packages/project-core/platform-words";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { PAGE_APPS, blockText, type Block, type Page, type PageApp, type PageOp } from "../../../packages/project-core/page";
import {
  APP_RULES, COMMENT_MAX, LETTERS, addCover, replaceCover, applyPackOps, isEmptyPack, mergePack, packText, rowOf, shapeFrom, startPack,
  type Pack, type PackApp, type PackOp,
} from "../../../packages/project-core/publish-pack";
import { sentFor, sentRows, type PayloadPost, type Post } from "../../../packages/project-core/posts";
import { pendingApps, SCHEDULE_CHANGE_LEAD_MS, unrecordedRows } from "../../../packages/project-core/post-queue";
import {
  HAND, addable, coverTile, dayText, defaultPostTime, exportChoices, lengthText, rowChannels, rowMissing, shapeOf, sizeText, stageBox, startRows,
  type Channel, type ExportChoice,
} from "../../../packages/project-core/posting";
import { PageEditor, PageNotices, useSaved, type DocKind, type MenuItem } from "./page-blocks";
import { useDialogFocus } from "./dialog-focus";
import { Dialog, Opt, Pop, useMenu } from "./layer";
import { Player } from "./post-player";
import { usePublishing, PostResultDialog, sentBadge, whenText, type ReviewView } from "./publish-review";
import { rowFields, valueOf, type Field, type Value } from "../../../packages/project-core/post-fields";
import { goLabel, rowProblem, routeOf } from "../../../packages/project-core/post-send";
import { AppIcon, ServicePic } from "./app-logos";
import { connectAccounts } from "./connect-accounts";
import { onApp } from "./app-events";
import { openHandList } from "./hand-list";
import { handItems } from "../../../packages/project-core/hand-list";
import { RescheduleDialog, UnscheduleDialog, names, takeScheduled, type AskedPost } from "./post-manage-ui";
import "./publish-pack.css";
import "./post-tab.css";

/* ---------- The pack document ---------- */

const PACK_KIND: DocKind<Pack, PackOp> = {
  event: "pack",
  read: (projectId) => window.nami.call("pack", { projectId }).then((r: { pack: Pack }) => r.pack),
  save: (projectId, version, pack) => window.nami.call("packSave", { projectId, version, pack }),
  apply: (p, ops) => applyPackOps(p, ops, { by: "user" }),
  merge: mergePack,
  key: (p) => JSON.stringify([p.videoExportId, p.covers, p.titles, p.apps, p.blocks, p.for]),
  text: (p) => packText(p, { vertical: true }),
};
export type PackDoc = ReturnType<typeof usePack>;
export function usePack(projectId: string) {
  const d = useSaved(projectId, PACK_KIND);
  return { ...d, pack: d.doc };
}

/** Channels from Settings → Integrations, reloaded when the window comes back into focus. */
function useChannels() {
  const [channels, setChannels] = useState<Channel[]>([]);
  useEffect(() => {
    const load = () => void window.nami.call("postingRead").then((r: { channels: Channel[] }) => setChannels(r.channels)).catch(() => {});
    load();
    window.addEventListener("focus", load);
    window.addEventListener("namicut:posting", load);
    // A connection saved or removed anywhere (Connect pop-up, Settings, an agent's door).
    const off = onApp((e: any) => { if (e.type === "posting") load(); });
    return () => { window.removeEventListener("focus", load); window.removeEventListener("namicut:posting", load); off(); };
  }, []);
  return channels;
}

/* ---------- Small pieces ---------- */

const coverURL = (projectId: string, path: string) => `nami-media://publish/${projectId}/${encodeURIComponent(path.slice("publish-files/".length))}`;
const clean = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "");
const Chev = ({ className = "post-chev" }: { className?: string }) => (
  <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
);
const Plus = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
const More = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>;
/** The small pictures in the pickers' tiles (Lucide, ISC). */
const Pic = ({ children }: { children: React.ReactNode }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const PIC = {
  hand: <Pic><path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" /></Pic>,
  plus: <Pic><path d="M5 12h14M12 5v14" /></Pic>,
  send: <Pic><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z" /><path d="m21.854 2.147-10.94 10.939" /></Pic>,
  cal: <Pic><path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" /></Pic>,
  clock: <Pic><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l3.5 2" /></Pic>,
  file: <Pic><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></Pic>,
};
const Cross = () => <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={`post-switch ${on ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); onChange(!on); }} />;
}

/** Pack edits: `edit` takes ops (or a function of the latest pack). */
type Edit = (ops: PackOp[] | ((p: Pack) => PackOp[]), group?: string) => boolean;

/* ---------- Left column: the video, the export select, the covers ---------- */

/** Small window: the video is a small picture beside Video and Cover. A tall one is as tall as the two; a wide one is 224 wide. */
const SMALL_WIDE = 224;
function Stage({ src, width, height, fit }: { src: string | null; width: number; height: number; fit: number | null }) {
  // The stage hugs the video: its real picture size once known (an export's record can be off), else the record's.
  const [real, setReal] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => setReal(null), [src]);
  const w = real?.w ?? width, h = real?.h ?? height;
  const full = stageBox(w, h, shapeOf(width, height) === "vertical" ? 264 : 360);
  const small = fit === null ? null : h > w ? { width: Math.round((fit * w) / h), height: fit } : { width: SMALL_WIDE, height: Math.round((SMALL_WIDE * h) / w) };
  const box = small ? { ...small, videoWidth: small.width, videoHeight: small.height } : full;
  return (
    <div className="post-stage" style={{ width: box.width, height: box.height }}>
      {src ? (
        <Player src={src} videoStyle={{ width: box.videoWidth, height: box.videoHeight }} onShape={(w, h) => setReal({ w, h })} />
      ) : (
        <svg className="post-stage-empty" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M12 4v11m-4-4 4 4 4-4M4 15v4h16v-4" /></svg>
      )}
    </div>
  );
}

/** Under an export's name: its length and day (a file with no length: its day). */
const metaText = (c: ExportChoice) => c.record.duration > 0 ? `${lengthText(c.record.duration)} · ${dayText(c.record.createdAt)}` : dayText(c.record.createdAt);
const choiceText = (c: ExportChoice) => c.video ? `${c.name} · ${metaText(c)}` : c.name;

function ExportRow({ choices, chosen, busy, canExport, previewURL, onPick, onExport, onMarkFinal, onDelete, act }: {
  choices: ExportChoice[]; chosen: ExportChoice | undefined; busy: boolean;
  /** There is something no export has yet: the quiet New export button shows. */
  canExport: boolean; previewURL: (r: ExportRecord) => string;
  onPick: (id: string) => void; onExport: () => void; onMarkFinal: (id: string) => Promise<void>; onDelete: (c: ExportChoice) => Promise<void>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const list = useMenu();
  const more = useMenu();
  const [deleting, setDeleting] = useState<{ c: ExportChoice; why: string | null } | null>(null);
  const [working, setWorking] = useState(false);
  const reveal = (r: ExportRecord) => void act(() => window.nami.call("revealExport", { id: r.id }));
  const videos = choices.filter((c) => c.video), others = choices.filter((c) => !c.video);
  // An export's own picture: a frame of the video, or a file.
  const pic = (c: ExportChoice) => c.video ? <video src={`${previewURL(c.record)}#t=1`} muted preload="metadata" tabIndex={-1} draggable={false} /> : PIC.file;
  const row = (c: ExportChoice) => (
    <Opt key={c.record.id} role="option" pic={pic(c)} sub={metaText(c)} {...(c.video ? { on: c === chosen } : {})}
      onClick={() => { list.close(); c.video ? onPick(c.record.id) : reveal(c.record); }}>{c.name}</Opt>
  );
  const askDelete = (c: ExportChoice) => void act(async () => {
    more.close();
    setDeleting({ c, why: await window.nami.call("exportInUse", { id: c.record.id }) });
  });
  return (
    <section className="post-sec post-video-sec">
      <h3>Video</h3>
      <div className="post-export-row">
        <div className="post-menu-wrap" ref={list.anchor}>
          <button className={`post-select ${chosen ? "post-export-select" : ""}`} aria-haspopup="listbox" aria-expanded={list.open} disabled={!choices.length} onClick={list.toggle}>
            {chosen ? <><span className="post-thumb">{pic(chosen)}</span><span>{chosen.name}</span><span className="post-muted">{metaText(chosen)}</span></> : "No exports"}<Chev />
          </button>
          <Pop m={list} role="listbox" label="Exports">
            {videos.map(row)}
            {others.length > 0 && videos.length > 0 && <hr />}
            {others.map(row)}
          </Pop>
        </div>
        <div className="post-menu-wrap" ref={more.anchor}>
          <button className="post-icon-button quiet" aria-label="Export actions" aria-haspopup="menu" aria-expanded={more.open} disabled={!chosen} onClick={more.toggle}><More /></button>
          {chosen && (
            <Pop m={more}>
              <button role="menuitem" onClick={() => { more.close(); reveal(chosen.record); }}>Show file</button>
              <button role="menuitem" onClick={() => { more.close(); void act(() => window.nami.call("fileAction", { action: "copy", path: chosen.record.path })); }}>Copy path</button>
              <button role="menuitem" onClick={() => { more.close(); void act(() => window.nami.call("copyExport", { id: chosen.record.id, final: chosen.final })); }}>Save copy…</button>
              {!chosen.final && <button role="menuitem" disabled={busy} onClick={() => { more.close(); void act(() => onMarkFinal(chosen.record.id)); }}>Set final</button>}
              <hr />
              <button role="menuitem" disabled={busy} onClick={() => askDelete(chosen)}>Delete…</button>
            </Pop>
          )}
        </div>
        {canExport && <button className="post-text-button" disabled={busy} onClick={onExport}><Plus />New export</button>}
      </div>
      {deleting && (
        <Dialog label={`Delete ${deleting.c.name}`} className="post-confirm" onClose={() => setDeleting(null)}>
          <h2>{deleting.why ? `Can't delete ${deleting.c.name}` : `Delete ${deleting.c.name}?`}</h2>
          <p>{deleting.why ?? `${choiceText(deleting.c)} moves to the ${words.trash}.`}</p>
          <footer>
            {deleting.why ? <button className="post-button" onClick={() => setDeleting(null)}>OK</button> : (
              <>
                <button className="post-button" onClick={() => setDeleting(null)}>Cancel</button>
                <button className="post-button home-primary" disabled={working} onClick={() => void (async () => {
                  setWorking(true);
                  try { await act(() => onDelete(deleting.c)); } finally { setWorking(false); setDeleting(null); }
                })()}>{working ? "Deleting…" : "Delete"}</button>
              </>
            )}
          </footer>
        </Dialog>
      )}
    </section>
  );
}

function CoverViewer({ covers, projectId, id, show, pick, close }: {
  covers: Pack["covers"]; projectId: string; id: string; show: (id: string) => void;
  pick: (id: string) => void; close: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useDialogFocus(root, true);
  const index = covers.findIndex(c => c.id === id);
  const cover = covers[index];
  const [actual, setActual] = useState(false);
  const [failed, setFailed] = useState("");
  const move = (delta: number) => {
    if (covers.length < 2) return;
    setActual(false);
    show(covers[(index + delta + covers.length) % covers.length].id);
  };
  useEffect(() => {
    if (!cover) { close(); return; }
    const keys = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.stopPropagation();
      e.preventDefault();
      move(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  });
  if (!cover) return null;
  const missing = failed === cover.path;
  return <Dialog label="Cover preview" className="post-cover-dialog" onClose={close}>
    <div ref={root} className="cover-view">
      <header>
        <strong>Cover {LETTERS[index]}</strong>
        <button className="post-button" disabled={missing} onClick={() => setActual(!actual)}>{actual ? "Fit" : "Actual size"}</button>
        <button className="post-button" aria-label="Close" onClick={close}><Cross /></button>
      </header>
      <div className="cover-picture" key={id} onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
        {missing ? <span>Cover unavailable</span> :
          <img className={actual ? "actual" : ""} alt={`Cover ${LETTERS[index]}`} src={coverURL(projectId, cover.path)}
            onError={() => setFailed(cover.path)} onClick={() => setActual(!actual)} />}
      </div>
      <footer>
        {covers.length > 1 && <>
          <button className="post-button" aria-label="Previous cover" onClick={() => move(-1)}>←</button>
          <span>{index + 1} / {covers.length}</span>
          <button className="post-button" aria-label="Next cover" onClick={() => move(1)}>→</button>
        </>}
        <button className="post-button home-primary" disabled={missing || cover.picked}
          onClick={() => { pick(id); close(); }}>{cover.picked ? "Selected" : "Use cover"}</button>
      </footer>
    </div>
  </Dialog>;
}

function Covers({ pack, projectId, tile, video, videoSrc, edit, saveCover, setError }: {
  pack: Pack; projectId: string; tile: { width: number; height: number }; video: ExportRecord | undefined; videoSrc: string | null;
  edit: Edit; saveCover: (path: string, target?: string) => void; setError: (s: string) => void;
}) {
  const menu = useMenu();
  const actions = useMenu();
  // Covers is keyed by project and export. Ignore picker results after leaving that view.
  const section = useRef<HTMLElement>(null);
  const [frame, setFrame] = useState<{ exportId: string; target?: string } | null>(null);
  const [preview, setPreview] = useState("");
  const size = { width: tile.width, height: tile.height };
  const chooseImage = async (target?: string) => {
    const f = await window.nami.call("packCoverFile", { projectId }).catch((e: unknown) => { setError(clean(e)); return null; });
    if (f && section.current) saveCover(f.path, target);
  };
  const sources = (close: () => void, target?: string, letter?: string) => (
    <>
      <button role="menuitem" disabled={!video} onClick={() => { close(); if (video) setFrame({ exportId: video.id, target }); }}>
        {letter ? `Replace ${letter} with a frame…` : "Frame from the video…"}
      </button>
      <button role="menuitem" onClick={() => { close(); void chooseImage(target); }}>
        {letter ? `Replace ${letter} with an image…` : "Choose an image…"}
      </button>
    </>
  );
  return (
    <section className="post-sec post-cover-sec" ref={section}>
      <div className="post-sec-head">
        <h3>Cover</h3>
        {pack.covers.length > 0 && (
          <div className="post-menu-wrap" ref={actions.anchor}>
            <button className="post-icon-button" aria-label="Cover actions" aria-haspopup="menu" aria-expanded={actions.open} onClick={actions.toggle}><More /></button>
            <Pop m={actions} label="Replace cover">
              {pack.covers.map((c, i) => (
                <React.Fragment key={c.id}>
                  {i > 0 && <hr />}
                  {sources(actions.close, c.id, LETTERS[i])}
                </React.Fragment>
              ))}
            </Pop>
          </div>
        )}
      </div>
      <div className="post-covers">
        {pack.covers.map((c, i) => (
          <div key={c.id} className={`post-cover ${c.picked ? "on" : ""}`} style={size}>
            <button className="post-cover-pick" aria-label={`Preview cover ${LETTERS[i]}${c.picked ? ", selected" : ""}`} onClick={e => { e.currentTarget.focus(); setPreview(c.id); }}>
              <img src={coverURL(projectId, c.path)} alt="" draggable={false} />
            </button>
            <span className="post-letter">{LETTERS[i]}</span>
            <button className="post-cover-x" aria-label={`Remove cover ${LETTERS[i]}`} onClick={() => edit([{ op: "cover.remove", id: c.id }])}><Cross /></button>
          </div>
        ))}
        {pack.covers.length < 3 && (
          <div className="post-menu-wrap" ref={menu.anchor}>
            <button className="post-cover-add" style={size} aria-label="Add a cover" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}><Plus /></button>
            <Pop m={menu}>
              {sources(menu.close)}
              <button role="menuitem" onClick={() => { menu.close(); void navigator.clipboard?.writeText("Make 3 cover options for this video and add them to the NamiCut Publishing pack."); }}>Copy a prompt for your agent</button>
            </Pop>
          </div>
        )}
      </div>
      {preview && <CoverViewer covers={pack.covers} projectId={projectId} id={preview} show={setPreview}
        close={() => setPreview("")} pick={id => edit([{ op: "cover.pick", id }])} />}
      {frame && video && frame.exportId === video.id && videoSrc && (
        <FrameDialog video={video} src={videoSrc} onClose={() => setFrame(null)} onPick={async (t) => {
          const f = await window.nami.call("packCoverFrame", { projectId, exportId: video.id, time: t }).catch((e: unknown) => { setError(clean(e)); return null; });
          if (f && section.current) saveCover(f.path, frame.target);
          setFrame(null);
        }} />
      )}
    </section>
  );
}

/** Pick a frame: the Post tab's player with frame steps (‹ ›, ← →), the bar under the picture. */
function FrameDialog({ video, src, onClose, onPick }: { video: ExportRecord; src: string; onClose: () => void; onPick: (t: number) => Promise<void> }) {
  const at = useRef(0);
  const [busy, setBusy] = useState(false);
  const fps = video.fps > 0 ? video.fps : 30;
  // The picture fits a 640 × 400 box, whatever its shape.
  const scale = Math.min(640 / Math.max(1, video.width), 400 / Math.max(1, video.height));
  const w = Math.round(video.width * scale), h = Math.round(video.height * scale);
  return (
    <Dialog label="Pick a frame for the cover" className="pack-frame-dialog" onClose={onClose}>
      <header><h2>Pick a frame</h2></header>
      <div className="pack-frame-body">
        <Player src={src} fps={fps} videoStyle={{ width: w, height: h }} onTime={(t) => (at.current = t)} />
      </div>
      <footer>
        <button className="post-button" onClick={onClose}>Cancel</button>
        <button className="post-button home-primary" disabled={busy} onClick={async () => { setBusy(true); await onPick(at.current); }}>{busy ? "Saving…" : "Use this frame"}</button>
      </footer>
    </Dialog>
  );
}

/* ---------- Right column: titles, posts, notes ---------- */

function Titles({ pack, edit }: { pack: Pack; edit: Edit }) {
  return (
    <section className="post-sec">
      <h3>Title</h3>
      {pack.titles.map((t, i) => (
        <div className="post-title" key={t.id}>
          <span className="post-letter">{LETTERS[i]}</span>
          <span className="post-title-field">
            <input className="post-field" value={t.text} maxLength={100} placeholder="Title" aria-label={`Title ${LETTERS[i]}`}
              onChange={(e) => edit([{ op: "title.set", id: t.id, text: e.target.value }])} />
            <button className="post-title-x" aria-label={`Remove title ${LETTERS[i]}`} onClick={() => edit([{ op: "title.remove", id: t.id }])}><Cross /></button>
          </span>
        </div>
      ))}
      {pack.titles.length < 3 && <button className="post-text-button post-add-title" onClick={() => edit([{ op: "title.set", text: "" }])}><Plus />Add title</button>}
    </section>
  );
}

/** Where each row posts, and its name: "Instagram · @sample.creator". */
type Route = Map<string, Channel | null>;
const rowName = (a: PackApp, route: Route) => { const h = route.get(rowOf(a))?.handle; return `${APP_RULES[a.app].label}${h ? ` · ${h}` : ""}`; };
/** A Blotato account with a Page or board picked at connect (its channel id is account/place). */
const placed = (ch: Channel | null | undefined) => !!ch?.account?.includes("/");
const copy = (text: string) => void navigator.clipboard?.writeText(text);
/** Opens Connect accounts: on that connection when one is named. After Save, main says "posting" and the tab reads its accounts again. */
const connect = (id?: string) => void connectAccounts({ id });
const CopyIcon = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>;
const Plug = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4" /></svg>;
const CopyButton = ({ label, text }: { label: string; text: string }) => (
  <button className="post-icon-button" aria-label={`Copy ${label.toLowerCase()}`} disabled={!text} onClick={() => copy(text)}><CopyIcon /></button>
);

/** The route chip after the app name: the account the row posts to, or By hand. Its picker changes where the row goes. */
function RouteChip({ a, ch, channels, rows, missing, edit }: { a: PackApp; ch: Channel | null; channels: Channel[]; rows: PackApp[]; missing: boolean; edit: Edit }) {
  const m = useMenu();
  const mine = channels.filter((c) => c.app === a.app);
  // An account another row of this app already posts to isn't offered twice.
  const taken = (c: Channel) => rows.some((r) => r !== a && r.app === a.app && r.account === c.key);
  const to = (key: string | null) => { m.close(); edit([{ op: "app.route", app: a.app, account: a.account ?? null, to: key }]); };
  const name = (c: Channel) => c.handle ?? c.connectionName;
  const dead = !!(ch?.keyDead || ch?.gone);
  const label = APP_RULES[a.app].label;
  return (
    <div className="post-menu-wrap" ref={m.anchor} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {dead ? (
        // The service refused the saved key, or no longer lists this account: Reconnect opens that connection's pop-up.
        <button className="post-route bad" aria-label={`${label} goes nowhere: reconnect`} onClick={() => connect(ch!.connectionId)}>Reconnect</button>
      ) : (
        <button className={`post-route ${ch ? "" : "hand"} ${missing ? "bad" : ""}`} aria-haspopup="menu" aria-expanded={m.open} aria-label={`${label} goes ${missing ? "nowhere: reconnect" : ch ? `through ${name(ch)}` : "by hand"}`} onClick={m.toggle}>
          {missing ? "Reconnect" : ch ? name(ch) : "By hand"}<Chev />
        </button>
      )}
      <Pop m={m} label={`Where ${label} posts`}>
        {mine.map((c) => <Opt key={c.key} pic={<ServicePic kind={c.kind} />} on={ch?.key === c.key} disabled={taken(c)} onClick={() => to(c.key)}>{name(c)}</Opt>)}
        <Opt pic={PIC.hand} on={!ch && !missing} onClick={() => to(HAND)}>By hand</Opt>
        <hr />
        <Opt pic={PIC.plus} onClick={() => { m.close(); connect(ch?.connectionId); }}>Add account…</Opt>
      </Pop>
    </div>
  );
}

/** A text field that grows with its text up to 12 lines, then scrolls inside. */
function Area({ value, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cs = getComputedStyle(el);
    const edge = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    const max = Math.ceil(parseFloat(cs.lineHeight) * 12 + edge);
    el.style.height = "0";
    const want = el.scrollHeight + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
    el.style.height = Math.max(34, Math.min(want, max)) + "px";
    el.style.overflowY = want > max ? "auto" : "hidden";
  }, [value]);
  return <textarea ref={ref} rows={1} value={value} {...rest} />;
}

/** "1:05" ⇄ 65000 ms, for TikTok's cover moment. */
const momentText = (ms: string) => { const s = Math.round(Number(ms || 0) / 1000); return ms === "" ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const momentMs = (t: string) => { const m = /^(?:(\d+):)?(\d{1,2})$/.exec(t.trim()); return m ? String((Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000) : null; };

/** One field of the table as a control. Every kind of control is drawn here, for every app. */
function Control({ f, a, pack, projectId, put }: { f: Field; a: PackApp; pack: Pack; projectId: string; put: (key: string, v: Value | null) => void }) {
  const v = valueOf(a, f);
  const m = useMenu();
  const [moment, setMoment] = useState<string | null>(null);
  if (f.control === "pick-title" || f.control === "pick-cover") {
    const list = f.control === "pick-title" ? pack.titles : pack.covers;
    const at = f.control === "pick-cover" ? (list.find((c) => c.id === v) ?? pack.covers.find((c) => c.picked)) : list.find((t) => t.id === v);
    return (
      <div className="post-pick">
        <div className="post-seg" role="radiogroup" aria-label={f.label}>
          {list.map((x, i) => <button key={x.id} role="radio" aria-checked={at?.id === x.id} className={at?.id === x.id ? "on" : ""} onClick={() => put(f.key, x.id)}>{LETTERS[i]}</button>)}
        </div>
        {at && ("text" in at ? <span className="post-pick-text">{at.text}</span> : <img className="post-pick-cover" src={coverURL(projectId, at.path)} alt="" draggable={false} />)}
      </div>
    );
  }
  if (f.control === "ab") return (
    <div className="post-pick">
      {pack.covers.map((c, i) => <img key={c.id} className="post-pick-cover" src={coverURL(projectId, c.path)} alt={`Cover ${LETTERS[i]}`} draggable={false} />)}
    </div>
  );
  if (f.control === "text") {
    const max = f.key === "text" ? APP_RULES[a.app].text : COMMENT_MAX[a.app] ?? 2200;
    const text = String(v ?? "");
    return (
      <div className="post-acc-text">
        <Area className="post-field" value={text} maxLength={max} placeholder={f.label} aria-label={f.label} onChange={(e) => put(f.key, e.target.value)} />
        {text.length > max * 0.9 && <small className="post-count">{text.length} / {max}</small>}
      </div>
    );
  }
  if (f.control === "line") return <input className="post-field" value={String(v ?? "")} maxLength={f.key === "extra.link" ? 2000 : 500} placeholder={f.label} aria-label={f.label} onChange={(e) => put(f.key, e.target.value)} />;
  if (f.control === "moment") return (
    <input className="post-field post-moment" value={moment ?? momentText(String(v ?? ""))} placeholder="0:00" aria-label={f.label} aria-invalid={moment !== null && momentMs(moment) === null && moment !== ""}
      onChange={(e) => { setMoment(e.target.value); const ms = e.target.value.trim() === "" ? "" : momentMs(e.target.value); if (ms !== null) put(f.key, ms); }} onBlur={() => setMoment(null)} />
  );
  if (f.control === "switch") return <Switch on={!!v} label={f.label} onChange={(x) => put(f.key, x)} />;
  if (f.control === "seg") return (
    <div className="post-seg" role="radiogroup" aria-label={f.label}>
      {f.options!.map((o) => <button key={o.value} role="radio" aria-checked={v === o.value} className={v === o.value ? "on" : ""} onClick={() => put(f.key, o.value)}>{o.label}</button>)}
    </div>
  );
  // select: a menu, for more than four choices.
  const now = f.options!.find((o) => o.value === v) ?? f.options![0];
  return (
    <div className="post-menu-wrap" ref={m.anchor}>
      <button className="post-select" aria-haspopup="listbox" aria-expanded={m.open} aria-label={f.label} onClick={m.toggle}>{now.label}<Chev /></button>
      <Pop m={m} role="listbox" label={f.label}>
        {f.options!.map((o) => <Opt key={o.value} role="option" on={o === now} onClick={() => { m.close(); put(f.key, o.value); }}>{o.label}</Opt>)}
      </Pop>
    </div>
  );
}

/** ⋯ in an open row's head, before the chevron: Copy from another row, Remove. */
function RowMenu({ a, pack, route, edit }: { a: PackApp; pack: Pack; route: Route; edit: Edit }) {
  const m = useMenu();
  const others = pack.apps.filter((x) => x !== a);
  return (
    <div className="post-menu-wrap post-row-menu" ref={m.anchor} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button className="post-icon-button quiet" aria-label={`${APP_RULES[a.app].label} actions`} aria-haspopup="menu" aria-expanded={m.open} onClick={m.toggle}><More /></button>
      <Pop m={m} right>
        {others.map((x) => (
          <Opt key={rowOf(x)} pic={<AppIcon app={x.app} />} onClick={() => { m.close(); edit([{ op: "app.copy", app: a.app, account: a.account ?? null, fromApp: x.app, fromAccount: x.account ?? null }]); }}>
            Copy from {rowName(x, route)}
          </Opt>
        ))}
        {others.length > 0 && <hr />}
        <Opt onClick={() => { m.close(); edit([{ op: "app.remove", app: a.app, account: a.account ?? null }]); }}>Remove</Opt>
      </Pop>
    </div>
  );
}

/**
 * An open row, drawn from the field table: the post, a thin line, its settings (then More), and the boxed By hand list
 * for what the route can't send. A by-hand row has no box: all of it is yours.
 */
function AppBody({ a, pack, route, projectId, edit, onOpenList }: { a: PackApp; pack: Pack; route: Route; projectId: string; edit: Edit; onOpenList: () => void }) {
  const [more, setMore] = useState(false);
  const how = routeOf(route.get(rowOf(a)));
  const { sent, hand } = rowFields(how, a);
  const yours = how === "manual";
  // A/B test only has something to show with a second title or cover.
  const keep = (f: Field) => f.control !== "ab" || pack.titles.length > 1 || pack.covers.length > 1;
  const main = (yours ? hand : sent).filter(keep), box = yours ? [] : hand.filter(keep);
  const post = main.filter((f) => f.part === "post"), settings = main.filter((f) => f.part === "setting" && !f.more), extra = main.filter((f) => f.part === "setting" && f.more);
  const put = (key: string, v: Value | null) => {
    const own: Record<string, string> = { text: "text", titleId: "titleId", coverId: "coverId", privacy: "privacy", aiLabel: "aiLabel" };
    const fields = own[key] ? { [key]: v } : key.startsWith("extra.") ? { extra: { ...a.extra, [key.slice(6)]: v } } : { set: { [key]: v } };
    edit([{ op: "app.set", app: a.app, account: a.account ?? null, ...fields } as PackOp], `${rowOf(a)}:${key}`);
  };
  const text = (f: Field) => f.control === "text" || f.control === "line" ? String(valueOf(a, f) ?? "") : f.control === "pick-title" ? pack.titles.find((t) => t.id === valueOf(a, f))?.text ?? "" : "";
  const copies = (f: Field) => f.control === "text" || f.control === "line" || f.control === "pick-title";
  const line = (f: Field, copyable: boolean) => (
    <React.Fragment key={f.key}>
      <span className="post-acc-label">{f.label}</span>
      <div className={copyable && copies(f) ? "post-with-copy" : ""}>
        <Control f={f} a={a} pack={pack} projectId={projectId} put={put} />
        {copyable && copies(f) && <CopyButton label={f.label} text={text(f)} />}
      </div>
    </React.Fragment>
  );
  return (
    <div className="post-acc-body">
      {post.map((f) => line(f, yours))}
      {post.length > 0 && settings.length + extra.length > 0 && <hr className="post-acc-line" />}
      {settings.map((f) => line(f, false))}
      {extra.length > 0 && (
        <div className="post-acc-more">
          <button className={`post-text-button ${more ? "open" : ""}`} aria-expanded={more} onClick={() => setMore(!more)}>More<Chev className="post-more-chev" /></button>
        </div>
      )}
      {more && extra.map((f) => line(f, false))}
      {box.length > 0 && (
        <section className="post-hand" aria-label="By hand">
          <header>By hand<button className="post-text-button" onClick={onOpenList}>Open list</button></header>
          {box.map((f) => line(f, true))}
        </section>
      )}
    </div>
  );
}

function Posts({ pack, channels, route, posts, pending, edit, held, onHeldSwitch, menu, projectId, problems, slots, onOpenList }: {
  pack: Pack; channels: Channel[]; route: Route; posts: Post[]; edit: Edit; projectId: string;
  /** What holds each row back (pre-send check), by row id. */
  problems: Map<string, string | null>;
  /** Next free slot: each row's own time, by row id, while the time menu is on it. */
  slots: Map<string, string | null> | null;
  /** Opens a row's hand list ("Open list"). */
  onOpenList: (row: string) => () => void;
  /** The ⋯ menu at the right end of the heading. */
  menu: React.ReactNode;
  /** By-hand rows already scheduled for this video (no record yet), with their time. */
  pending: Map<string, string>;
  /** A waiting or scheduled post this video's send bar shows: the switches show and change its rows. */
  held: Held | null; onHeldSwitch: (row: string, on: boolean) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const add = useMenu();
  // Add app: accounts not on the video yet, then apps with no connection (by hand).
  const rest = addable(pack.apps, channels);
  const first = (c: Channel) => !pack.apps.some((a) => a.app === c.app) && channels.find((x) => x.app === c.app && x.on)?.key === c.key;
  return (
    <section className="post-sec">
      <div className="post-sec-head"><h3>Posts</h3>{menu}</div>
      {pack.apps.length > 0 && (
        <div className="post-acc">
          {pack.apps.map((a) => {
            const id = rowOf(a);
            const isOpen = open === id;
            const ch = route.get(id) ?? null;
            const title = pack.titles.find((t) => t.id === a.titleId)?.text;
            const preview = a.text.split("\n").find((l) => l.trim()) || title || "";
            const toggle = () => setOpen(isOpen ? null : id);
            const on = held ? held.apps.includes(id) : a.on;
            const destination = held?.destinations?.get(id);
            const label = destination?.accountName || destination?.account || held?.service;
            const name = destination && label ? `${APP_RULES[a.app].label} · ${label}` : rowName(a, route);
            return (
              <div key={id} className={`post-acc-row ${on ? "" : "off"} ${isOpen ? "open" : ""}`}>
                <div className="post-acc-head" role="button" tabIndex={0} aria-expanded={isOpen} onClick={toggle}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), toggle())}>
                  <Switch on={on} label={`Post to ${name}`} onChange={(v) => (held ? onHeldSwitch(id, v) : edit([{ op: "app.set", app: a.app, account: a.account ?? null, on: v }]))} />
                  <AppIcon app={a.app} />
                  <span className="post-acc-name">{APP_RULES[a.app].label}</span>
                  {destination ? label && <span className="post-route static">{label}</span>
                    : <RouteChip a={a} ch={ch} channels={channels} rows={pack.apps} missing={rowMissing(a, route)} edit={edit} />}
                  <span className="post-acc-preview">{preview}</span>
                  {sentBadge(posts, pack.videoExportId, a, destination ? destination.account : ch?.key) ?? (pending.has(id) ? <span className="pack-badge warn">{whenText(pending.get(id)!)}</span>
                    : on && !destination && problems.get(id) && !(ch?.keyDead || ch?.gone) ? <span className="pack-badge bad">{problems.get(id)}</span>
                    : on && slots?.has(id) ? <span className="post-when">{slots.get(id) ? whenText(slots.get(id)!) : "No slot"}</span> : null)}
                  {isOpen && <RowMenu a={a} pack={pack} route={route} edit={edit} />}
                  <Chev className="post-acc-chev" />
                </div>
                {isOpen && <AppBody a={a} pack={pack} route={route} projectId={projectId} edit={edit} onOpenList={onOpenList(id)} />}
              </div>
            );
          })}
        </div>
      )}
      {rest.length > 0 && (
        <div className="post-menu-wrap post-add-app" ref={add.anchor}>
          <button className="post-text-button" aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Plus />Add app</button>
          <Pop m={add}>
            {rest.map((x) => {
              // The app's own first account on a video without that app is its plain row, as before accounts.
              const account = x.channel && !first(x.channel) ? x.channel.key : undefined;
              return (
                <Opt key={x.channel?.key ?? x.app} pic={<AppIcon app={x.app} />} onClick={() => { edit([{ op: "app.set", app: x.app, account: account ?? null, on: true }]); setOpen(rowOf({ app: x.app, account })); add.close(); }}>
                  {APP_RULES[x.app].label}{x.channel?.handle ? ` · ${x.channel.handle}` : ""}
                </Opt>
              );
            })}
          </Pop>
        </div>
      )}
    </section>
  );
}

function Notes({ pack, edit, projectId, setError }: { pack: Pack; edit: Edit; projectId: string; setError: (s: string) => void }) {
  const asPage = (p: Pack): Page => ({ schemaVersion: 1, version: 0, updatedAt: "", madeFor: [], blocks: p.blocks });
  const blocksDoc = {
    page: asPage(pack),
    // Block edits work the same in the pack; a change worked out from the latest blocks reads them from the latest pack.
    edit: (ops: PageOp[] | ((p: Page) => PageOp[]), group?: string) =>
      edit(typeof ops === "function" ? (p: Pack) => ops(asPage(p)) as PackOp[] : (ops as PackOp[]), group),
    projectId,
    setError,
  };
  const tagged = (b: Block) => pack.for[b.id] ?? [];
  const menu = (b: Block): MenuItem[] =>
    PAGE_APPS.filter((app) => pack.apps.some((a) => a.app === app)).map((app) => ({
      group: "Goes with",
      label: APP_RULES[app].label,
      checked: tagged(b).includes(app),
      run: () => edit([{ op: "for", id: b.id, apps: tagged(b).includes(app) ? tagged(b).filter((x) => x !== app) : [...tagged(b), app] }]),
    }));
  const badge = (b: Block) =>
    tagged(b).length ? (
      <span className="pack-for">
        {tagged(b).map((x) => APP_RULES[x].label).join(" · ")}
        <button className="page-mini" onClick={() => void navigator.clipboard?.writeText(blockText(b))}>Copy</button>
      </span>
    ) : null;
  return (
    <section className="post-sec">
      <h3>Notes</h3>
      <div className={`post-notes ${pack.blocks.length ? "" : "empty"}`}
        // A click on the box's own padding types in the notes, like any text field.
        onMouseDown={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          const last = [...e.currentTarget.querySelectorAll<HTMLElement>(".page-add-end, .page-block .page-text")].filter((x) => x.getClientRects().length).at(-1);
          if (last?.tagName === "TEXTAREA") last.focus(); else last?.click();
        }}>
        <PageEditor doc={blocksDoc} starters={false} emptyLabel="Notes" extraMenu={menu} badge={badge} />
      </div>
    </section>
  );
}

/* ---------- Send bar: the apps that go, when, and Post (or, while an agent's post waits, Approve) ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
function SchedulePopover({ start, onSet, onClose, leadMs = 60_000 }: { start: Date; onSet: (d: Date) => void; onClose: () => void; leadMs?: number }) {
  const [month, setMonth] = useState(new Date(start.getFullYear(), start.getMonth(), 1));
  const [day, setDay] = useState(new Date(start.getFullYear(), start.getMonth(), start.getDate()));
  const [time, setTime] = useState(`${pad(start.getHours())}:${pad(start.getMinutes())}`);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const lead = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  // 24-hour time typed as 17:00, 1700 or 17, like every time the app shows.
  const hm = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(time.trim());
  const [h, m] = hm ? [Number(hm[1]), Number(hm[2] ?? 0)] : [NaN, NaN];
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
  const ok = h < 24 && m < 60 && at.getTime() > Date.now() + leadMs;
  return (
    <>
      <div className="post-pop-head">
        <button className="post-pop-nav" aria-label="Previous month" disabled={month <= new Date(today.getFullYear(), today.getMonth(), 1)} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m14.5 6-6 6 6 6" /></svg>
        </button>
        <span>{month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</span>
        <button className="post-pop-nav" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m9.5 6 6 6-6 6" /></svg>
        </button>
      </div>
      <div className="post-cal">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}
        {Array.from({ length: lead }, (_, i) => <i key={`e${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = new Date(month.getFullYear(), month.getMonth(), i + 1);
          const on = d.getTime() === day.getTime();
          return <button key={i} className={on ? "on" : ""} disabled={d < today} aria-pressed={on} onClick={() => setDay(d)}>{i + 1}</button>;
        })}
      </div>
      <div className="post-pop-foot">
        <input className="post-field post-time" inputMode="numeric" maxLength={5} placeholder="17:00" value={time} aria-label="Time" aria-invalid={!(h < 24 && m < 60)}
          onChange={(e) => setTime(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ok) { onSet(at); onClose(); } }} />
        <button className="post-button home-primary" disabled={!ok} onClick={() => { onSet(at); onClose(); }}>Set</button>
      </div>
    </>
  );
}

/**
 * A post the send bar holds instead of the pack's own send: an agent's post waiting for approval, or (opened with
 * Edit on Posts) a post a service already scheduled and can still change.
 */
type Held = { kind: "waiting" | "scheduled"; id: string; apps: string[]; when: string | null; /** Waits for each account's next free slot. */ slot?: boolean; status: string; service?: string; approvalKey?: string; destinations?: Map<string, PayloadPost> };
const heldText = (h: Held) => `${names(h.apps)} · ${h.when ? whenText(h.when) : "Now"}`;

/** ⋯ beside the Posts heading: the pack's text, and (while several posts wait for approval) which one the send box holds. */
function PostsMenu({ empty, waiting, others, onPick, onCopy, onCopyLast }: {
  empty: boolean; waiting: Held | null; others: Held[]; onPick: (id: string) => void; onCopy: (how: "copy" | "save") => void; onCopyLast: () => void;
}) {
  const more = useMenu();
  return (
    <div className="post-menu-wrap" ref={more.anchor}>
      <button className="post-icon-button quiet" aria-label="More" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}><More /></button>
      <Pop m={more} right>
        {empty && <button role="menuitem" onClick={() => { more.close(); onCopyLast(); }}>Copy from last video</button>}
        <button role="menuitem" onClick={() => { more.close(); onCopy("copy"); }}>Copy all text</button>
        <button role="menuitem" onClick={() => { more.close(); onCopy("save"); }}>Save text file…</button>
        {waiting && others.length > 0 && <hr />}
        {waiting && others.length > 0 && [waiting, ...others].map((h) => (
          <Opt key={h.id} on={h.id === waiting.id} onClick={() => { more.close(); onPick(h.id); }}>{heldText(h)}</Opt>
        ))}
      </Pop>
    </div>
  );
}

/** Where "Set up slots" goes: Blotato's public help page on the calendar and its posting slots (the app's own calendar address is not confirmed). */
const SLOTS_URL = "https://help.blotato.com/start/calendar";

/**
 * The send box, bottom right: the time picker (Now, Next free slot, Pick a time…) and one Post button. One press sends
 * the rows that go through an account, then opens the by-hand list for the rows set to By hand. Only by-hand rows on:
 * no time, the button posts by hand. Nothing connected at all: Post by hand and Connect accounts. While a post is held
 * it shows that post's time with its own buttons: Skip · Approve for one waiting for approval, Unschedule · Cancel ·
 * Save for a scheduled one being edited.
 */
function SendBar({ pack, project, route, connected, posts, pending, problems, slots, setSlots, slotOn, setSlotOn, busy, held, recoveryTime, onUnschedule, onLeave, ensure, flush, onShow, onFinish, setError }: {
  pack: Pack; project: { id: string; name?: string }; route: Route; posts: Post[]; pending: Map<string, string>; busy: boolean;
  /** An account is connected (Settings → Integrations). */
  connected: boolean;
  problems: Map<string, string | null>;
  /** Each row's next slot time at Blotato (null while it loads, undefined before it is read). */
  slots: Map<string, string | null> | null | undefined; setSlots: (s: Map<string, string | null> | null | undefined) => void;
  /** Next free slot is picked. */
  slotOn: boolean; setSlotOn: (on: boolean) => void;
  held: Held | null;
  recoveryTime: string | null;
  onUnschedule: () => void; onLeave: () => void;
  /** Saves the pack (creating it from the empty layout first) before anything is sent. */
  ensure: () => Promise<void>; flush: () => Promise<void>;
  onShow: (id: string) => void; setError: (s: string) => void;
  onFinish: (rows: PackApp[], ids: string[]) => void;
}) {
  const [mine, setMine] = useState<Date | null>(null);
  useEffect(() => setMine(recoveryTime ? new Date(recoveryTime) : null), [recoveryTime]);
  // Scheduled mode: a new time waits for Save.
  const [moved, setMoved] = useState<Date | null>(null);
  useEffect(() => setMoved(null), [held?.id]);
  const [sending, setSending] = useState(false);
  const whenMenu = useMenu();
  // The schedule popover opens from the same button as the time menu.
  const sched = { ...useMenu(), anchor: whenMenu.anchor };
  const waiting = held?.kind === "waiting" ? held : null, scheduled = held?.kind === "scheduled" ? held : null;
  // A waiting post asked for the next free slot keeps saying so until a time (or Now) is picked for it.
  const slot = waiting ? !!waiting.slot : !held && slotOn;
  const when = held ? (moved ?? (held.when ? new Date(held.when) : null)) : mine;
  // A row whose account is gone stays behind; the rest still go.
  const on = pack.apps.filter((a) => a.on && !rowMissing(a, route));
  const sent = sentRows(posts, pack.videoExportId);
  const done = (a: PackApp) => !!sentFor(sent, a, route.get(rowOf(a))?.key) || pending.has(rowOf(a));
  const again = !waiting && on.length > 0 && on.every(done);
  // What this press sends: the switched-on accounts that haven't gone out yet (all of them for "again").
  const todo = (again ? on : on.filter((a) => !done(a))).map((a) => ({ a, ch: route.get(rowOf(a)) ?? null, route: routeOf(route.get(rowOf(a))), problem: problems.get(rowOf(a)) ?? null }));
  const auto = todo.filter((r) => r.route !== "manual" && !r.problem), hand = todo.filter((r) => r.route === "manual" && !r.problem);
  // This press only posts by hand, which never has a time: the time picker steps aside.
  const handOnly = !held && !auto.length && hand.length > 0;
  // Next free slot is Blotato's: offered when every row that goes through a service goes through Blotato.
  const slotsOk = todo.some((r) => r.route === "blotato") && todo.every((r) => r.route === "manual" || r.route === "blotato");
  const soonest = slots ? [...slots.values()].filter((x): x is string => !!x).sort()[0] : undefined;
  const noSlots = !!slots && slots.size > 0 && !soonest;
  const leadMs = scheduled ? SCHEDULE_CHANGE_LEAD_MS : 60_000;
  const late = !!when && when.getTime() <= Date.now() + leadMs;
  const run = async (fn: () => Promise<void>) => {
    setSending(true);
    try { await fn(); } catch (e) { setError(clean(e)); } finally { setSending(false); }
  };
  const readSlots = () => void (async () => {
    setSlots(null);
    await flush();
    const got: { row: string; at: string | null }[] = await window.nami.call("postSlots", { projectId: project.id });
    setSlots(new Map(got.map((x) => [x.row, x.at])));
  })().catch((e) => { setSlots(undefined); setSlotOn(false); setError(clean(e)); });
  // The menu line shows the soonest slot, so it is read when the menu opens.
  useEffect(() => { if (whenMenu.open && slotsOk && !held && slots === undefined) readSlots(); }, [whenMenu.open]);
  const setWhen = (d: Date | null) => {
    if (scheduled) return setMoved(d);
    if (!waiting) { setSlotOn(false); return setMine(d); }
    void run(async () => { await window.nami.call("reviewEdit", { reviewId: waiting.id, when: d?.toISOString() ?? null }); });
  };
  /** Sends some rows: the ones that go through a service (at the picked time), or the by-hand ones (never a time). */
  const send = async (rows: typeof todo, byHand: boolean) => {
    await ensure();
    const saved = await PACK_KIND.read(project.id);
    if (PACK_KIND.key(pack) !== PACK_KIND.key(saved)) throw new Error("The post changed. Check the Post tab and try again.");
    const destinations = rows.map((r) => [rowOf(r.a), r.ch?.key ?? null]);
    const out: ReviewView[] = await window.nami.call("postSend", {
      projectId: project.id, when: byHand ? null : mine?.toISOString() ?? null, slot: !byHand && slot, again, version: saved.version, destinations,
    });
    const shown = out.find((r) => r.senderKind === "manual");
    if (shown) onShow(shown.id);
    return out;
  };
  /** The one Post button: the rows that go through an account first, then the by-hand list for the rest. */
  const go = () => run(async () => {
    setError("");
    const sent = auto.length ? await send(auto, false) : [];
    if (sent.length) { setMine(null); setSlotOn(false); setSlots(undefined); }
    try {
      if (hand.length) await send(hand, true);
    } finally {
      if (sent.length) onFinish(auto.map(r => r.a), sent.map(r => r.id));
    }
  });
  const approve = () => run(async () => {
    await flush();
    const out = await window.nami.call("reviewApprove", { reviewId: waiting!.id, approvalKey: waiting!.approvalKey });
    if (out?.error) throw new Error(out.error);
  });
  const skip = () => run(async () => { await window.nami.call("reviewSkip", { reviewId: waiting!.id }); });
  // Scheduled mode: the pack's text (and a new time) go to every part of the post.
  const save = () => run(async () => {
    await flush();
    await window.nami.call("postEdit", { projectId: project.id, reviewId: scheduled!.id, when: moved?.toISOString() ?? null });
    onLeave();
  });
  const timed = !!mine || slot;
  const stuck = busy || sending || !pack.videoExportId;
  // Nothing is connected: no time picker, just Post by hand and Connect accounts.
  if (!held && !connected) return (
    <div className="post-sendbar">
      <div className="post-send-box">
        <button className="post-button" disabled={stuck || !hand.length} onClick={() => void go()}>Post by hand</button>
        <button className="post-button home-primary post-go" onClick={() => connect()}><Plug />Connect accounts</button>
      </div>
    </div>
  );
  return (
    <div className={`post-sendbar ${held ? held.kind : ""}`}>
      <div className="post-send-box">
      {waiting && <button className="post-button" disabled={sending} onClick={() => void skip()}>Skip</button>}
      {scheduled && <button className="post-button" disabled={sending} onClick={onUnschedule}>Unschedule</button>}
      {!handOnly && (
        <div className="post-menu-wrap" ref={whenMenu.anchor}>
          <button className={`post-select post-when-select ${late ? "warn" : ""}`} aria-haspopup="menu" aria-expanded={whenMenu.open} disabled={sending}
            onClick={() => { if (scheduled) { whenMenu.close(); sched.setOpen(!sched.open); } else { sched.close(); whenMenu.toggle(); } }}>
            <span className="post-when-pic">{when ? PIC.clock : slot ? PIC.cal : PIC.send}</span>{when ? whenText(when.toISOString()) : slot ? "Next free slot" : "Now"}<Chev />
          </button>
          <Pop m={whenMenu} up right label="When">
            <Opt pic={PIC.send} on={!when && !slot} onClick={() => { whenMenu.close(); setWhen(null); }}>Now</Opt>
            {waiting?.slot ? (
              <Opt pic={PIC.cal} on onClick={whenMenu.close}>Next free slot</Opt>
            ) : !held && slotsOk && (noSlots ? (
              <Opt pic={PIC.cal} onClick={() => { whenMenu.close(); void window.nami.call("pageOpenLink", { url: SLOTS_URL }).catch(() => {}); }}>Set up slots</Opt>
            ) : (
              <Opt pic={PIC.cal} on={slot} disabled={slots === null} {...(slots === null ? { sub: "…" } : soonest ? { sub: whenText(soonest) } : {})}
                onClick={() => { whenMenu.close(); setMine(null); setSlotOn(true); if (slots === undefined) readSlots(); }}>Next free slot</Opt>
            ))}
            <Opt pic={PIC.clock} on={!!when} onClick={() => { whenMenu.close(); sched.setOpen(true); }}>Pick a time…</Opt>
          </Pop>
          <Pop m={sched} up right role="dialog" label="Schedule" className="post-pop">
            <SchedulePopover start={when && !late ? when : defaultPostTime()} onSet={setWhen} onClose={sched.close} leadMs={leadMs} />
          </Pop>
        </div>
      )}
      {scheduled && <button className="post-button" disabled={sending} onClick={onLeave}>Cancel</button>}
      {scheduled ? (
        <button className="post-button home-primary post-go" disabled={busy || sending || late} onClick={() => void save()}>
          {sending ? "Saving…" : "Save"}
        </button>
      ) : waiting ? (
        <button className="post-button home-primary post-go" disabled={busy || sending || waiting.status !== "waiting" || !waiting.apps.length || late} onClick={() => void approve()}>
          {sending ? "Approving…" : "Approve"}
        </button>
      ) : (
        <button className="post-button home-primary post-go" disabled={stuck || !(auto.length || hand.length) || (auto.length > 0 && (late || (slot && (!slots || noSlots))))} onClick={() => void go()}>
          {sending ? (!auto.length ? "Posting…" : timed ? "Scheduling…" : "Posting…") : goLabel({ auto: auto.length, hand: hand.length, timed, again })}
        </button>
      )}
      </div>
    </div>
  );
}

/* ---------- The tab ---------- */

export function ProjectPublish({ doc, project, delivery, madeFor, busy, previewURL, onExport, onMarkFinal }: {
  doc: PackDoc;
  project: { id: string; name?: string; revision?: number; canvas: { width: number; height: number }; clips: unknown[] };
  delivery: DeliveryManifest;
  madeFor: PageApp[];
  busy: boolean;
  previewURL: (r: ExportRecord) => string;
  onExport: () => void;
  onMarkFinal: (id: string) => Promise<void>;
}) {
  const saved = doc.pack;
  const choices = exportChoices(delivery);
  const final = choices.find((c) => c.final && c.video) ?? choices.find((c) => c.video);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { doc.setError(clean(e)); } };
  const empty = !saved || isEmptyPack(saved);
  // Before the pack exists, the video on the left is the one you look at (the Final one first).
  const [looking, setLooking] = useState<string | null>(null);
  useEffect(() => setLooking(null), [project.id]);
  const chosen = choices.find((c) => c.video && c.record.id === (empty ? looking : saved?.videoExportId)) ?? (empty ? final : undefined);
  const video = chosen?.record;
  const shape = video ? { width: video.width, height: video.height } : project.canvas;
  const channels = useChannels();
  // No pack yet: the normal layout with empty fields (one Title A, the apps switched on in Settings → Integrations).
  // It becomes the pack on the first edit, or on Post.
  const firstRows = startRows(channels, madeFor);
  const blank = useMemo(() => startPack(chosen?.record.id ?? null, firstRows),
    [project.id, chosen?.record.id, JSON.stringify(firstRows)]);
  const pack = !saved ? null : empty ? blank : saved;
  const route = useMemo(() => rowChannels(pack?.apps ?? [], channels), [pack?.apps, channels]);
  // The pre-send check, once per row: the row shows it, and Post leaves that row behind.
  const problems = new Map((pack?.apps ?? []).map((a) => { const ch = route.get(rowOf(a)); return [rowOf(a), ch?.keyDead || ch?.gone ? "Needs reconnect" : rowProblem(pack!, a, routeOf(ch), placed(ch))]; }));
  // Next free slot: each Blotato row's next slot time, read when the time menu opens.
  const [slots, setSlots] = useState<Map<string, string | null> | null | undefined>(undefined);
  const [slotOn, setSlotOn] = useState(false);
  useEffect(() => { setSlots(undefined); setSlotOn(false); }, [project.id, JSON.stringify([...route].map(([k, c]) => [k, c?.key]))]);
  const edit: Edit = (ops, group) => {
    if (!empty || !pack) return doc.edit(ops, group);
    try {
      doc.replace(applyPackOps(pack, typeof ops === "function" ? ops(pack) : ops, { by: "user" }));
      return true;
    } catch (e) { doc.setError(clean(e)); return false; }
  };
  const saveCover = (path: string, target?: string) => {
    doc.transform(current => {
      const latest = isEmptyPack(current) ? blank : current;
      if (latest.videoExportId !== pack?.videoExportId) throw new Error("The video changed. Choose the cover again.");
      return target ? replaceCover(latest, target, path) : addCover(latest, path);
    });
  };
  const ensure = async () => { if (empty && pack) doc.replace(pack); await doc.flush(); };
  // Sending: posts and sends for this video. After Post, a by-hand send opens its steps.
  const publishing = usePublishing(project.id);
  const [showing, setShowing] = useState<string | null>(null);
  const shown = publishing.reviews.find((r) => r.id === showing && r.requestedBy === "user");
  // Open list: the row's hand list (Post by hand, or Finish on <app> for what its route can't send).
  const openList = (row: string) => () => {
    const a = pack?.apps.find((x) => rowOf(x) === row);
    if (pack && a) openHandList({ projectId: project.id, pack, row: a, route: routeOf(route.get(row)), vertical: shape.height > shape.width, onError: doc.setError });
  };
  // After a send through a service: Finish on <app>, for the first row that still has something by hand.
  const finishNow = (rows: PackApp[]) => { const a = pack && rows.find((x) => handItems(routeOf(route.get(rowOf(x))), pack, x).length > 0); if (a) openList(rowOf(a))(); };
  // Wait for the actual submission results and any open by-hand list before suggesting next steps.
  const [finishing, setFinishing] = useState<{ rows: PackApp[]; ids: string[] } | null>(null);
  useEffect(() => { setFinishing(null); setShowing(null); }, [project.id]);
  useEffect(() => {
    if (!finishing || showing) return;
    const results = finishing.ids.map(id => publishing.reviews.find(r => r.id === id));
    if (results.some(r => !r?.delivery || r.delivery.state === "sending")) return;
    const failed = results.find(r => r?.delivery?.state === "failed");
    setFinishing(null);
    if (failed) {
      setShowing(failed.id);
      return;
    }
    finishNow(finishing.rows);
  }, [finishing, showing, publishing.reviews]);
  // Small window: the video is a small picture beside Video and Cover, as tall as the two (see post-tab.css).
  const portrait = shapeOf(shape.width, shape.height) === "vertical";
  const left = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = left.current;
    if (!el) return;
    const page = el.closest<HTMLElement>(".flat-page");
    const bar = page?.querySelector<HTMLElement>(".post-sendbar");
    const measure = () => {
      // Only pin the portrait column if it clears the sticky send bar.
      if (portrait && page) {
        const available = page.clientHeight - parseFloat(getComputedStyle(page).paddingTop);
        const footer = bar ? bar.offsetHeight + parseFloat(getComputedStyle(bar).marginTop) : 0;
        el.classList.toggle("fits", el.offsetHeight + footer <= available);
      }
      const secs = [...el.querySelectorAll<HTMLElement>(":scope > .post-sec")];
      const beside = getComputedStyle(el).getPropertyValue("--post-compact").trim() === "1" && secs.length > 0;
      const h = beside ? secs.reduce((n, x) => n + x.offsetHeight, 0) + parseFloat(getComputedStyle(el).rowGap || "0") * (secs.length - 1) : null;
      setFit((was) => (h === null || was === null ? h : Math.abs(was - h) < 1 ? was : h));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    if (portrait && page) watch.observe(page);
    if (portrait && bar) watch.observe(bar);
    for (const x of el.querySelectorAll(":scope > .post-sec")) watch.observe(x);
    measure();
    return () => watch.disconnect();
  }, [!!saved, saved?.covers.length, portrait]);
  const pending = pendingApps(publishing.reviews, project.id, pack?.videoExportId ?? null, publishing.posts);
  // An agent's post for this video waiting for approval puts the send bar in waiting mode: the one that goes first,
  // the others one click away in ⋯. Edit on a scheduled post (Posts) puts it in scheduled mode instead.
  const waitingList: Held[] = publishing.reviews.filter((r) => (r.status === "waiting" || r.status === "stale") && !r.change)
    .sort((a, b) => (a.when ?? "").localeCompare(b.when ?? "") || a.createdAt.localeCompare(b.createdAt))
    .map((r) => ({
      kind: "waiting", id: r.id, apps: r.apps, when: r.when, slot: !!r.slot, status: r.status, approvalKey: r.approvalKey,
      service: r.senderName ?? r.agent ?? "Agent", destinations: new Map(r.payload.posts.map((p, index) => [r.apps[index], p])),
    }));
  const [pickedWaiting, setPickedWaiting] = useState<string | null>(null);
  const [sched, setSched] = useState<AskedPost | null>(null);
  const schedId = sched?.id ?? null, setSchedId = (_: null) => setSched(null);
  useEffect(() => {
    setSched(takeScheduled(project.id));
    const on = () => { const got = takeScheduled(project.id); if (got) setSched(got); };
    window.addEventListener("namicut:scheduled", on);
    return () => window.removeEventListener("namicut:scheduled", on);
  }, [project.id]);
  // Every part of that post: what its services hold, and by-hand apps waiting for their day.
  const parts = sched ? {
    records: publishing.posts.filter((p) => sched.parts.includes(p.reviewId) && p.status === "scheduled"),
    hand: publishing.reviews.filter((r) => sched.parts.includes(r.id) && r.senderKind === "manual" && r.status === "approved" && !!r.when && Date.parse(r.when) > Date.now() && unrecordedRows(r, publishing.posts).length > 0),
  } : null;
  // A record's row: the one naming its account, else the app's row without one.
  const rowFor = (p: Post) => { const r = pack?.apps.find((a) => a.app === p.app && !!p.account && a.account === p.account) ?? pack?.apps.find((a) => a.app === p.app && !a.account); return r ? rowOf(r) : rowOf(p); };
  const schedApps = parts ? [...parts.records.map(rowFor), ...parts.hand.flatMap((r) => unrecordedRows(r, publishing.posts))] : [];
  // A plain pack row may have been scheduled through a different connection than today's default.
  const scheduledDestinations = new Map<string, PayloadPost>();
  for (const record of parts?.records ?? []) {
    const original = publishing.reviews.find((r) => r.id === record.reviewId)?.payload.posts.find((p) => rowOf(p) === rowOf(record));
    const channel = channels.find((c) => c.key === record.account);
    scheduledDestinations.set(rowFor(record), original ?? { app: record.app, account: record.account, accountName: channel?.handle, text: "" });
  }
  for (const hand of parts?.hand ?? []) {
    for (const row of unrecordedRows(hand, publishing.posts)) {
      const original = hand.payload.posts[hand.apps.indexOf(row)];
      if (original) scheduledDestinations.set(row, original);
    }
  }
  const schedServices = [...new Set((parts?.records ?? []).flatMap((p) => (p.senderName ? [p.senderName] : [])))];
  const scheduled: Held | null = schedApps.length
    ? { kind: "scheduled", id: schedId!, apps: (pack?.apps ?? []).map(rowOf).filter((x) => schedApps.includes(x)), status: "scheduled", destinations: scheduledDestinations,
      when: [...parts!.records.map((p) => p.scheduledAt), ...parts!.hand.map((r) => r.when)].flatMap((t) => (t ? [t] : [])).sort()[0] ?? null,
      ...(schedServices.length ? { service: schedServices.join(" and ") } : {}) }
    : null;
  const waiting = waitingList.find((h) => h.id === pickedWaiting) ?? waitingList[0] ?? null;
  const held = scheduled ?? waiting;
  const [redo, setRedo] = useState<{ apps: string[]; video?: string; app?: { row: string; on: boolean } } | null>(null);
  const [recoveryTime, setRecoveryTime] = useState<string | null>(null);
  useEffect(() => setRecoveryTime(null), [project.id]);
  const [unscheduling, setUnscheduling] = useState(false);
  const setRow = (row: string, on: boolean) => { const a = pack?.apps.find((x) => rowOf(x) === row); if (a && a.on !== on) edit([{ op: "app.set", app: a.app, account: a.account ?? null, on }]); };
  const heldSwitch = (row: string, on: boolean) => {
    if (!held) return;
    const apps = on ? [...held.apps, row] : held.apps.filter((x) => x !== row);
    if (held.kind === "scheduled") return setRedo({ apps, app: { row, on } });
    if (!apps.length) return doc.setError("Keep at least one app, or Skip the post");
    // Waiting mode: the switch changes the waiting post and the pack.
    void act(async () => {
      if (pack?.apps.find((a) => rowOf(a) === row)?.on !== on) { setRow(row, on); await doc.flush(); }
      await window.nami.call("reviewEdit", { reviewId: held.id, apps });
    });
  };
  // The replacement draft stays available if a connection can't reschedule it.
  const reschedule = async () => {
    if (!scheduled?.when || !redo || !pack) return;
    let next = pack;
    if (redo.app) {
      const row = next.apps.find((a) => rowOf(a) === redo.app!.row);
      if (!row) throw new Error("The account was removed. Pick the accounts again.");
      next = applyPackOps(next, [{ op: "app.set", app: row.app, account: row.account ?? null, on: redo.app.on }], { by: "user" });
    }
    if (redo.video) next = applyPackOps(next, [{ op: "video", exportId: redo.video }], { by: "user" });
    doc.replace(next);
    await doc.flush();
    const saved = await PACK_KIND.read(project.id);
    if (PACK_KIND.key(saved) !== PACK_KIND.key(next)) throw new Error("The replacement draft hasn't saved. The original schedule is still in place.");
    setRecoveryTime(scheduled.when);
    await window.nami.call("postReplace", { projectId: project.id, reviewId: scheduled.id, when: scheduled.when, apps: redo.apps, version: saved.version });
    setRedo(null);
    setSchedId(null);
    setRecoveryTime(null);
  };
  const vertical = shape.height > shape.width;
  const copyText = (how: "copy" | "save") => {
    if (!pack) return;
    void act(() => window.nami.call(how === "copy" ? "copyPublish" : "exportPublish", { text: packText(pack, { vertical }) }));
  };
  const copyLast = () => void act(async () => {
    const last: Pack | null = await window.nami.call("lastPack");
    if (!last) throw new Error("No other video has a pack yet.");
    doc.replace(shapeFrom(last, chosen?.record.id ?? null));
  });
  const deleteExport = async (c: ExportChoice) => {
    const next: DeliveryManifest = await window.nami.call("deleteExport", { projectId: project.id, id: c.record.id });
    // The pack's video was deleted: it moves to the Final one (or the newest video left).
    if (!empty && saved?.videoExportId === c.record.id) {
      const to = exportChoices(next).find((x) => x.video && x.final) ?? exportChoices(next).find((x) => x.video);
      doc.edit([{ op: "video", exportId: to?.record.id ?? null }]);
    }
    if (looking === c.record.id) setLooking(null);
  };
  return (
    <section className="post-tab">
      <PageNotices doc={doc} />
      <div className="post-grid">
        <div className={portrait ? "post-left portrait" : "post-left"} ref={left}>
          <Stage src={video ? previewURL(video) : null} width={shape.width} height={shape.height} fit={fit} />
          <ExportRow choices={choices} chosen={chosen} busy={busy} previewURL={previewURL}
            canExport={project.clips.length > 0 && !choices.some((c) => c.video && c.record.revision === project.revision)}
            onPick={(id) => (scheduled && id !== saved?.videoExportId ? setRedo({ apps: scheduled.apps, video: id }) : empty ? setLooking(id) : doc.edit([{ op: "video", exportId: id }]))}
            onExport={onExport} onMarkFinal={onMarkFinal} onDelete={deleteExport} act={act} />
          {pack && (
            <Covers key={JSON.stringify([project.id, video?.id])} pack={pack} projectId={project.id} tile={coverTile(shape.width, shape.height, fit !== null)} video={video} videoSrc={video ? previewURL(video) : null}
              edit={edit} saveCover={saveCover} setError={doc.setError} />
          )}
        </div>
        <div className="post-right">
          {pack && (
            <>
              <Titles pack={pack} edit={edit} />
              <Posts key={project.id} pack={pack} channels={channels} route={route} posts={publishing.posts} pending={pending} edit={edit} held={held} onHeldSwitch={heldSwitch}
                projectId={project.id} problems={problems} slots={slotOn && !held ? slots ?? null : null} onOpenList={openList}
                menu={<PostsMenu empty={empty} waiting={held?.kind === "waiting" ? held : null} others={held?.kind === "waiting" ? waitingList.filter((h) => h.id !== held.id) : []}
                  onPick={setPickedWaiting} onCopy={copyText} onCopyLast={copyLast} />} />
              <Notes pack={pack} edit={edit} projectId={project.id} setError={doc.setError} />
            </>
          )}
        </div>
        {pack && (
          <SendBar pack={pack} project={project} route={route} connected={channels.length > 0} posts={publishing.posts} pending={pending} busy={busy || !!finishing} held={held} recoveryTime={recoveryTime}
            problems={problems} slots={slots} setSlots={setSlots} slotOn={slotOn} setSlotOn={setSlotOn}
            onUnschedule={() => setUnscheduling(true)} onLeave={() => setSchedId(null)}
            ensure={ensure} flush={doc.flush} onShow={setShowing} onFinish={(rows, ids) => setFinishing({ rows, ids })} setError={doc.setError} />
        )}
      </div>
      {redo && scheduled && (
        <RescheduleDialog service={scheduled.service ?? "NamiCut"} from={scheduled.apps} to={redo.apps} when={scheduled.when} video={!!redo.video}
          onClose={() => setRedo(null)} onConfirm={() => act(reschedule)} />
      )}
      {unscheduling && scheduled && (
        <UnscheduleDialog service={scheduled.service} apps={scheduled.apps} onClose={() => setUnscheduling(false)}
          onConfirm={() => act(async () => { await window.nami.call("postCancel", { projectId: project.id, reviewId: scheduled.id }); setUnscheduling(false); setSchedId(null); })} />
      )}
      {shown && <PostResultDialog review={shown} posts={publishing.posts} vertical={vertical} setError={doc.setError}
        onClose={() => setShowing(null)} />}
    </section>
  );
}
