import { words } from "../../../packages/project-core/platform-words";
import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { PAGE_APPS, blockText, type Block, type Page, type PageApp, type PageOp } from "../../../packages/project-core/page";
import {
  APP_RULES, COMMENT_MAX, LETTERS, addCover, applyPackOps, isEmptyPack, mergePack, packText, rowOf, shapeFrom, startPack,
  type Pack, type PackApp, type PackOp,
} from "../../../packages/project-core/publish-pack";
import { sentFor, sentRows, type PayloadPost, type Post } from "../../../packages/project-core/posts";
import { pendingApps, SCHEDULE_CHANGE_LEAD_MS, unrecordedRows } from "../../../packages/project-core/post-queue";
import {
  addable, coverTile, dayText, defaultPostTime, exportChoices, lengthText, rowChannels, rowMissing, sizeText, stageBox, startRows,
  type Channel, type ExportChoice,
} from "../../../packages/project-core/posting";
import { PageEditor, PageNotices, useSaved, type DocKind, type MenuItem } from "./page-blocks";
import { useDialogFocus } from "./dialog-focus";
import { Dialog, Pop, useMenu } from "./layer";
import { Player } from "./post-player";
import { usePublishing, PostResultDialog, sentBadge, whenText, type ReviewView } from "./publish-review";
import { AppIcon } from "./app-logos";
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

