import React, { useEffect, useRef, useState } from "react";
import type { PublishDraft } from "../../../packages/project-core/home-types";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { PAGE_APPS, blockText, type Block, type Page, type PageApp, type PageOp } from "../../../packages/project-core/page";
import {
  APP_RULES, COMMENT_MAX, LETTERS, addCover, appName, applyPackOps, isEmptyPack, mergePack, packText, shapeFrom, startPack,
  type Pack, type PackApp, type PackOp,
} from "../../../packages/project-core/publish-pack";
import { PageEditor, PageNotices, usePopup, useSaved, type DocKind, type MenuItem } from "./page-blocks";
import { usePublishing, SendCard, PostedCard, ReviewDialog, sentBadge, type ReviewView } from "./publish-review";
import type { Post } from "../../../packages/project-core/posts";
import "./publish-pack.css";
import { AppIcon } from "./app-logos";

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

/* ---------- Small pieces ---------- */

const time = (us: number) => `${Math.floor(us / 6e7)}:${String(Math.floor(us / 1e6) % 60).padStart(2, "0")}`;
const size = (n = 0) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.ceil(n / 1000)} KB`);
const fileName = (r: ExportRecord) => r.path.split("/").at(-1) || r.path;
const isVideo = (r: ExportRecord) => !r.kind || r.kind === "video";
const coverURL = (projectId: string, path: string) => `nami-media://publish/${projectId}/${encodeURIComponent(path.slice("publish-files/".length))}`;

function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`pack-switch ${on ? "on" : ""}`}
      onClick={(e) => { e.stopPropagation(); onChange(!on); }} />
  );
}

/** A textarea that grows with its text. */
function Area({ value, minRows = 1, ...rest }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = Math.max(el.scrollHeight + 2, minRows * 20 + 16) + "px";
  }, [value]);
  return <textarea ref={ref} rows={minRows} value={value} {...rest} />;
}

/** The app's main text, with a footer row: an action on the left, the character count on the right. */
function Text({ value, max, label, rows = 3, onChange, footer }: { value: string; max: number; label: string; rows?: number; onChange: (v: string) => void; footer?: React.ReactNode }) {
  return (
    <div className="pack-field">
      <label className="pack-field-label">
        <span>{label}</span>
        <Area value={value} maxLength={max} minRows={rows} onChange={(e) => onChange(e.target.value)} />
      </label>
      <div className="pack-field-foot">
        {footer}
        <small className={value.length > max * 0.95 ? "warn" : ""}>{value.length} / {max}</small>
      </div>
    </div>
  );
}

/* ---------- Sections ---------- */

function VideoPicker({ pack, delivery, edit, previewURL }: { pack: Pack; delivery: DeliveryManifest; edit: (ops: PackOp[]) => void; previewURL: (r: ExportRecord) => string }) {
  const [open, setOpen] = useState(false);
  const ref = usePopup(open, () => setOpen(false));
  const videos = delivery.exports.filter(isVideo);
  const sorted = [...videos].sort((a, b) => (a.id === delivery.finalExportId ? -1 : b.id === delivery.finalExportId ? 1 : b.createdAt.localeCompare(a.createdAt)));
  const chosen = videos.find((r) => r.id === pack.videoExportId);
  const row = (r: ExportRecord) => (
    <>
      <video className={`pack-thumb ${r.width >= r.height ? "wide" : ""}`} src={previewURL(r) + "#t=0.5"} preload="metadata" muted />
      <span className="pack-video-text">
        <b>{fileName(r)}</b>
        <small>{r.id === delivery.finalExportId ? "Final · " : ""}{r.width} × {r.height} · {time(r.duration)}{r.bytes ? ` · ${size(r.bytes)}` : ""}</small>
      </span>
    </>
  );
  return (
    <section className="pack-sec">
      <div className="pack-sec-h"><h3>Video</h3><small>from Exports</small></div>
      <div className="pack-menu-wrap" ref={ref}>
        <button className="pack-video" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!videos.length}>
          {chosen ? row(chosen) : <span className="pack-video-text"><b className="placeholder">{videos.length ? "Choose a video" : "No video exports yet"}</b><small>{videos.length ? `${videos.length} in Exports` : "Export the video first, then pick it here."}</small></span>}
          <span className="pack-caret" aria-hidden="true" />
        </button>
        {open && (
          <div className="page-popup pack-video-menu" role="listbox">
            {sorted.map((r) => (
              <button key={r.id} role="option" aria-selected={r.id === pack.videoExportId} className="pack-video-option" onClick={() => { edit([{ op: "video", exportId: r.id }]); setOpen(false); }}>
                {row(r)}{r.id === pack.videoExportId && <span className="page-menu-key">✓</span>}
              </button>
            ))}
            {pack.videoExportId && <><hr /><button onClick={() => { edit([{ op: "video", exportId: null }]); setOpen(false); }}><span>No video</span></button></>}
          </div>
        )}
      </div>
    </section>
  );
}

