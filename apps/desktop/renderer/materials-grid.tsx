import { words } from "../../../packages/project-core/platform-words";
import { FileDrag } from "./file-drag";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MaterialsView, MaterialView, Copy } from "../materials-service";
import { MaterialPlayer } from "./material-player";
import "./materials.css";

/** Drag payload type for a Materials card (the timeline and the Page read it). */
export const MATERIAL_DRAG = "application/x-namicut-material";
export type MaterialDrag = { assetId: string; name: string; kind?: MaterialView["kind"]; duration?: number; with?: string[] };
/** What is being dragged right now (dragover can't read the payload, only its type). */
export let draggingMaterial: MaterialDrag | null = null;

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
type Kind = "all" | "video" | "image" | "audio";
const KINDS: [Kind, string][] = [["all", "All"], ["video", "Video"], ["image", "Image"], ["audio", "Audio"]];

export function length(us = 0) {
  const s = Math.floor(us / 1e6), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
export function size(b = 0) {
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${Math.round(b / 1e6)} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}
/** "user" → You; "recorded" → You · recorded in NamiCut; an agent's client id → its name. */
export function addedBy(by?: string) {
  if (!by) return "";
  if (by === "user") return "You";
  if (by === "recorded") return "You · recorded in NamiCut";
  const name = by.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return `${name} (agent)`;
}
function when(iso?: string) {
  if (!iso || Number.isNaN(Date.parse(iso))) return "";
  const d = new Date(iso), now = new Date(), t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);
  return diff === 0 ? `Today ${t}` : diff === 1 ? `Yesterday ${t}` : `${d.toLocaleDateString()} ${t}`;
}

/** A small menu drawn above everything, next to its button, hugging its content. */
export function Menu({ anchor, onClose, children }: { anchor: HTMLElement; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const a = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, a.right - w));
    const top = a.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 4) : a.bottom + 4;
    setPos({ left, top });
  }, [anchor, children]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); anchor.focus(); } };
    const away = () => onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", away);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); window.removeEventListener("resize", away); };
  }, [anchor]);
  return createPortal(
    <div ref={ref} className="page-popup mat-menu" role="menu" style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
      onClick={(e) => { if ((e.target as HTMLElement).closest("button")) onClose(); }}>
      {children}
    </div>,
    document.body,
  );
}

function Dialog({ title, onClose, children, actions }: { title: string; onClose: () => void; children: React.ReactNode; actions: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", key, true);
    ref.current?.querySelector<HTMLButtonElement>(".mat-dialog-actions button:last-child")?.focus();
    return () => document.removeEventListener("keydown", key, true);
  }, []);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={ref} className="modal mat-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        {children}
        <div className="mat-dialog-actions">{actions}</div>
      </section>
    </div>,
    document.body,
  );
}

function Details({ item, usedIn, onClose }: { item: MaterialView; usedIn: string[]; onClose: () => void }) {
  const type = item.kind === "video" ? (item.cameraId ? "Video · screen + camera" : item.role === "camera" ? "Video · camera" : item.role === "screen" ? "Video · screen" : "Video") : item.kind === "image" ? "Image" : item.kind === "audio" ? "Audio" : "";
  const rows: [string, string][] = [
    ["Type", type],
    ["Length", item.kind !== "image" && item.duration ? length(item.duration) : ""],
    ["Size", item.bytes ? size(item.bytes) : item.missing ? "File missing" : ""],
    ["Added by", addedBy(item.by)],
    ["Added", when(item.addedAt)],
    ["Used in", usedIn.join(", ") || "Not used yet"],
  ];
  return (
    <Dialog title={item.name} onClose={onClose} actions={<button className="primary" onClick={onClose}>Close</button>}>
      <dl className="mat-kv">
        {rows.filter(([, v]) => v).map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}
      </dl>
    </Dialog>
  );
}