/** Channels from Settings → Posting, reloaded when the window comes back into focus. */
function useChannels() {
  const [channels, setChannels] = useState<Channel[]>([]);
  useEffect(() => {
    const load = () => void window.nami.call("postingRead").then((r: { channels: Channel[] }) => setChannels(r.channels)).catch(() => {});
    load();
    window.addEventListener("focus", load);
    window.addEventListener("namicut:posting", load);
    return () => { window.removeEventListener("focus", load); window.removeEventListener("namicut:posting", load); };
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
const Check = () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const Cross = () => <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={`post-switch ${on ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); onChange(!on); }} />;
}

/** A textarea that grows with its text. */
function Area({ value, minRows = 1, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = Math.max(el.scrollHeight + 2, minRows * 19 + 20) + "px";
  }, [value]);
  return <textarea ref={ref} rows={minRows} value={value} {...rest} />;
}

/** Pack edits: `edit` takes ops (or a function of the latest pack), `replace` swaps the whole pack. */
type Edit = (ops: PackOp[] | ((p: Pack) => PackOp[]), group?: string) => boolean;

/* ---------- Left column: the video, the export select, the covers ---------- */

function Stage({ src, width, height }: { src: string | null; width: number; height: number }) {
  // The stage hugs the video: its real picture size once known (an export's record can be off), else the record's.
  const [real, setReal] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => setReal(null), [src]);
  const box = stageBox(real?.w ?? width, real?.h ?? height);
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

const choiceText = (c: ExportChoice) => c.video ? `${c.name} · ${lengthText(c.record.duration)} · ${dayText(c.record.createdAt)}` : c.name;

function ExportRow({ choices, chosen, busy, canExport, onPick, onExport, onMarkFinal, onDelete, act }: {
  choices: ExportChoice[]; chosen: ExportChoice | undefined; busy: boolean; canExport: boolean;
  onPick: (id: string) => void; onExport: () => void; onMarkFinal: (id: string) => Promise<void>; onDelete: (c: ExportChoice) => Promise<void>;
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const list = useMenu();
  const more = useMenu();
  const [deleting, setDeleting] = useState<{ c: ExportChoice; why: string | null } | null>(null);
  const [working, setWorking] = useState(false);
  const reveal = (r: ExportRecord) => void act(() => window.nami.call("revealExport", { id: r.id }));
  const videos = choices.filter((c) => c.video), others = choices.filter((c) => !c.video);
  const row = (c: ExportChoice) => (
    <button key={c.record.id} role="option" aria-selected={c === chosen} className="post-export-option"
      onClick={() => { list.close(); c.video ? onPick(c.record.id) : reveal(c.record); }}>
      <span className="post-export-check">{c === chosen && <Check />}</span>
      <span>{c.name}</span>
      <span className="post-muted">{sizeText(c.record.bytes)}</span>
      <span className="post-muted">{lengthText(c.record.duration)}</span>
      <span className="post-muted">{dayText(c.record.createdAt)}</span>
    </button>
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
          <button className="post-select" aria-haspopup="listbox" aria-expanded={list.open} disabled={!choices.length} onClick={list.toggle}>
            {chosen ? choiceText(chosen) : "No exports"}<Chev />
          </button>
          <Pop m={list} role="listbox" label="Exports" className="post-menu post-export-menu">
            {videos.map(row)}
            {others.length > 0 && videos.length > 0 && <hr />}
            {others.map(row)}
          </Pop>
        </div>
        <div className="post-menu-wrap" ref={more.anchor}>
          <button className="post-icon-button" aria-label="Export actions" aria-haspopup="menu" aria-expanded={more.open} disabled={!chosen} onClick={more.toggle}><More /></button>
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
        <button className="post-button" disabled={busy || !canExport} onClick={onExport}>New export</button>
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

function Covers({ pack, projectId, tile, video, videoSrc, edit, replace, setError }: {
  pack: Pack; projectId: string; tile: { width: number; height: number }; video: ExportRecord | undefined; videoSrc: string | null;
  edit: Edit; replace: (p: Pack) => void; setError: (s: string) => void;
}) {
  const menu = useMenu();
  const [frame, setFrame] = useState(false);
  const [preview, setPreview] = useState("");
  const add = (path: string) => { try { replace(addCover(pack, path)); } catch (e) { setError(clean(e)); } };
  const size = { width: tile.width, height: tile.height };
  return (
    <section className="post-sec">
      <h3>Cover</h3>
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
              <button role="menuitem" disabled={!video} onClick={() => { menu.close(); setFrame(true); }}>Frame from the video…</button>
              <button role="menuitem" onClick={async () => {
                menu.close();
                const f = await window.nami.call("packCoverFile", { projectId }).catch((e: unknown) => { setError(clean(e)); return null; });
                if (f) add(f.path);
              }}>Choose an image…</button>
              <button role="menuitem" onClick={() => { menu.close(); void navigator.clipboard?.writeText("Make 3 cover options for this video and add them to the NamiCut Publishing pack."); }}>Copy a prompt for your agent</button>
            </Pop>
          </div>
        )}
      </div>
      {preview && <CoverViewer covers={pack.covers} projectId={projectId} id={preview} show={setPreview}
        close={() => setPreview("")} pick={id => edit([{ op: "cover.pick", id }])} />}
      {frame && video && videoSrc && (
        <FrameDialog video={video} src={videoSrc} onClose={() => setFrame(false)} onPick={async (t) => {
          const f = await window.nami.call("packCoverFrame", { projectId, exportId: video.id, time: t }).catch((e: unknown) => { setError(clean(e)); return null; });
          if (f) add(f.path);
          setFrame(false);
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

/** "Copy from…": another row's text (and title and settings), into this one. */
function CopyFrom({ a, pack, route, edit }: { a: PackApp; pack: Pack; route: Route; edit: Edit }) {
  const m = useMenu();
  const others = pack.apps.filter((x) => x !== a);
  if (!others.length) return null;
  return (
    <div className="post-menu-wrap" ref={m.anchor}>
      <button className="post-text-button" aria-haspopup="menu" aria-expanded={m.open} onClick={m.toggle}>Copy from…</button>
      <Pop m={m}>
        {others.map((x) => (
          <button key={rowOf(x)} role="menuitem" onClick={() => { m.close(); edit([{ op: "app.copy", app: a.app, account: a.account ?? null, fromApp: x.app, fromAccount: x.account ?? null }]); }}>
            <AppIcon app={x.app} />{rowName(x, route)}
          </button>
        ))}
      </Pop>
    </div>
  );
}

function AppBody({ a, pack, route, edit }: { a: PackApp; pack: Pack; route: Route; edit: Edit }) {
  const rules = APP_RULES[a.app];
  const set = (v: Partial<PackApp>) => edit([{ op: "app.set", app: a.app, account: a.account ?? null, ...v } as PackOp]);
  const near = a.text.length > rules.text * 0.9;
  return (
    <div className="post-acc-body">
      {rules.title && (
        <>
          <span className="post-acc-label">Title</span>
          <div className="post-seg" role="radiogroup" aria-label="Title">
            {pack.titles.map((t, i) => (
              <button key={t.id} role="radio" aria-checked={a.titleId === t.id} className={a.titleId === t.id ? "on" : ""} onClick={() => set({ titleId: t.id })}>{LETTERS[i]}</button>
            ))}
            <button role="radio" aria-checked={!a.titleId} className={!a.titleId ? "on" : ""} onClick={() => set({ titleId: null as any })}>None</button>
          </div>
        </>
      )}
      <span className="post-acc-label">{rules.field}</span>
      <div className="post-acc-text">
        <Area className="post-field" value={a.text} maxLength={rules.text} minRows={3} placeholder={rules.field} aria-label={rules.field} onChange={(e) => set({ text: e.target.value })} />
        {near && <small className="post-count">{a.text.length} / {rules.text}</small>}
      </div>
      {a.app === "youtube" && (
        <>
          <span className="post-acc-label">Tags</span>
          <input className="post-field" value={a.extra?.tags ?? ""} maxLength={500} placeholder="Tags" aria-label="Tags" onChange={(e) => set({ extra: { ...a.extra, tags: e.target.value } })} />
        </>
      )}
      {a.app === "pinterest" && (
        <>
          <span className="post-acc-label">Link</span>
          <input className="post-field" value={a.extra?.link ?? ""} maxLength={2000} placeholder="Link" aria-label="Link" onChange={(e) => set({ extra: { ...a.extra, link: e.target.value } })} />
        </>
      )}
      {COMMENT_MAX[a.app] && (
        <>
          <span className="post-acc-label">First comment</span>
          <input className="post-field" value={a.extra?.comment ?? ""} maxLength={COMMENT_MAX[a.app]} placeholder="First comment" aria-label="First comment" onChange={(e) => set({ extra: { ...a.extra, comment: e.target.value } })} />
        </>
      )}
      {rules.privacy && (
        <>
          <span className="post-acc-label">Privacy</span>
          <div><select className="post-select-native" value={a.privacy ?? rules.privacy[0]} aria-label="Privacy" onChange={(e) => set({ privacy: e.target.value })}>
            {rules.privacy.map((p) => <option key={p}>{p}</option>)}
          </select></div>
        </>
      )}
      {(a.app === "youtube" || a.app === "tiktok") && (
        <>
          <span className="post-acc-label">Made with AI</span>
          <div><Switch on={!!a.aiLabel} label="Made with AI" onChange={(aiLabel) => set({ aiLabel })} /></div>
        </>
      )}
      <span />
      <div className="post-row-actions">
        <CopyFrom a={a} pack={pack} route={route} edit={edit} />
        <button className="post-text-button post-remove-app" onClick={() => edit([{ op: "app.remove", app: a.app, account: a.account ?? null }])}>Remove</button>
      </div>
    </div>
  );
}

function Posts({ pack, channels, route, posts, pending, edit, held, onHeldSwitch, menu }: {
  pack: Pack; channels: Channel[]; route: Route; posts: Post[]; edit: Edit;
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
                  <span className="post-acc-name">{name}</span>
                  {!destination && !ch && !a.account && <span className="post-tag">By hand</span>}
                  <span className="post-acc-preview">{preview}</span>
                  {!destination && rowMissing(a, route) ? <span className="pack-badge bad">Missing</span>
                    : sentBadge(posts, pack.videoExportId, a, destination ? destination.account : ch?.key) ?? (pending.has(id) && <span className="pack-badge warn">{whenText(pending.get(id)!)}</span>)}
                  <Chev className="post-acc-chev" />
                </div>
                {isOpen && <AppBody a={a} pack={pack} route={route} edit={edit} />}
              </div>
            );
          })}
        </div>
      )}
      {rest.length > 0 && (
        <div className="post-menu-wrap post-add-app" ref={add.anchor}>
          <button className="post-button" aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Plus />Add app</button>
          <Pop m={add}>
            {rest.map((x) => {
              // The app's own first account on a video without that app is its plain row, as before accounts.
              const account = x.channel && !first(x.channel) ? x.channel.key : undefined;
              return (
                <button key={x.channel?.key ?? x.app} role="menuitem" onClick={() => { edit([{ op: "app.set", app: x.app, account: account ?? null, on: true }]); setOpen(rowOf({ app: x.app, account })); add.close(); }}>
                  <AppIcon app={x.app} />{APP_RULES[x.app].label}{x.channel?.handle ? ` · ${x.channel.handle}` : ""}
                </button>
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
type Held = { kind: "waiting" | "scheduled"; id: string; apps: string[]; when: string | null; status: string; service?: string; approvalKey?: string; destinations?: Map<string, PayloadPost> };
const heldText = (h: Held) => `${names(h.apps)} · ${h.when ? whenText(h.when) : "Now"}`;

/** ⋯ beside the Posts heading: the pack's text, and (while several posts wait for approval) which one the send box holds. */
function PostsMenu({ empty, waiting, others, onPick, onCopy, onCopyLast }: {
  empty: boolean; waiting: Held | null; others: Held[]; onPick: (id: string) => void; onCopy: (how: "copy" | "save") => void; onCopyLast: () => void;
}) {
  const more = useMenu();
  return (
    <div className="post-menu-wrap" ref={more.anchor}>
      <button className="post-icon-button" aria-label="More" aria-haspopup="menu" aria-expanded={more.open} onClick={more.toggle}><More /></button>
      <Pop m={more} right>
        {empty && <button role="menuitem" onClick={() => { more.close(); onCopyLast(); }}>Copy from last video</button>}
        <button role="menuitem" onClick={() => { more.close(); onCopy("copy"); }}>Copy all text</button>
        <button role="menuitem" onClick={() => { more.close(); onCopy("save"); }}>Save text file…</button>
        {waiting && others.length > 0 && <hr />}
        {waiting && others.length > 0 && [waiting, ...others].map((h) => (
          <button key={h.id} role="menuitemradio" aria-checked={h.id === waiting.id} onClick={() => { more.close(); onPick(h.id); }}>
            <span className="post-check">{h.id === waiting.id && <Check />}</span>{heldText(h)}
          </button>
        ))}
      </Pop>
    </div>
  );
}

/**
 * The send box, bottom right. Normal: Now ▾ / a time, and a button that says what it does (Post to 2 apps). While a
 * post is held it shows that post's time with its own buttons: Skip · Approve for one waiting for approval,
 * Unschedule · Cancel · Save for a scheduled one being edited.
 */
function SendBar({ pack, project, route, posts, pending, busy, held, recoveryTime, onUnschedule, onLeave, ensure, flush, onShow, setError }: {
  pack: Pack; project: { id: string; name?: string }; route: Route; posts: Post[]; pending: Map<string, string>; busy: boolean;
  held: Held | null;
  recoveryTime: string | null;
  onUnschedule: () => void; onLeave: () => void;
  /** Saves the pack (creating it from the empty layout first) before anything is sent. */
  ensure: () => Promise<void>; flush: () => Promise<void>;
  onShow: (id: string) => void; setError: (s: string) => void;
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
  const when = held ? (moved ?? (held.when ? new Date(held.when) : null)) : mine;
  // A row whose account is gone stays behind; the rest still go.
  const on = pack.apps.filter((a) => a.on && !rowMissing(a, route));
  const sent = sentRows(posts, pack.videoExportId);
  const done = (a: PackApp) => !!sentFor(sent, a, route.get(rowOf(a))?.key) || pending.has(rowOf(a));
  const again = !waiting && on.length > 0 && on.every(done);
  // What this press sends: the switched-on accounts that haven't gone out yet (all of them for "again").
  const todo = again ? on : on.filter((a) => !done(a));
  const to = todo.length === 1 ? APP_RULES[todo[0].app].label : `${todo.length} accounts`;
  const leadMs = scheduled ? SCHEDULE_CHANGE_LEAD_MS : 60_000;
  const late = !!when && when.getTime() <= Date.now() + leadMs;
  const run = async (fn: () => Promise<void>) => {
    setSending(true);
    try { await fn(); } catch (e) { setError(clean(e)); } finally { setSending(false); }
  };
  const setWhen = (d: Date | null) => {
    if (scheduled) return setMoved(d);
    if (!waiting) return setMine(d);
    void run(async () => { await window.nami.call("reviewEdit", { reviewId: waiting.id, when: d?.toISOString() ?? null }); });
  };
  const post = () => run(async () => {
    await ensure();
    const saved = await PACK_KIND.read(project.id);
    if (PACK_KIND.key(pack) !== PACK_KIND.key(saved)) throw new Error("The post changed. Check the Post tab and try again.");
    const destinations = todo.map((row) => [rowOf(row), route.get(rowOf(row))?.key ?? null]);
    const out: ReviewView[] = await window.nami.call("postSend", { projectId: project.id, when: mine?.toISOString() ?? null, again, version: saved.version, destinations });
    const byHand = out.find((r) => r.senderKind === "manual");
    if (byHand) onShow(byHand.id);
    setMine(null);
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
  return (
    <div className={`post-sendbar ${held ? held.kind : ""}`}>
      <div className="post-send-box">
      {waiting && <button className="post-button" disabled={sending} onClick={() => void skip()}>Skip</button>}
      {scheduled && <button className="post-button" disabled={sending} onClick={onUnschedule}>Unschedule</button>}
      <div className="post-menu-wrap" ref={whenMenu.anchor}>
        <button className={`post-select ${late ? "warn" : ""}`} aria-haspopup="menu" aria-expanded={whenMenu.open} disabled={sending}
          onClick={() => { if (scheduled) { whenMenu.close(); sched.setOpen(!sched.open); } else { sched.close(); whenMenu.toggle(); } }}>
          {when ? whenText(when.toISOString()) : "Now"}<Chev />
        </button>
        <Pop m={whenMenu} up right>
          <button role="menuitemradio" aria-checked={!when} onClick={() => { whenMenu.close(); setWhen(null); }}><span className="post-check">{!when && <Check />}</span>Now</button>
          <button role="menuitemradio" aria-checked={!!when} onClick={() => { whenMenu.close(); sched.setOpen(true); }}><span className="post-check">{when && <Check />}</span>Schedule…</button>
        </Pop>
        <Pop m={sched} up right role="dialog" label="Schedule" className="post-pop">
          <SchedulePopover start={when && !late ? when : defaultPostTime()} onSet={setWhen} onClose={sched.close} leadMs={leadMs} />
        </Pop>
      </div>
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
        <button className="post-button home-primary post-go" disabled={busy || sending || !pack.videoExportId || !on.length || late} onClick={() => void post()}>
          {sending ? (mine ? "Scheduling…" : "Posting…") : again ? (mine ? "Schedule again" : "Post again") : !todo.length ? (mine ? "Schedule" : "Post") : mine ? `Schedule for ${to}` : `Post to ${to}`}
        </button>
      )}
      </div>
    </div>
  );
}

/* ---------- The tab ---------- */

export function ProjectPublish({ doc, project, delivery, madeFor, busy, previewURL, onExport, onMarkFinal }: {
  doc: PackDoc;
  project: { id: string; name?: string; canvas: { width: number; height: number }; clips: unknown[] };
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
  // No pack yet: the normal layout with empty fields (one Title A, the apps switched on in Settings → Posting).
  // It becomes the pack on the first edit, or on Post.
  const firstRows = startRows(channels, madeFor);
  const blank = useMemo(() => startPack(chosen?.record.id ?? null, firstRows),
    [project.id, chosen?.record.id, JSON.stringify(firstRows)]);
  const pack = !saved ? null : empty ? blank : saved;
  const route = useMemo(() => rowChannels(pack?.apps ?? [], channels), [pack?.apps, channels]);
  const edit: Edit = (ops, group) => {
    if (!empty || !pack) return doc.edit(ops, group);
    try {
      doc.replace(applyPackOps(pack, typeof ops === "function" ? ops(pack) : ops, { by: "user" }));
      return true;
    } catch (e) { doc.setError(clean(e)); return false; }
  };
  const replace = (p: Pack) => doc.replace(p);
  const ensure = async () => { if (empty && pack) doc.replace(pack); await doc.flush(); };
  // Sending: posts and sends for this video. After Post, a by-hand send opens its steps.
  const publishing = usePublishing(project.id);
  const [showing, setShowing] = useState<string | null>(null);
  const shown = publishing.reviews.find((r) => r.id === showing && r.requestedBy === "user");
  const pending = pendingApps(publishing.reviews, project.id, pack?.videoExportId ?? null, publishing.posts);
  // An agent's post for this video waiting for approval puts the send bar in waiting mode: the one that goes first,
  // the others one click away in ⋯. Edit on a scheduled post (Posts) puts it in scheduled mode instead.
  const waitingList: Held[] = publishing.reviews.filter((r) => (r.status === "waiting" || r.status === "stale") && !r.change)
    .sort((a, b) => (a.when ?? "").localeCompare(b.when ?? "") || a.createdAt.localeCompare(b.createdAt))
    .map((r) => ({
      kind: "waiting", id: r.id, apps: r.apps, when: r.when, status: r.status, approvalKey: r.approvalKey,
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
        <div className="post-left">
          <Stage src={video ? previewURL(video) : null} width={shape.width} height={shape.height} />
          <ExportRow choices={choices} chosen={chosen} busy={busy} canExport={project.clips.length > 0}
            onPick={(id) => (scheduled && id !== saved?.videoExportId ? setRedo({ apps: scheduled.apps, video: id }) : empty ? setLooking(id) : doc.edit([{ op: "video", exportId: id }]))}
            onExport={onExport} onMarkFinal={onMarkFinal} onDelete={deleteExport} act={act} />
          {pack && (
            <Covers pack={pack} projectId={project.id} tile={coverTile(shape.width, shape.height)} video={video} videoSrc={video ? previewURL(video) : null}
              edit={edit} replace={replace} setError={doc.setError} />
          )}
        </div>
        <div className="post-right">
          {pack && (
            <>
              <Titles pack={pack} edit={edit} />
              <Posts key={project.id} pack={pack} channels={channels} route={route} posts={publishing.posts} pending={pending} edit={edit} held={held} onHeldSwitch={heldSwitch}
                menu={<PostsMenu empty={empty} waiting={held?.kind === "waiting" ? held : null} others={held?.kind === "waiting" ? waitingList.filter((h) => h.id !== held.id) : []}
                  onPick={setPickedWaiting} onCopy={copyText} onCopyLast={copyLast} />} />
              <Notes pack={pack} edit={edit} projectId={project.id} setError={doc.setError} />
            </>
          )}
        </div>
        {pack && (
          <SendBar pack={pack} project={project} route={route} posts={publishing.posts} pending={pending} busy={busy} held={held} recoveryTime={recoveryTime}
            onUnschedule={() => setUnscheduling(true)} onLeave={() => setSchedId(null)}
            ensure={ensure} flush={doc.flush} onShow={setShowing} setError={doc.setError} />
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
      {shown && <PostResultDialog review={shown} posts={publishing.posts} vertical={vertical} setError={doc.setError} onClose={() => setShowing(null)} />}
    </section>
  );
}
