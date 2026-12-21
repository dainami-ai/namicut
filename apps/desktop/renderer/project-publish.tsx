import React, { useEffect, useMemo, useRef, useState } from "react";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { PAGE_APPS, blockText, type Block, type Page, type PageApp, type PageOp } from "../../../packages/project-core/page";
import {
  APP_RULES, COMMENT_MAX, LETTERS, addCover, applyPackOps, isEmptyPack, mergePack, packText, shapeFrom, startPack,
  type Pack, type PackApp, type PackOp,
} from "../../../packages/project-core/publish-pack";
import { sentApps, type Post } from "../../../packages/project-core/posts";
import { pendingApps } from "../../../packages/project-core/post-queue";
import { coverTile, dayText, defaultPostTime, exportChoices, lengthText, senderFor, sizeText, stageBox, type Channel, type ExportChoice } from "../../../packages/project-core/posting";
import { PageEditor, PageNotices, useSaved, type DocKind, type MenuItem } from "./page-blocks";
import { Dialog, Pop, useMenu } from "./layer";
import { Player } from "./post-player";
import { usePublishing, PostResultDialog, sentBadge, whenText, type ReviewView } from "./publish-review";
import { AppIcon } from "./app-logos";
import { RescheduleDialog, UnscheduleDialog, takeScheduled, type AskedPost } from "./post-manage-ui";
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
          <p>{deleting.why ?? `${choiceText(deleting.c)} moves to the Trash.`}</p>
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

function Covers({ pack, projectId, tile, video, videoSrc, edit, replace, setError }: {
  pack: Pack; projectId: string; tile: { width: number; height: number }; video: ExportRecord | undefined; videoSrc: string | null;
  edit: Edit; replace: (p: Pack) => void; setError: (s: string) => void;
}) {
  const menu = useMenu();
  const [frame, setFrame] = useState(false);
  const add = (path: string) => { try { replace(addCover(pack, path)); } catch (e) { setError(clean(e)); } };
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

function AppBody({ a, pack, edit }: { a: PackApp; pack: Pack; edit: Edit }) {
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
      <div><button className="post-text-button post-remove-app" onClick={() => edit([{ op: "app.remove", app: a.app }])}>Remove {rules.label}</button></div>
    </div>
  );
}