type Plan = { replaced: { count: number; bytes: number }; renders: { count: number; bytes: number } };
function CleanUp({ run, onClose }: { run: (m: string, a?: any) => Promise<any>; onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null), [working, setWorking] = useState(false), [error, setError] = useState("");
  useEffect(() => { run("cleanupPlan").then((p) => setPlan(p ?? null), (e) => setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, ""))); }, []);
  const rows = plan ? ([["Replaced files nobody uses", plan.replaced], ["Unused graphic renders", plan.renders]] as const).filter(([, r]) => r.count > 0) : [];
  return (
    <Dialog title="Clean up" onClose={onClose} actions={<>
      <button onClick={onClose}>Cancel</button>
      {!!rows.length && <button className="primary" disabled={working} onClick={async () => {
        setWorking(true);
        try { await run("cleanup"); onClose(); } catch (e) { setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")); setWorking(false); }
      }}>{working ? "Moving…" : `Move to ${words.trash}`}</button>}
    </>}>
      <div className="mat-clean">
        {!plan && !error && <div className="mat-clean-row"><span>Looking…</span></div>}
        {plan && !rows.length && <div className="mat-clean-row"><span>Nothing to clean up</span></div>}
        {rows.map(([label, r]) => <div key={label} className="mat-clean-row"><span>{label}</span><small>{r.count} · {size(r.bytes)}</small></div>)}
        {error && <p className="mat-error" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}

function Card({ projectId, item, where, run, onAdd, onPreview, onDetails }: {
  projectId: string;
  item: MaterialView; where: "page" | "edit";
  run: (m: string, a?: any) => Promise<any>;
  onAdd?: (item: MaterialView, both?: boolean) => void; onPreview: (item: MaterialView) => void; onDetails: (item: MaterialView) => void;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null), [renaming, setRenaming] = useState(false), [dragging, setDragging] = useState(false);
  // Hover-skim: the picture follows the pointer across the card (no sound); null when the pointer is away.
  const [skim, setSkim] = useState<number | null>(null);
  const thumbVideo = useRef<HTMLVideoElement>(null);
  const indexing = !item.missing && item.index && item.index.state !== "ready" && item.index.state !== "failed";
  const camera = item.cameraId;
  const skimmable = item.kind === "video" && !item.missing && !!item.duration;
  const skimTo = (e: React.MouseEvent<HTMLElement>) => {
    if (!skimmable || dragging) return;
    const r = e.currentTarget.getBoundingClientRect(), f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    setSkim(f);
    const v = thumbVideo.current;
    if (v && Number.isFinite(v.duration)) { const t = f * v.duration; if (!v.seeking || Math.abs(v.currentTime - t) > 0.5) v.currentTime = t; }
  };
  const unskim = () => {
    setSkim(null);
    const v = thumbVideo.current;
    if (v && Number.isFinite(v.duration)) v.currentTime = Math.min(0.5, v.duration);
  };
  return (
    <div className={"mat-card" + (dragging ? " is-dragging" : "") + (menu ? " is-menu" : "")} data-asset={item.assetId}
      draggable={!item.missing && !renaming}
      onDragStart={(e) => {
        draggingMaterial = { assetId: item.assetId, name: item.name, kind: item.kind, duration: item.duration, ...(item.with?.length ? { with: item.with } : {}) };
        e.dataTransfer.setData(MATERIAL_DRAG, JSON.stringify(draggingMaterial));
        e.dataTransfer.setData("text/plain", item.name);
        e.dataTransfer.effectAllowed = "copy";
        setDragging(true);
      }}
      onDragEnd={() => { draggingMaterial = null; setDragging(false); }}
      onClick={(e) => {
        // Menu items render in a portal; React still bubbles their clicks here. Only clicks inside the card open the player.
        if (!e.currentTarget.contains(e.target as Node)) return;
        if (!item.missing && !renaming && !(e.target as HTMLElement).closest(".mat-name button, .mat-name input")) onPreview(item);
      }}>
      <div className={"mat-thumb" + (skim !== null ? " is-skim" : "")} onMouseEnter={skimTo} onMouseMove={skimTo} onMouseLeave={unskim}>
        {item.missing ? <span className="mat-thumb-status">File missing</span>
          : item.kind === "image" ? <img src={media(item.assetId)} alt="" draggable={false} />
          : item.kind === "audio" ? <span className="mat-thumb-audio" aria-hidden>♪</span>
          : <video ref={thumbVideo} src={media(item.assetId) + "#t=0.5"} muted preload="metadata" playsInline aria-hidden />}
        {skim !== null && <span className="mat-skim" style={{ left: `${skim * 100}%` }} aria-hidden />}
        {item.used && <span className="mat-dot" aria-label="On the timeline" />}
        {camera && <video className="mat-face" src={media(camera) + "#t=0.5"} muted preload="metadata" playsInline aria-hidden />}
        {item.kind !== "image" && !!item.duration && !item.missing && <span className="mat-len">{length(skim !== null ? skim * item.duration : item.duration)}</span>}
        {indexing && <span className="mat-bar" role="progressbar" aria-label={`Indexing ${item.index?.percent ?? 0} %`} aria-valuenow={item.index?.percent}><span style={{ width: `${Math.max(3, item.index?.percent ?? 3)}%` }} /></span>}
      </div>
      <div className="mat-name">
        {renaming ? (
          <input autoFocus defaultValue={item.name} aria-label="Name"
            onBlur={(e) => { setRenaming(false); if (e.currentTarget.value.trim() !== item.name) void run("materialsRename", { assetId: item.assetId, name: e.currentTarget.value }); }}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = item.name; e.currentTarget.blur(); } }} />
        ) : (() => {
          // A pair's cards keep their end ("· Screen" / "· Camera") visible; the shared name shortens first.
          const tail = item.pair ? / · (Screen|Camera)$/.exec(item.name) : null;
          return tail ? <span title={item.name} className="mat-name-split"><span>{item.name.slice(0, tail.index)}</span><span>{tail[0]}</span></span>
            : <span title={item.name}>{item.name}</span>;
        })()}
        {!item.missing && !renaming && <FileDrag className="mat-more" source={{ projectId, kind: "asset", id: item.assetId }} />}
        <button className="mat-more" aria-label={`More for ${item.name}`} aria-haspopup="menu" aria-expanded={!!menu}
          onClick={(e) => setMenu(menu ? null : e.currentTarget)}>⋯</button>
      </div>
      {menu && (
        <Menu anchor={menu} onClose={() => setMenu(null)}>
          {where === "edit" && onAdd && <button role="menuitem" disabled={item.missing} onClick={() => onAdd(item)}>Add to timeline</button>}
          {where === "edit" && onAdd && item.pair && <button role="menuitem" disabled={item.missing} onClick={() => onAdd(item, true)}>Add screen and camera</button>}
          <button role="menuitem" onClick={() => setRenaming(true)}>Rename</button>
          <hr />
          <button role="menuitem" disabled={item.missing} onClick={() => void run("fileAction", { assetId: item.assetId })}>Show in {words.files}</button>
          <button role="menuitem" onClick={() => onDetails(item)}>Details…</button>
          {item.index?.state === "failed" && <button role="menuitem" onClick={() => void run("materialsRetry", { assetId: item.assetId })}>Index again</button>}
          <hr />
          <button role="menuitem" className="mat-danger" onClick={() => void run("materialsRemove", { assetId: item.assetId })}>Remove from Materials</button>
        </Menu>
      )}
    </div>
  );
}
function CopyCard({ copy, run }: { copy: Copy; run: (m: string, a?: any) => Promise<any> }) {
  const pct = copy.total ? Math.round((copy.bytes / copy.total) * 100) : undefined;
  return (
    <div className="mat-card is-copy">
      <div className="mat-thumb">
        <span className="mat-thumb-status">{copy.error ? "Couldn't copy" : `Copying${pct !== undefined ? ` ${pct} %` : "…"}`}</span>
        {!copy.error && <span className="mat-bar"><span style={{ width: `${Math.max(3, pct ?? 3)}%` }} /></span>}
      </div>
      <div className="mat-name">
        <span title={copy.error || copy.name}>{copy.name}</span>
        {copy.error && <button className="mat-more" aria-label="Dismiss" title="Dismiss" onClick={() => void run("materialsDismiss", { copyId: copy.id })}>×</button>}
      </div>
    </div>
  );
}