function Covers({ pack, projectId, video, vertical, edit, replace, setError, previewURL }: {
  pack: Pack; projectId: string; video: ExportRecord | undefined; vertical: boolean;
  edit: (ops: PackOp[]) => void; replace: (p: Pack) => void; setError: (s: string) => void; previewURL: (r: ExportRecord) => string;
}) {
  const [menu, setMenu] = useState(false);
  const [frame, setFrame] = useState(false);
  const ref = usePopup(menu, () => setMenu(false));
  const add = (path: string) => { try { replace(addCover(pack, path)); } catch (e) { setError(String(e).replace(/^Error: /, "")); } };
  return (
    <section className="pack-sec">
      <div className="pack-sec-h"><h3>Cover</h3><small>Pick one. YouTube can test all three.</small></div>
      <div className={`pack-covers ${vertical ? "tall" : "wide"}`}>
        {pack.covers.map((c, i) => (
          <div key={c.id} className={`pack-cover ${c.picked ? "on" : ""}`}>
            <button className="pack-cover-pick" aria-label={`Use cover ${LETTERS[i]}`} aria-pressed={c.picked} onClick={() => edit([{ op: "cover.pick", id: c.id }])}>
              <img src={coverURL(projectId, c.path)} alt={`Cover ${LETTERS[i]}`} />
              <span className="pack-cover-k">{LETTERS[i]}</span>
            </button>
            <button className="pack-x" aria-label={`Remove cover ${LETTERS[i]}`} title="Remove" onClick={() => edit([{ op: "cover.remove", id: c.id }])}>×</button>
          </div>
        ))}
        {pack.covers.length < 3 && (
          <div className="pack-menu-wrap" ref={ref}>
            <button className="pack-cover-add" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              <span aria-hidden="true">+</span>Add a cover
            </button>
            {menu && (
              <div className="page-popup pack-add-menu" role="menu">
                <button role="menuitem" disabled={!video} onClick={() => { setMenu(false); setFrame(true); }}><span>Frame from the video…</span></button>
                <button role="menuitem" onClick={async () => {
                  setMenu(false);
                  const f = await window.nami.call("packCoverFile", { projectId }).catch((e: unknown) => { setError(String(e)); return null; });
                  if (f) add(f.path);
                }}><span>Choose an image…</span></button>
                <button role="menuitem" onClick={() => {
                  setMenu(false);
                  void navigator.clipboard?.writeText("Make 3 cover options for this video and add them to the NamiCut Publishing pack.");
                }}><span className="pack-menu-two"><span>Ask your agent</span><small>Copies a prompt to paste in your chat</small></span></button>
              </div>
            )}
          </div>
        )}
      </div>
      {frame && video && (
        <FrameDialog video={video} src={previewURL(video)} onClose={() => setFrame(false)} onPick={async (t) => {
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
        <header><h2>Pick a frame</h2><small>{fileName(video)}</small></header>
        <video ref={ref} src={src} controls preload="auto" className={video.height > video.width ? "tall" : ""} />
        <footer>
          <span className="home-muted">Pause on the frame you want.</span>
          <button onClick={onClose}>Cancel</button>
          <button className="home-primary" disabled={busy} onClick={async () => { setBusy(true); await onPick(ref.current?.currentTime ?? 0); }}>{busy ? "Saving…" : "Use this frame"}</button>
        </footer>
      </div>
    </div>
  );
}

function Titles({ pack, edit }: { pack: Pack; edit: (ops: PackOp[]) => void }) {
  return (
    <section className="pack-sec">
      <div className="pack-sec-h"><h3>Titles</h3><small>Up to 3</small></div>
      {pack.titles.map((t, i) => (
        <div className="pack-title" key={t.id}>
          <b>{LETTERS[i]}</b>
          <input value={t.text} maxLength={100} placeholder={i ? "Another title to test" : "Title"} aria-label={`Title ${LETTERS[i]}`}
            onChange={(e) => edit([{ op: "title.set", id: t.id, text: e.target.value }])} />
          <small>{t.text.length} / 100</small>
          <button className="pack-x" aria-label={`Remove title ${LETTERS[i]}`} title="Remove" onClick={() => edit([{ op: "title.remove", id: t.id }])}>×</button>
        </div>
      ))}
      {pack.titles.length < 3 && <button className="pack-add-line" onClick={() => edit([{ op: "title.set", text: "" }])}>+ Add title</button>}
    </section>
  );
}

function AppBody({ a, pack, edit }: { a: PackApp; pack: Pack; edit: (ops: PackOp[]) => void }) {
  const rules = APP_RULES[a.app];
  const set = (v: Partial<PackApp>) => edit([{ op: "app.set", app: a.app, ...v } as PackOp]);
  const side = !!rules.privacy || a.app === "youtube" || a.app === "pinterest" || a.app === "tiktok";
  return (
    <div className={`pack-app-body ${side ? "" : "single"}`}>
      <div className="pack-app-main">
        {rules.title && (
          <label className="pack-field">
            <span>Title</span>
            <select value={a.titleId ?? ""} onChange={(e) => set({ titleId: e.target.value || (null as any) })}>
              <option value="">No title</option>
              {pack.titles.map((t, i) => <option key={t.id} value={t.id}>{LETTERS[i]} · {t.text || "(empty)"}</option>)}
            </select>
          </label>
        )}
        <Text label={rules.field} max={rules.text} rows={a.app === "youtube" ? 5 : 3} value={a.text} onChange={(text) => set({ text })}
          footer={<button className="pack-remove-app" onClick={() => edit([{ op: "app.remove", app: a.app }])}>Remove {rules.label}</button>} />
      </div>
      {side && (
        <div className="pack-app-side">
          {rules.privacy && (
            <label className="pack-field">
              <span>Privacy</span>
              <select value={a.privacy ?? rules.privacy[0]} onChange={(e) => set({ privacy: e.target.value })}>
                {rules.privacy.map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
          )}
          {a.app === "youtube" && (
            <label className="pack-field">
              <span>Tags</span>
              <Area value={a.extra?.tags ?? ""} maxLength={500} placeholder="claude, email marketing" onChange={(e) => set({ extra: { ...a.extra, tags: e.target.value.replace(/\n/g, " ") } })} />
            </label>
          )}
          {a.app === "pinterest" && (
            <label className="pack-field">
              <span>Link</span>
              <input value={a.extra?.link ?? ""} maxLength={2000} placeholder="https://…" onChange={(e) => set({ extra: { ...a.extra, link: e.target.value } })} />
            </label>
          )}
          {COMMENT_MAX[a.app] && (
            <label className="pack-field">
              <span>First comment</span>
              <Area value={a.extra?.comment ?? ""} maxLength={COMMENT_MAX[a.app]} placeholder={a.app === "youtube" ? "Comment LIST and I'll send you the guide" : "Posted under it once it's live"} onChange={(e) => set({ extra: { ...a.extra, comment: e.target.value } })} />
            </label>
          )}
          {(a.app === "youtube" || a.app === "tiktok") && (
            <label className="home-check pack-check">
              <input type="checkbox" checked={!!a.aiLabel} onChange={(e) => set({ aiLabel: e.target.checked })} /> Made with AI
            </label>
          )}
        </div>
      )}
    </div>
  );
}

function Apps({ pack, vertical, edit, posts }: { pack: Pack; vertical: boolean; edit: (ops: PackOp[]) => void; posts: Post[] }) {
  const [open, setOpen] = useState<PageApp | null>(pack.apps[0]?.app ?? null);
  const [adding, setAdding] = useState(false);
  const ref = usePopup(adding, () => setAdding(false));
  const rest = PAGE_APPS.filter((x) => !pack.apps.some((a) => a.app === x));
  return (
    <section className="pack-sec">
      <div className="pack-sec-h"><h3>Apps</h3><small>One caption each. Click a row to edit.</small></div>
      <div className="pack-apps">
        {pack.apps.map((a) => {
          const title = pack.titles.find((t) => t.id === a.titleId);
          const preview = [title && `Title ${LETTERS[pack.titles.indexOf(title)]}`, a.text.split("\n").find((l) => l.trim())].filter(Boolean).join(" · ");
          const isOpen = open === a.app;
          return (
            <div key={a.app} className={`pack-app ${a.on ? "" : "off"} ${isOpen ? "open" : ""}`}>
              <div className="pack-app-row" role="button" tabIndex={0} aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : a.app)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setOpen(isOpen ? null : a.app))}>
                <AppIcon app={a.app} />
                <span className="pack-app-name">{appName(a.app, vertical)}</span>
                <span className="pack-app-preview">{preview || <i>Nothing written yet</i>}</span>
                <span className="pack-app-count">{sentBadge(posts, pack.videoExportId, a.app) ?? (a.on ? `${a.text.length} / ${APP_RULES[a.app].text}` : "Off")}</span>
                <Switch on={a.on} label={`Post to ${appName(a.app, vertical)}`} onChange={(on) => edit([{ op: "app.set", app: a.app, on }])} />
              </div>
              {isOpen && <AppBody a={a} pack={pack} edit={edit} />}
            </div>
          );
        })}
        {rest.length > 0 && (
          <div className="pack-menu-wrap pack-add-app-wrap" ref={ref}>
            <button className="pack-add-app" aria-haspopup="menu" aria-expanded={adding} onClick={() => setAdding(!adding)}>
              <span className="pack-add-plus" aria-hidden="true">+</span>
              <span className="pack-app-name">Add app</span>
              <small>{rest.map((x) => APP_RULES[x].label).join(" · ")}</small>
            </button>
            {adding && (
              <div className="page-popup pack-add-menu up" role="menu">
                {rest.map((x) => (
                  <button key={x} role="menuitem" onClick={() => { edit([{ op: "app.set", app: x, on: true, text: "" }]); setOpen(x); setAdding(false); }}>
                    <span className="pack-menu-app"><AppIcon app={x} />{appName(x, vertical)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function More({ doc, pack }: { doc: PackDoc; pack: Pack }) {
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
    <section className="pack-sec">
      <div className="pack-sec-h"><h3>More</h3><small>Any blocks. Only sent with the apps you tag it to.</small></div>
      <div className="pack-more-box">
        <PageEditor doc={blocksDoc} starters={false} extraMenu={menu} badge={badge}
          emptyHint={<p className="home-muted page-agent-hint">A pinned comment, hashtags to reuse, notes for your agent…</p>} />
      </div>
    </section>
  );
}

/* ---------- The tab ---------- */

export function ProjectPublish({ doc, project, delivery, draft, madeFor, busy, onChecklist, previewURL }: {
  doc: PackDoc;
  project: { id: string; canvas: { width: number; height: number } };
  delivery: DeliveryManifest;
  draft: PublishDraft;
  madeFor: PageApp[];
  busy: boolean;
  onChecklist: (list: string[]) => void;
  previewURL: (r: ExportRecord) => string;
}) {
  const pack = doc.pack;
  const [copyMenu, setCopyMenu] = useState(false);
  const copyRef = usePopup(copyMenu, () => setCopyMenu(false));
  const video = delivery.exports.find((r) => r.id === pack?.videoExportId && isVideo(r));
  const vertical = video ? video.height > video.width : project.canvas.height > project.canvas.width;
  const final = delivery.finalExportId && delivery.exports.some((r) => r.id === delivery.finalExportId) ? delivery.finalExportId : delivery.exports.filter(isVideo).at(-1)?.id ?? null;
  const text = () => (pack ? packText(pack, { video: video && fileName(video), vertical }) : "");
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { doc.setError(String(e).replace(/^Error: /, "")); } };
  const empty = !pack || isEmptyPack(pack);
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
  const startReview = (sender: string, when: string | null, extra: { apps?: PageApp[]; again?: boolean } = {}) => act(async () => {
    const r: ReviewView = await window.nami.call("reviewOpen", { projectId: project.id, sender, when, ...extra });
    seen.current.add(r.id);
    setShowing(r.id);
  });
  return (
    <section className="project-publish">
      <div className="home-section-heading">
        <div>
          <h2>Publishing pack</h2>
          {!empty && <p className="home-muted">Your agent can fill this. Edit anything before it's sent.</p>}
        </div>
        {!empty && (
          <div className="pack-menu-wrap" ref={copyRef}>
            <button className="pack-copy-all" aria-haspopup="menu" aria-expanded={copyMenu} onClick={() => setCopyMenu(!copyMenu)}>Copy all <span className="pack-caret small" aria-hidden="true" /></button>
            {copyMenu && (
              <div className="page-popup pack-copy-menu" role="menu">
                <button role="menuitem" onClick={() => { setCopyMenu(false); void act(() => window.nami.call("copyPublish", { text: text() })); }}><span>Copy publishing text</span></button>
                <button role="menuitem" onClick={() => { setCopyMenu(false); void act(() => window.nami.call("exportPublish", { text: text() })); }}><span>Save text file…</span></button>
              </div>
            )}
          </div>
        )}
      </div>
      <PageNotices doc={doc} />
      {pack && pack.version === 0 && !empty && (
        <p className="pack-note">Your old title, description and caption are shown here as a pack. They're saved as a pack when you change something. The old text stays as it was.</p>
      )}
      <div className="publish-grid">
        <div className="pack-main">
          {!pack ? (
            <div className="page-loading">Loading the pack…</div>
          ) : empty ? (
            <div className="pack-empty">
              <span className="pack-empty-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M21 3 10 14M21 3l-7 18-4-7-7-4Z" /></svg>
              </span>
              <h2>Nothing to send yet</h2>
              <p className="home-muted">Pick a video, then add a cover, titles and a caption for each app. Or ask your agent: “pack it for Shorts, TikTok and Instagram”.</p>
              <div className="pack-empty-actions">
                <button className="home-primary" disabled={busy} onClick={() => doc.replace(startPack(final, madeFor))}>Start the pack</button>
                <button disabled={busy} onClick={() => void act(async () => {
                  const last: Pack | null = await window.nami.call("lastPack");
                  if (!last) throw new Error("No other video has a pack yet. Start this one instead.");
                  doc.replace(shapeFrom(last, final));
                })}>Copy from last video</button>
              </div>
            </div>
          ) : (
            <>
              <VideoPicker pack={pack} delivery={delivery} edit={doc.edit} previewURL={previewURL} />
              <Covers pack={pack} projectId={project.id} video={video} vertical={vertical} edit={doc.edit} replace={doc.replace} setError={doc.setError} previewURL={previewURL} />
              <Titles pack={pack} edit={doc.edit} />
              <Apps key={project.id} pack={pack} vertical={vertical} edit={doc.edit} posts={publishing.posts} />
              <More doc={doc} pack={pack} />
            </>
          )}
        </div>
        <div className="pack-side">
          {pack && !empty && (
            <>
              <PostedCard posts={publishing.posts.filter((x) => x.exportId === pack.videoExportId)} vertical={vertical}
                onRetry={(app) => {
                  const last = [...publishing.posts].reverse().find((x) => x.app === app);
                  void startReview(last?.senderId ?? (last?.senderKind === "manual" ? "manual" : "agent"), null, { apps: [app] });
                }} />
              <SendCard pack={pack} busy={busy} waiting={waiting} onReview={(sender, when) => (waiting && waiting.requestedBy === "agent" ? setShowing(waiting.id) : void startReview(sender, when))} />
            </>
          )}
          <aside className="project-summary">
            <h2>Delivery checklist</h2>
            {["Final video reviewed", "Subtitles checked", "Thumbnail ready", "Description ready"].map((t) => (
              <label className="home-check" key={t}>
                <input type="checkbox" disabled={busy} checked={draft.checklist.includes(t)}
                  onChange={(e) => onChecklist(e.target.checked ? [...draft.checklist, t] : draft.checklist.filter((s) => s !== t))} />
                {t}
              </label>
            ))}
          </aside>
        </div>
      </div>
      {shown && pack && (
        <ReviewDialog review={shown} pack={pack} posts={publishing.posts} vertical={vertical} setError={doc.setError}
          onClose={() => setShowing(null)}
          onAgain={() => {
            const r = shown;
            const already = r.skipped.filter((x) => x.reason.startsWith("Already")).map((x) => x.app);
            void startReview(r.senderId ?? r.senderKind, r.when, r.status === "stale" ? { again: r.again } : { apps: [...r.apps, ...already], again: true });
          }} />
      )}
    </section>
  );
}
