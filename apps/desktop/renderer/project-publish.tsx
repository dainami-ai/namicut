import React, { useEffect, useRef, useState } from "react";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { PAGE_APPS, blockText, type Block, type Page, type PageApp, type PageOp } from "../../../packages/project-core/page";
import {
  APP_RULES, COMMENT_MAX, LETTERS, addCover, applyPackOps, isEmptyPack, mergePack, packText, shapeFrom, startPack,
  type Pack, type PackApp, type PackOp,
} from "../../../packages/project-core/publish-pack";
import { sentApps, type Post } from "../../../packages/project-core/posts";
import { coverTile, dayText, defaultPostTime, exportChoices, lengthText, senderFor, sizeText, stageBox, type Channel, type ExportChoice } from "../../../packages/project-core/posting";
import { PageEditor, PageNotices, usePopup, useSaved, type DocKind, type MenuItem } from "./page-blocks";
import { usePublishing, ReviewDialog, sentBadge, whenText, type ReviewView } from "./publish-review";
import { AppIcon } from "./app-logos";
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
const Chev = ({ className = "post-chev" }: { className?: string }) => (
  <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
);
const Plus = () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
const More = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>;
const Star = () => <svg className="post-star" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>;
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

/** A menu under (or above) its button, as wide as its longest row. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = usePopup(open, () => setOpen(false));
  return { open, setOpen, ref, toggle: () => setOpen(!open), close: () => setOpen(false) };
}

/* ---------- Left column: the video, the export select, the covers ---------- */