/**
 * The one Materials list, in the Page's right column and in Edit → Media → Materials.
 * Search, type chips, cards you can drag, a ⋯ menu per card, Details and Clean up.
 */
export function MaterialsGrid({ projectId, where, view, run, setError, usedIn, onAdd, onCapture, query, setQuery, notUsedChip }: {
  projectId: string;
  where: "page" | "edit";
  view: MaterialsView | null;
  /** Calls an app method for this project (projectId is added by the caller). */
  run: (method: string, args?: any) => Promise<any>;
  setError: (s: string) => void;
  /** Where the Page uses a file ("Page", "Scene board · row 3"); the timeline is added from the item. */
  usedIn?: (assetId: string) => string[];
  /** Edit: adds a card at the playhead; `both` adds it with its pair (screen + camera in sync). */
  onAdd?: (item: MaterialView, both?: boolean) => void;
  /** ◉ Record material into Materials (shown only when given). */
  onCapture?: () => void;
  query: string;
  setQuery: (q: string) => void;
  notUsedChip?: boolean;
}) {
  const [kind, setKind] = useState<Kind>("all"), [notUsed, setNotUsed] = useState(false);
  const [more, setMore] = useState<HTMLElement | null>(null), [cleaning, setCleaning] = useState(false), [details, setDetails] = useState<MaterialView | null>(null);
  const [over, setOver] = useState(false), [preview, setPreview] = useState<string | null>(null);
  const items = view?.items ?? [], copies = view?.copying.filter((c) => c.kind === "material") ?? [];
  const q = query.trim().toLowerCase();
  const shown = items.filter((i) => (kind === "all" || i.kind === kind) && (!notUsed || !i.used) && (!q || i.name.toLowerCase().includes(q)));
  const files = (e: React.DragEvent) => [...e.dataTransfer.types].includes("Files");
  const used = (item: MaterialView) => [...(usedIn?.(item.assetId) ?? []), ...(item.used ? ["Timeline"] : [])];
  // A screen + camera recording shows as one row of two cards (screen first) when both are shown.
  const byId = new Map(shown.map((i) => [i.assetId, i]));
  const units: (MaterialView | [MaterialView, MaterialView])[] = [];
  const placed = new Set<string>();
  for (const item of shown) {
    if (placed.has(item.assetId)) continue;
    const other = item.pair ? byId.get(item.pair) : undefined;
    placed.add(item.assetId);
    if (other && !placed.has(other.assetId)) { placed.add(other.assetId); units.push(item.role === "camera" ? [other, item] : [item, other]); }
    else units.push(item);
  }
  // The player steps through the cards in the order they are shown.
  const playable = units.flat().filter((i) => !i.missing);
  const previewIndex = preview ? playable.findIndex((i) => i.assetId === preview) : -1;
  const card = (item: MaterialView) => <Card projectId={projectId} key={item.assetId} item={item} where={where} run={run} onAdd={onAdd} onPreview={(i) => setPreview(i.assetId)} onDetails={setDetails} />;
  return (
    <div className={"mat-panel" + (over ? " is-over" : "")}
      onDragOver={(e) => { if (!files(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const paths = [...e.dataTransfer.files].map((f) => window.nami.pathFor?.(f) || "").filter(Boolean);
        if (paths.length) void run("materialsAdd", { files: paths });
      }}>
      <div className="mat-tools">
        <input aria-label="Search materials" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        {onCapture && <button className="mat-tool mat-rec" aria-label="Record" title="Record" disabled={!view} onClick={onCapture}><span aria-hidden /></button>}
        <button className="mat-tool" aria-label="Add files" title="Add files" disabled={!view} onClick={() => void run("materialsAdd")}>＋</button>
        <button className="mat-tool" aria-label="More" title="More" aria-haspopup="menu" aria-expanded={!!more} onClick={(e) => setMore(more ? null : e.currentTarget)}>⋯</button>
        {more && (
          <Menu anchor={more} onClose={() => setMore(null)}>
            <button role="menuitem" onClick={() => setCleaning(true)}>Clean up…</button>
            <button role="menuitem" onClick={() => void run("fileAction", { target: "project" })}>Show folder</button>
          </Menu>
        )}
      </div>
      <div className="mat-chips" role="group" aria-label="Type">
        {KINDS.map(([k, label]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
        {notUsedChip && <button className="mat-chip-end" aria-pressed={notUsed} onClick={() => setNotUsed(!notUsed)}>Not used</button>}
      </div>
      <div className="mat-grid">
        {units.map((u) => Array.isArray(u)
          ? <div key={u[0].assetId} className="mat-pair" role="group" aria-label={`${u[0].name} and ${u[1].name}`}>{card(u[0])}{card(u[1])}</div>
          : card(u))}
        {copies.map((c) => <CopyCard key={c.id} copy={c} run={run} />)}
        {!shown.length && !copies.length && !!items.length && <p className="mat-empty">No matches.</p>}
      </div>
      {details && <Details item={details} usedIn={used(details)} onClose={() => setDetails(null)} />}
      {previewIndex >= 0 && <MaterialPlayer items={playable} index={previewIndex} setIndex={(i) => setPreview(playable[i].assetId)}
        onClose={() => setPreview(null)} onAdd={where === "edit" && onAdd ? (i) => onAdd(i, true) : undefined} />}
      {cleaning && <CleanUp run={run} onClose={() => { setCleaning(false); setError(""); }} />}
    </div>
  );
}