function Posts({ pack, channels, posts, pending, edit, held, onHeldSwitch, menu }: {
  pack: Pack; channels: Channel[]; posts: Post[]; edit: Edit;
  /** The ⋯ menu at the right end of the heading. */
  menu: React.ReactNode;
  /** By-hand apps already scheduled for this video (no record yet), with their time. */
  pending: Map<PageApp, string>;
  /** A waiting or scheduled post this video's send bar shows: the switches show and change its apps. */
  held: Held | null; onHeldSwitch: (app: PageApp, on: boolean) => void;
}) {
  const [open, setOpen] = useState<PageApp | null>(null);
  const add = useMenu();
  const rest = PAGE_APPS.filter((x) => !pack.apps.some((a) => a.app === x));
  return (
    <section className="post-sec">
      <div className="post-sec-head"><h3>Posts</h3>{menu}</div>
      {pack.apps.length > 0 && (
        <div className="post-acc">
          {pack.apps.map((a) => {
            const isOpen = open === a.app;
            const ch = senderFor(a.app, channels);
            const title = pack.titles.find((t) => t.id === a.titleId)?.text;
            const preview = a.text.split("\n").find((l) => l.trim()) || title || "";
            const toggle = () => setOpen(isOpen ? null : a.app);
            const on = held ? held.apps.includes(a.app) : a.on;
            return (
              <div key={a.app} className={`post-acc-row ${on ? "" : "off"} ${isOpen ? "open" : ""}`}>
                <div className="post-acc-head" role="button" tabIndex={0} aria-expanded={isOpen} onClick={toggle}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), toggle())}>
                  <Switch on={on} label={`Post to ${APP_RULES[a.app].label}`} onChange={(v) => (held ? onHeldSwitch(a.app, v) : edit([{ op: "app.set", app: a.app, on: v }]))} />
                  <AppIcon app={a.app} />
                  <span className="post-acc-name">{APP_RULES[a.app].label}{ch?.handle ? ` · ${ch.handle}` : ""}</span>
                  {!ch && <span className="post-tag">By hand</span>}
                  <span className="post-acc-preview">{preview}</span>
                  {sentBadge(posts, pack.videoExportId, a.app) ?? (pending.has(a.app) && <span className="pack-badge warn">{whenText(pending.get(a.app)!)}</span>)}
                  <Chev className="post-acc-chev" />
                </div>
                {isOpen && <AppBody a={a} pack={pack} edit={edit} />}
              </div>
            );
          })}
        </div>
      )}
      {rest.length > 0 && (
        <div className="post-menu-wrap post-add-app" ref={add.anchor}>
          <button className="post-button" aria-haspopup="menu" aria-expanded={add.open} onClick={add.toggle}><Plus />Add app</button>
          <Pop m={add}>
            {rest.map((x) => (
              <button key={x} role="menuitem" onClick={() => { edit([{ op: "app.set", app: x, on: true, text: "" }]); setOpen(x); add.close(); }}>
                <AppIcon app={x} />{APP_RULES[x].label}
              </button>
            ))}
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
    pack.apps.map((a) => ({
      group: "Goes with",
      label: APP_RULES[a.app].label,
      checked: tagged(b).includes(a.app),
      run: () => edit([{ op: "for", id: b.id, apps: tagged(b).includes(a.app) ? tagged(b).filter((x) => x !== a.app) : [...tagged(b), a.app] }]),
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
function SchedulePopover({ start, onSet, onClose }: { start: Date; onSet: (d: Date) => void; onClose: () => void }) {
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
  const ok = h < 24 && m < 60 && at.getTime() > Date.now() + 60_000;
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
type Held = { kind: "waiting" | "scheduled"; id: string; apps: PageApp[]; when: string | null; status: string; service?: string };
const heldText = (h: Held) => `${h.apps.map((a) => APP_RULES[a].label).join(", ")} · ${h.when ? whenText(h.when) : "Now"}`;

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
function SendBar({ pack, project, posts, pending, busy, held, onUnschedule, onLeave, ensure, flush, onShow, setError }: {
  pack: Pack; project: { id: string; name?: string }; posts: Post[]; pending: Map<PageApp, string>; busy: boolean;
  held: Held | null;
  onUnschedule: () => void; onLeave: () => void;
  /** Saves the pack (creating it from the empty layout first) before anything is sent. */
  ensure: () => Promise<void>; flush: () => Promise<void>;
  onShow: (id: string) => void; setError: (s: string) => void;
}) {
  const [mine, setMine] = useState<Date | null>(null);
  // Scheduled mode: a new time waits for Save.
  const [moved, setMoved] = useState<Date | null>(null);
  useEffect(() => setMoved(null), [held?.id]);
  const [sending, setSending] = useState(false);
  const whenMenu = useMenu();
  // The schedule popover opens from the same button as the time menu.
  const sched = { ...useMenu(), anchor: whenMenu.anchor };
  const waiting = held?.kind === "waiting" ? held : null, scheduled = held?.kind === "scheduled" ? held : null;
  const when = held ? (moved ?? (held.when ? new Date(held.when) : null)) : mine;
  const on = pack.apps.filter((a) => a.on);
  const sent = sentApps(posts, pack.videoExportId);
  const again = !waiting && on.length > 0 && on.every((a) => sent.has(a.app) || pending.has(a.app));
  // What this press sends: the switched-on apps that haven't gone out yet (all of them for "again").
  const todo = again ? on : on.filter((a) => !sent.has(a.app) && !pending.has(a.app));
  const to = todo.length === 1 ? APP_RULES[todo[0].app].label : `${todo.length} apps`;
  const late = !!when && when.getTime() < Date.now() + 60_000;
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
    const out: ReviewView[] = await window.nami.call("postSend", { projectId: project.id, when: mine?.toISOString() ?? null, again });
    const byHand = out.find((r) => r.senderKind === "manual");
    if (byHand) onShow(byHand.id);
    setMine(null);
  });
  const approve = () => run(async () => {
    await flush();
    const out = await window.nami.call("reviewApprove", { reviewId: waiting!.id, follow: true, items: [{ reviewId: waiting!.id }] });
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
          <SchedulePopover start={when && !late ? when : defaultPostTime()} onSet={setWhen} onClose={sched.close} />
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
  const channelApps = [...new Set(channels.filter((c) => c.on).map((c) => c.app))];
  const blank = useMemo(() => startPack(chosen?.record.id ?? null, channelApps.length ? channelApps : madeFor),
    [project.id, chosen?.record.id, channelApps.join(), madeFor.join()]);
  const pack = !saved ? null : empty ? blank : saved;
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
    .map((r) => ({ kind: "waiting", id: r.id, apps: r.apps, when: r.when, status: r.status }));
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
    hand: publishing.reviews.filter((r) => sched.parts.includes(r.id) && r.senderKind === "manual" && r.status === "approved" && !!r.when && Date.parse(r.when) > Date.now() && !publishing.posts.some((p) => p.reviewId === r.id)),
  } : null;
  const schedApps = parts ? [...parts.records.map((p) => p.app), ...parts.hand.flatMap((r) => r.apps)] : [];
  const schedServices = [...new Set((parts?.records ?? []).flatMap((p) => (p.senderName ? [p.senderName] : [])))];
  const scheduled: Held | null = schedApps.length
    ? { kind: "scheduled", id: schedId!, apps: PAGE_APPS.filter((x) => schedApps.includes(x)), status: "scheduled",
      when: [...parts!.records.map((p) => p.scheduledAt), ...parts!.hand.map((r) => r.when)].flatMap((t) => (t ? [t] : [])).sort()[0] ?? null,
      ...(schedServices.length ? { service: schedServices.join(" and ") } : {}) }
    : null;
  const waiting = waitingList.find((h) => h.id === pickedWaiting) ?? waitingList[0] ?? null;
  const held = scheduled ?? waiting;
  const [redo, setRedo] = useState<{ apps: PageApp[]; video?: string; app?: { app: PageApp; on: boolean } } | null>(null);
  const [unscheduling, setUnscheduling] = useState(false);
  const heldSwitch = (app: PageApp, on: boolean) => {
    if (!held) return;
    const apps = on ? [...held.apps, app] : held.apps.filter((x) => x !== app);
    if (held.kind === "scheduled") return setRedo({ apps, app: { app, on } });
    if (!apps.length) return doc.setError("Keep at least one app, or Skip the post");
    // Waiting mode: the switch changes the waiting post and the pack.
    void act(async () => {
      if (pack?.apps.find((a) => a.app === app)?.on !== on) { edit([{ op: "app.set", app, on }]); await doc.flush(); }
      await window.nami.call("reviewEdit", { reviewId: held.id, apps });
    });
  };
  // Unschedule, then schedule again with the new apps or video, at the same time.
  const reschedule = async () => {
    if (!scheduled || !redo) return;
    await window.nami.call("postCancel", { projectId: project.id, reviewId: scheduled.id });
    if (redo.app) edit([{ op: "app.set", app: redo.app.app, on: redo.app.on }]);
    if (redo.video) edit([{ op: "video", exportId: redo.video }]);
    await ensure();
    await window.nami.call("postSend", { projectId: project.id, when: scheduled.when, apps: redo.apps, again: false });
    setRedo(null);
    setSchedId(null);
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
              <Posts key={project.id} pack={pack} channels={channels} posts={publishing.posts} pending={pending} edit={edit} held={held} onHeldSwitch={heldSwitch}
                menu={<PostsMenu empty={empty} waiting={held?.kind === "waiting" ? held : null} others={held?.kind === "waiting" ? waitingList.filter((h) => h.id !== held.id) : []}
                  onPick={setPickedWaiting} onCopy={copyText} onCopyLast={copyLast} />} />
              <Notes pack={pack} edit={edit} projectId={project.id} setError={doc.setError} />
            </>
          )}
        </div>
        {pack && (
          <SendBar pack={pack} project={project} posts={publishing.posts} pending={pending} busy={busy} held={held}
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