function Stage({ src, width, height }: { src: string | null; width: number; height: number }) {
  const box = stageBox(width, height);
  const ref = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  useEffect(() => { setPlaying(false); setTime(0); setLength(0); }, [src]);
  const seek = (e: React.PointerEvent) => {
    const v = ref.current, b = bar.current;
    if (!v || !b || !length) return;
    const at = (x: number) => { const r = b.getBoundingClientRect(); v.currentTime = Math.max(0, Math.min(1, (x - r.left) / r.width)) * length; };
    at(e.clientX);
    const move = (m: PointerEvent) => at(m.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const clock = (s: number) => lengthText(s * 1e6);
  const share = length ? (time / length) * 100 : 0;
  return (
    <div className="post-stage" style={{ width: box.width, height: box.height }}>
      {src ? (
        <>
          <video ref={ref} src={src} style={{ width: box.videoWidth, height: box.videoHeight }} preload="metadata" playsInline
            onLoadedMetadata={(e) => setLength(e.currentTarget.duration || 0)} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onClick={() => (playing ? ref.current?.pause() : void ref.current?.play())} />
          <div className="post-player">
            <button aria-label={playing ? "Pause" : "Play"} onClick={() => (playing ? ref.current?.pause() : void ref.current?.play())}>
              {playing
                ? <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></svg>
                : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" /></svg>}
            </button>
            <span className="post-tc">{clock(time)} / {clock(length)}</span>
            <span className="post-bar" ref={bar} onPointerDown={seek}><i style={{ width: `${share}%` }} /><b style={{ left: `${share}%` }} /></span>
          </div>
        </>
      ) : (
        <svg className="post-stage-empty" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M12 4v11m-4-4 4 4 4-4M4 15v4h16v-4" /></svg>
      )}
    </div>
  );
}

const choiceText = (c: ExportChoice) => c.video ? `${c.name} · ${lengthText(c.record.duration)} · ${dayText(c.record.createdAt)}` : c.name;

function ExportRow({ choices, chosen, busy, canExport, onPick, onExport, onMarkFinal, act }: {
  choices: ExportChoice[]; chosen: ExportChoice | undefined; busy: boolean; canExport: boolean;
  onPick: (id: string) => void; onExport: () => void; onMarkFinal: (id: string) => Promise<void>; act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const list = useMenu();
  const more = useMenu();
  const reveal = (r: ExportRecord) => void act(() => window.nami.call("revealExport", { id: r.id }));
  const videos = choices.filter((c) => c.video), others = choices.filter((c) => !c.video);
  const row = (c: ExportChoice) => (
    <button key={c.record.id} role="option" aria-selected={c === chosen} className="post-export-option"
      onClick={() => { list.close(); c.video ? onPick(c.record.id) : reveal(c.record); }}>
      <span className="post-export-star">{c.final && <Star />}</span>
      <span>{c.name}</span>
      <span className="post-muted">{sizeText(c.record.bytes)}</span>
      <span className="post-muted">{lengthText(c.record.duration)}</span>
      <span className="post-muted">{dayText(c.record.createdAt)}</span>
    </button>
  );
  return (
    <div className="post-export-row">
      <div className="post-menu-wrap" ref={list.ref}>
        <button className="post-select" aria-haspopup="listbox" aria-expanded={list.open} disabled={!choices.length} onClick={list.toggle}>
          {chosen?.final && <Star />}{chosen ? choiceText(chosen) : "No exports"}<Chev />
        </button>
        {list.open && (
          <div className="post-menu post-export-menu" role="listbox">
            {videos.map(row)}
            {others.length > 0 && videos.length > 0 && <hr />}
            {others.map(row)}
          </div>
        )}
      </div>
      <div className="post-menu-wrap" ref={more.ref}>
        <button className="post-icon-button" aria-label="Export actions" aria-haspopup="menu" aria-expanded={more.open} disabled={!chosen} onClick={more.toggle}><More /></button>
        {more.open && chosen && (
          <div className="post-menu" role="menu">
            <button role="menuitem" onClick={() => { more.close(); reveal(chosen.record); }}>Show file</button>
            <button role="menuitem" onClick={() => { more.close(); void act(() => window.nami.call("fileAction", { action: "copy", path: chosen.record.path })); }}>Copy path</button>
            <button role="menuitem" onClick={() => { more.close(); void act(() => window.nami.call("copyExport", { id: chosen.record.id, final: chosen.final })); }}>Save copy…</button>
            {!chosen.final && <button role="menuitem" disabled={busy} onClick={() => { more.close(); void act(() => onMarkFinal(chosen.record.id)); }}>Set final</button>}
          </div>
        )}
      </div>
      <button className="post-button" disabled={busy || !canExport} onClick={onExport}>New export</button>
    </div>
  );
}

function Covers({ pack, projectId, tile, video, videoSrc, edit, replace, setError }: {
  pack: Pack; projectId: string; tile: { width: number; height: number }; video: ExportRecord | undefined; videoSrc: string | null;
  edit: (ops: PackOp[]) => void; replace: (p: Pack) => void; setError: (s: string) => void;
}) {
  const menu = useMenu();
  const [frame, setFrame] = useState(false);
  const add = (path: string) => { try { replace(addCover(pack, path)); } catch (e) { setError(String(e).replace(/^Error: /, "")); } };
  const size = { width: tile.width, height: tile.height };
  return (
    <section className="post-sec">
      <h3>Cover</h3>
      <div className="post-covers">
        {pack.covers.map((c, i) => (
          <div key={c.id} className={`post-cover ${c.picked ? "on" : ""}`} style={size}>
            <button className="post-cover-pick" aria-label={`Use cover ${LETTERS[i]}`} aria-pressed={c.picked} onClick={() => edit([{ op: "cover.pick", id: c.id }])}>
              <img src={coverURL(projectId, c.path)} alt="" draggable={false} />
            </button>
            <span className="post-letter">{LETTERS[i]}</span>
            <button className="post-cover-x" aria-label={`Remove cover ${LETTERS[i]}`} onClick={() => edit([{ op: "cover.remove", id: c.id }])}><Cross /></button>
          </div>
        ))}
        {pack.covers.length < 3 && (
          <div className="post-menu-wrap" ref={menu.ref}>
            <button className="post-cover-add" style={size} aria-label="Add a cover" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}><Plus /></button>
            {menu.open && (
              <div className="post-menu" role="menu">
                <button role="menuitem" disabled={!video} onClick={() => { menu.close(); setFrame(true); }}>Frame from the video…</button>
                <button role="menuitem" onClick={async () => {
                  menu.close();
                  const f = await window.nami.call("packCoverFile", { projectId }).catch((e: unknown) => { setError(String(e)); return null; });
                  if (f) add(f.path);
                }}>Choose an image…</button>
                <button role="menuitem" onClick={() => { menu.close(); void navigator.clipboard?.writeText("Make 3 cover options for this video and add them to the NamiCut Publishing pack."); }}>Copy a prompt for your agent</button>
              </div>
            )}
          </div>
        )}
      </div>
      {frame && video && videoSrc && (
        <FrameDialog video={video} src={videoSrc} onClose={() => setFrame(false)} onPick={async (t) => {
          const f = await window.nami.call("packCoverFrame", { projectId, exportId: video.id, time: t }).catch((e: unknown) => { setError(String(e)); return null; });
          if (f) add(f.path);
          setFrame(false);
        }} />
      )}
    </section>
  );
}

function FrameDialog({ video, src, onClose, onPick }: { video: ExportRecord; src: string; onClose: () => void; onPick: (t: number) => Promise<void> }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="modal-backdrop pack-frame-backdrop" onClick={onClose}>
      <div className="pack-frame-dialog" role="dialog" aria-label="Pick a frame for the cover" onClick={(e) => e.stopPropagation()}>
        <header><h2>Pick a frame</h2></header>
        <video ref={ref} src={src} controls preload="auto" className={video.height > video.width ? "tall" : ""} />
        <footer>
          <button onClick={onClose}>Cancel</button>
          <button className="home-primary" disabled={busy} onClick={async () => { setBusy(true); await onPick(ref.current?.currentTime ?? 0); }}>{busy ? "Saving…" : "Use this frame"}</button>
        </footer>
      </div>
    </div>
  );
}

/* ---------- Right column: titles, posts, notes ---------- */

function Titles({ pack, edit }: { pack: Pack; edit: (ops: PackOp[]) => void }) {
  return (
    <section className="post-sec">
      <h3>Title</h3>
      {pack.titles.map((t, i) => (
        <div className="post-title" key={t.id}>
          <span className="post-letter">{LETTERS[i]}</span>
          <span className="post-title-field">
            <input className="post-field" value={t.text} maxLength={100} aria-label={`Title ${LETTERS[i]}`}
              onChange={(e) => edit([{ op: "title.set", id: t.id, text: e.target.value }])} />
            <button className="post-title-x" aria-label={`Remove title ${LETTERS[i]}`} onClick={() => edit([{ op: "title.remove", id: t.id }])}><Cross /></button>
          </span>
        </div>
      ))}
      {pack.titles.length < 3 && <button className="post-text-button post-add-title" onClick={() => edit([{ op: "title.set", text: "" }])}><Plus />Add title</button>}
    </section>
  );
}

function AppBody({ a, pack, edit }: { a: PackApp; pack: Pack; edit: (ops: PackOp[]) => void }) {
  const rules = APP_RULES[a.app];
  const set = (v: Partial<PackApp>) => edit([{ op: "app.set", app: a.app, ...v } as PackOp]);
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
        <Area className="post-field" value={a.text} maxLength={rules.text} minRows={3} aria-label={rules.field} onChange={(e) => set({ text: e.target.value })} />
        {near && <small className="post-count">{a.text.length} / {rules.text}</small>}
      </div>
      {a.app === "youtube" && (
        <>
          <span className="post-acc-label">Tags</span>
          <input className="post-field" value={a.extra?.tags ?? ""} maxLength={500} aria-label="Tags" onChange={(e) => set({ extra: { ...a.extra, tags: e.target.value } })} />
        </>
      )}
      {a.app === "pinterest" && (
        <>
          <span className="post-acc-label">Link</span>
          <input className="post-field" value={a.extra?.link ?? ""} maxLength={2000} aria-label="Link" onChange={(e) => set({ extra: { ...a.extra, link: e.target.value } })} />
        </>
      )}
      {COMMENT_MAX[a.app] && (
        <>
          <span className="post-acc-label">First comment</span>
          <input className="post-field" value={a.extra?.comment ?? ""} maxLength={COMMENT_MAX[a.app]} aria-label="First comment" onChange={(e) => set({ extra: { ...a.extra, comment: e.target.value } })} />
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
      <div><button className="post-text-button post-remove-app" onClick={() => edit([{ op: "app.remove", app: a.app }])}>Remove {rules.label}</button></div>
    </div>
  );
}

function Posts({ pack, channels, posts, edit }: { pack: Pack; channels: Channel[]; posts: Post[]; edit: (ops: PackOp[]) => void }) {
  const [open, setOpen] = useState<PageApp | null>(null);
  const add = useMenu();
  const rest = PAGE_APPS.filter((x) => !pack.apps.some((a) => a.app === x));
  return (
    <section className="post-sec">
      <h3>Posts</h3>
      {pack.apps.length > 0 && (
        <div className="post-acc">
          {pack.apps.map((a) => {
            const isOpen = open === a.app;
            const ch = senderFor(a.app, channels);
            const title = pack.titles.find((t) => t.id === a.titleId)?.text;
            const preview = a.text.split("\n").find((l) => l.trim()) || title || "";
            const toggle = () => setOpen(isOpen ? null : a.app);
            return (
              <div key={a.app} className={`post-acc-row ${a.on ? "" : "off"} ${isOpen ? "open" : ""}`}>
                <div className="post-acc-head" role="button" tabIndex={0} aria-expanded={isOpen} onClick={toggle}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), toggle())}>
                  <Switch on={a.on} label={`Post to ${APP_RULES[a.app].label}`} onChange={(on) => edit([{ op: "app.set", app: a.app, on }])} />
                  <AppIcon app={a.app} />
                  <span className="post-acc-name">{APP_RULES[a.app].label}{ch?.handle ? ` · ${ch.handle}` : ""}</span>
                  {!ch && <span className="post-tag">By hand</span>}
                  <span className="post-acc-preview">{preview}</span>
                  {sentBadge(posts, pack.videoExportId, a.app)}
                  <Chev className="post-acc-chev" />
                </div>
                {isOpen && <AppBody a={a} pack={pack} edit={edit} />}
              </div>
            );
          })}
        </div>
      )}
      {rest.length > 0 && (
        <div className="post-menu-wrap post-add-app" ref={add.ref}>
          <button className="post-button" aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Plus />Add app</button>
          {add.open && (
            <div className="post-menu" role="menu">
              {rest.map((x) => (
                <button key={x} role="menuitem" onClick={() => { edit([{ op: "app.set", app: x, on: true, text: "" }]); setOpen(x); add.close(); }}>
                  <AppIcon app={x} />{APP_RULES[x].label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Notes({ doc, pack }: { doc: PackDoc; pack: Pack }) {
  const blocksDoc = {
    page: { schemaVersion: 1 as const, version: 0, updatedAt: "", madeFor: [], blocks: pack.blocks },
    // Block edits work the same in the pack; a change worked out from the latest blocks reads them from the latest pack.
    edit: (ops: PageOp[] | ((p: Page) => PageOp[]), group?: string) =>
      doc.edit(typeof ops === "function" ? (p: Pack) => ops({ schemaVersion: 1, version: 0, updatedAt: "", madeFor: [], blocks: p.blocks }) as PackOp[] : (ops as PackOp[]), group),
    projectId: doc.projectId,
    setError: doc.setError,
  };
  const tagged = (b: Block) => pack.for[b.id] ?? [];
  const menu = (b: Block): MenuItem[] =>
    pack.apps.map((a) => ({
      group: "Goes with",
      label: APP_RULES[a.app].label,
      checked: tagged(b).includes(a.app),
      run: () => doc.edit([{ op: "for", id: b.id, apps: tagged(b).includes(a.app) ? tagged(b).filter((x) => x !== a.app) : [...tagged(b), a.app] }]),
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
      <div className="post-notes">
        <PageEditor doc={blocksDoc} starters={false} extraMenu={menu} badge={badge} />
      </div>
    </section>
  );
}

/* ---------- Send bar: the apps that go, when, and Post ---------- */

const pad = (n: number) => String(n).padStart(2, "0");
function SchedulePopover({ start, onSet, onClose }: { start: Date; onSet: (d: Date) => void; onClose: () => void }) {
  const [month, setMonth] = useState(new Date(start.getFullYear(), start.getMonth(), 1));
  const [day, setDay] = useState(new Date(start.getFullYear(), start.getMonth(), start.getDate()));
  const [time, setTime] = useState(`${pad(start.getHours())}:${pad(start.getMinutes())}`);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const lead = (month.getDay() + 6) % 7;
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const [h, m] = time.split(":").map(Number);
  const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h || 0, m || 0);
  const ok = Number.isFinite(at.getTime()) && at.getTime() > Date.now() + 60_000;
  return (
    <div className="post-pop" role="dialog" aria-label="Schedule">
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
        <input className="post-field post-time" type="time" value={time} aria-label="Time" onChange={(e) => setTime(e.target.value)} />
        <button className="post-button home-primary" disabled={!ok} onClick={() => { onSet(at); onClose(); }}>Set</button>
      </div>
    </div>
  );
}

function SendBar({ pack, project, posts, busy, waiting, onShow, onCopy, setError }: {
  pack: Pack; project: { id: string; name?: string }; posts: Post[]; busy: boolean; waiting: ReviewView | undefined;
  onShow: (id: string) => void; onCopy: (how: "copy" | "save") => void; setError: (s: string) => void;
}) {
  const [when, setWhen] = useState<Date | null>(null);
  const [sending, setSending] = useState(false);
  const whenMenu = useMenu();
  const [scheduling, setScheduling] = useState(false);
  const popRef = usePopup(scheduling, () => setScheduling(false));
  const copy = useMenu();
  const on = pack.apps.filter((a) => a.on);
  const sent = sentApps(posts, pack.videoExportId);
  const again = on.length > 0 && on.every((a) => sent.has(a.app));
  const late = !!when && when.getTime() < Date.now() + 60_000;
  const post = async () => {
    if (waiting?.requestedBy === "agent") return onShow(waiting.id);
    setSending(true);
    try {
      const out: ReviewView[] = await window.nami.call("postSend", { projectId: project.id, when: when?.toISOString() ?? null, again });
      const byHand = out.find((r) => r.senderKind === "manual");
      if (byHand) onShow(byHand.id);
      setWhen(null);
    } catch (e) {
      setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, ""));
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="post-sendbar">
      <span className="post-send-apps">{on.map((a) => <AppIcon key={a.app} app={a.app} title={APP_RULES[a.app].label} />)}</span>
      <div className="post-menu-wrap" ref={copy.ref}>
        <button className="post-icon-button" aria-label="Copy the text" aria-haspopup="menu" aria-expanded={copy.open} onClick={copy.toggle}><More /></button>
        {copy.open && (
          <div className="post-menu up right" role="menu">
            <button role="menuitem" onClick={() => { copy.close(); onCopy("copy"); }}>Copy all text</button>
            <button role="menuitem" onClick={() => { copy.close(); onCopy("save"); }}>Save text file…</button>
          </div>
        )}
      </div>
      <div className="post-menu-wrap" ref={(el) => { (whenMenu.ref as React.MutableRefObject<HTMLDivElement | null>).current = el; (popRef as React.MutableRefObject<HTMLDivElement | null>).current = el; }}>
        <button className={`post-select ${late ? "warn" : ""}`} aria-haspopup="menu" aria-expanded={whenMenu.open} onClick={() => { setScheduling(false); whenMenu.toggle(); }}>
          {when ? whenText(when.toISOString()) : "Now"}<Chev />
        </button>
        {whenMenu.open && (
          <div className="post-menu up right" role="menu">
            <button role="menuitemradio" aria-checked={!when} onClick={() => { setWhen(null); whenMenu.close(); }}><span className="post-check">{!when && "✓"}</span>Now</button>
            <button role="menuitemradio" aria-checked={!!when} onClick={() => { whenMenu.close(); setScheduling(true); }}><span className="post-check">{when && "✓"}</span>Schedule…</button>
          </div>
        )}
        {scheduling && <SchedulePopover start={when ?? defaultPostTime()} onSet={setWhen} onClose={() => setScheduling(false)} />}
      </div>
      <button className="post-button home-primary post-go" disabled={busy || sending || !pack.videoExportId || !on.length || late} onClick={() => void post()}>
        {sending ? "Posting…" : again ? "Post again" : "Post"}
      </button>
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
  const pack = doc.pack;
  const choices = exportChoices(delivery);
  const final = choices.find((c) => c.final && c.video) ?? choices.find((c) => c.video);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { doc.setError(String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "")); } };
  const empty = !pack || isEmptyPack(pack);
  // The video on the left: the pack's video, or (before the pack starts) the Final one.
  const [looking, setLooking] = useState<string | null>(null);
  useEffect(() => setLooking(null), [project.id]);
  const chosen = choices.find((c) => c.video && c.record.id === (empty ? looking : pack?.videoExportId)) ?? (empty ? final : undefined);
  const video = chosen?.record;
  const shape = video ? { width: video.width, height: video.height } : project.canvas;
  const channels = useChannels();
  // Sending: posts and reviews for this video. A review an agent asks for opens by itself.
  const publishing = usePublishing(project.id);
  const [showing, setShowing] = useState<string | null>(null);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const r of publishing.reviews)
      if (r.requestedBy === "agent" && r.status === "waiting" && !seen.current.has(r.id)) { seen.current.add(r.id); setShowing(r.id); }
  }, [publishing.reviews]);
  const shown = publishing.reviews.find((r) => r.id === showing);
  const waiting = publishing.reviews.find((r) => r.status === "waiting");
  const vertical = shape.height > shape.width;
  const again = (extra: { apps?: PageApp[]; again?: boolean }, r: ReviewView) => act(async () => {
    const next: ReviewView = await window.nami.call("reviewOpen", { projectId: project.id, sender: r.senderId ?? r.senderKind, when: r.when, ...extra });
    seen.current.add(next.id);
    setShowing(next.id);
  });
  const copyText = (how: "copy" | "save") => {
    if (!pack) return;
    const text = packText(pack, { vertical });
    void act(() => window.nami.call(how === "copy" ? "copyPublish" : "exportPublish", { text }));
  };
  return (
    <section className="post-tab">
      <PageNotices doc={doc} />
      <div className="post-grid">
        <div className="post-left">
          <Stage src={video ? previewURL(video) : null} width={shape.width} height={shape.height} />
          <ExportRow choices={choices} chosen={chosen} busy={busy} canExport={project.clips.length > 0}
            onPick={(id) => (empty ? setLooking(id) : doc.edit([{ op: "video", exportId: id }]))}
            onExport={onExport} onMarkFinal={onMarkFinal} act={act} />
          {pack && !empty && (
            <Covers pack={pack} projectId={project.id} tile={coverTile(shape.width, shape.height)} video={video} videoSrc={video ? previewURL(video) : null}
              edit={doc.edit} replace={doc.replace} setError={doc.setError} />
          )}
        </div>
        <div className="post-right">
          {!pack ? null : empty ? (
            <div className="post-start">
              <button className="post-button home-primary" disabled={busy} onClick={() => doc.replace(startPack(chosen?.record.id ?? null, madeFor))}>Start the pack</button>
              <button className="post-button" disabled={busy} onClick={() => void act(async () => {
                const last: Pack | null = await window.nami.call("lastPack");
                if (!last) throw new Error("No other video has a pack yet. Start this one instead.");
                doc.replace(shapeFrom(last, chosen?.record.id ?? null));
              })}>Copy from last video</button>
            </div>
          ) : (
            <>
              <Titles pack={pack} edit={doc.edit} />
              <Posts key={project.id} pack={pack} channels={channels} posts={publishing.posts} edit={doc.edit} />
              <Notes doc={doc} pack={pack} />
            </>
          )}
        </div>
        {pack && !empty && (
          <SendBar pack={pack} project={project} posts={publishing.posts} busy={busy} waiting={waiting}
            onShow={(id) => { seen.current.add(id); setShowing(id); }} onCopy={copyText} setError={doc.setError} />
        )}
      </div>
      {shown && pack && (
        <ReviewDialog review={shown} pack={pack} posts={publishing.posts} vertical={vertical} setError={doc.setError}
          onClose={() => setShowing(null)}
          onAgain={() => {
            const r = shown;
            const already = r.skipped.filter((x) => x.reason.startsWith("Already")).map((x) => x.app);
            void again(r.status === "stale" ? { again: r.again } : { apps: [...r.apps, ...already], again: true }, r);
          }} />
      )}
    </section>
  );
}
