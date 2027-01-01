import { shortcuts } from "./shortcuts";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  applyPageOps, mergePage, blockText, starter, LIMITS, fitWidths, selectionArea, cellAt,
  insertRow, removeRow, insertCol, removeCol, mergeCells, unmergeCells, attachToCell, detachFromCell,
  type Block, type BlockType, type Page, type PageOp, type Merge, type TablePatch,
} from "../../../packages/project-core/page";
import { tableRowIds } from "../../../packages/project-core/scenes";
import type { DiffOp } from "../../../packages/project-core/parts";
import type { PartsView, PartWithTimeline } from "../parts-service";
import "./page.css";
import { Panel } from "./panel-controls";
import type { Project } from "../../../packages/project-core/index";
import type { PartsFile } from "../../../packages/project-core/parts";
import { PagePartsView } from "./parts-panel";
import { placeMaterialOps, materialBlock as materialBlockOf, type MaterialTarget, type PlacedMaterial } from "../../../packages/project-core/material-place";
import { PageMaterialsContext, MaterialPicker, MaterialThumb, MaterialPreview, pageItem, placed } from "./material-picker";
import { MATERIAL_DRAG, type MaterialDrag } from "./materials-grid";
import { onApp } from "./app-events";

/** Media files dropped from Finder on the full Page become Materials (pictures, video, sound). */
const MEDIA_FILE = /\.(mov|mp4|m4v|webm|mkv|png|jpe?g|webp|gif|mp3|wav|m4a|aac)$/i;
const materialDrop = (e: React.DragEvent) => e.dataTransfer.types.includes(MATERIAL_DRAG);
function readDrop(e: React.DragEvent): PlacedMaterial | null {
  try {
    const d = JSON.parse(e.dataTransfer.getData(MATERIAL_DRAG)) as MaterialDrag;
    return typeof d?.assetId === "string" ? placed({ assetId: d.assetId, name: String(d.name || ""), kind: d.kind }) : null;
  } catch {
    return null;
  }
}
/** Adds Finder media files to Materials and returns them (null when the file has no path or isn't media). */
async function asMaterials(projectId: string, files: File[]): Promise<(PlacedMaterial | null)[]> {
  const out: (PlacedMaterial | null)[] = [];
  for (const f of files) {
    const path = MEDIA_FILE.test(f.name) ? window.nami.pathFor?.(f) || "" : "";
    if (!path) { out.push(null); continue; }
    const [m] = await window.nami.call("materialsAddNow", { projectId, files: [path] });
    out.push(m ? placed(m) : null);
  }
  return out;
}
/** Opens the Add material picker aimed at a line or a cell (given by the full Page editor). */
const PickContext = React.createContext<((t: MaterialTarget) => void) | null>(null);

/* ---------- Saved documents (the Page, the Publishing pack): load, autosave, merge ---------- */

/** How one kind of project document is read, saved, edited and merged. Keep these at module level. */
export type DocKind<T extends { version: number }, Op> = {
  event: string;
  read: (projectId: string) => Promise<T>;
  save: (projectId: string, version: number, doc: T) => Promise<T>;
  apply: (doc: T, ops: Op[]) => T;
  merge: (base: T, mine: T, theirs: T) => T | null;
  /** The parts that matter for "is there anything unsaved?" (not version or time). */
  key: (doc: T) => string;
  /** Your words, copied to the clipboard before "Use theirs" replaces them. */
  text: (doc: T) => string;
};

// Save pending Page and Post edits before removing a project or changing workspace.
const pendingDocuments = new Set<() => Promise<void>>();
declare global { interface Window { namiFlushDocuments?: () => Promise<boolean> } }
if (typeof window !== "undefined") window.namiFlushDocuments = async () => {
  for (const flush of pendingDocuments) await flush();
  return true;
};

/** One project's document, saved about half a second after the last change. */
export function useSaved<T extends { version: number }, Op>(projectId: string, kind: DocKind<T, Op>) {
  const [doc, setDoc] = useState<T | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "unsaved">("saved");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<T | null>(null);
  const local = useRef<T | null>(null), base = useRef<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), busy = useRef(false), seen = useRef(0);
  const project = useRef(projectId);
  // Your own edits, newest last, so ⌘Z/⇧⌘Z can take them back out (or put them back) even after others saved.
  const past = useRef<{ before: T; after: T; group?: string; at: number }[]>([]), future = useRef<typeof past.current>([]);
  const put = (p: T | null) => { local.current = p; setDoc(p); };
  const dirty = () => !!local.current && !!base.current && kind.key(local.current) !== kind.key(base.current);

  const sync = useCallback(async () => {
    if (busy.current) return;
    const id = project.current;
    const remote = await kind.read(id);
    if (project.current !== id || !local.current || !base.current) return;
    seen.current = Math.max(seen.current, remote.version);
    if (remote.version === base.current.version) return;
    if (!dirty()) { base.current = remote; put(remote); setStatus("saved"); return; }
    const merged = kind.merge(base.current, local.current, remote);
    if (!merged) { setConflict(remote); return; }
    base.current = remote;
    put({ ...merged, version: remote.version });
    schedule(0);
  }, []);

  const save = useCallback(async () => {
    if (busy.current || !local.current || !base.current || !dirty()) return;
    const id = project.current, sent = local.current;
    busy.current = true;
    setStatus("saving");
    try {
      const saved = await kind.save(id, base.current.version, sent);
      if (project.current !== id) return;
      base.current = saved;
      seen.current = Math.max(seen.current, saved.version);
      if (local.current === sent) put(saved);
      else put({ ...local.current!, version: saved.version });
      setStatus(dirty() ? "unsaved" : "saved");
      setError("");
    } catch (e) {
      if (/changed/i.test(String(e))) { busy.current = false; await sync().catch((x) => setError(String(x))); return; }
      setError(String(e).replace(/^Error: /, ""));
      setStatus("unsaved");
    } finally {
      busy.current = false;
    }
    if (dirty()) schedule(300);
    else if (seen.current > (base.current?.version ?? 0)) void sync();
  }, [sync]);

  useEffect(() => {
    const flush = async () => {
      if (busy.current || conflict) throw Error("Finish saving the draft first.");
      await save();
      if (busy.current || dirty()) throw Error("Could not save the draft. Resolve changes before continuing.");
    };
    pendingDocuments.add(flush);
    return () => { pendingDocuments.delete(flush); };
  }, [save, conflict]);

  function schedule(ms = 500) {
    clearTimeout(timer.current);
    setStatus("unsaved");
    timer.current = setTimeout(() => void save(), ms);
  }

  useEffect(() => {
    project.current = projectId;
    put(null); base.current = null; setConflict(null); setError(""); setStatus("saved"); seen.current = 0;
    past.current = []; future.current = [];
    let live = true;
    kind.read(projectId).then((p) => {
      if (!live) return;
      base.current = p; seen.current = p.version; put(p);
    }).catch((e) => live && setError(String(e)));
    const off = onApp((e: any) => {
      if (e.type !== kind.event || e.projectId !== project.current) return;
      seen.current = Math.max(seen.current, e.version);
      if (base.current && e.version > base.current.version) void sync().catch((x) => setError(String(x)));
    });
    return () => {
      live = false;
      off();
      // Leaving: save what's left right away.
      clearTimeout(timer.current);
      if (dirty() && base.current && local.current) void kind.save(projectId, base.current.version, local.current).catch(() => {});
    };
  }, [projectId]);

  /**
   * Applies the user's edits locally and schedules a save. Returns false if an edit was refused.
   * `ops` may be a function of the latest document. Edits with the same `group` within 1.5 s undo as one step (typing).
   */
  function edit(ops: Op[] | ((doc: T) => Op[]), group?: string) {
    return transform(before => kind.apply(before, typeof ops === "function" ? ops(before) : ops), group);
  }
  /** File pickers can finish after another edit. Apply to the latest document with the same undo and save rules. */
  function transform(change: (current: T) => T, group?: string) {
    if (!local.current || project.current !== projectId) return false;
    try {
      const before = local.current;
      const after = change(before);
      const last = past.current.at(-1), now = Date.now();
      if (group && last?.group === group && now - last.at < 1500) { last.after = after; last.at = now; }
      else past.current = [...past.current.slice(-99), { before, after, group, at: now }];
      future.current = [];
      put(after);
      setError("");
      schedule();
      return true;
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      return false;
    }
  }
  /** Takes your last edit back out (redo puts it back), keeping changes others made to other blocks since. */
  function history(dir: "undo" | "redo") {
    const from = dir === "undo" ? past : future, to = dir === "undo" ? future : past;
    const step = from.current.at(-1);
    if (!step || !local.current) return false;
    const [was, want] = dir === "undo" ? [step.after, step.before] : [step.before, step.after];
    const next = kind.merge(was, want, local.current);
    if (!next) { setError(`Can't ${dir} that: someone changed the same block since.`); return false; }
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, { ...step, group: undefined }];
    put({ ...next, version: local.current.version });
    setError("");
    schedule();
    return true;
  }
  /** Replaces the whole document (e.g. "Start the pack"). */
  function replace(next: T) {
    if (!local.current) return;
    put({ ...next, version: local.current.version });
    schedule(0);
  }
  function resolve(keep: "mine" | "theirs") {
    if (!conflict || !local.current) return;
    if (keep === "theirs") {
      void navigator.clipboard?.writeText(kind.text(local.current)).catch(() => {});
      base.current = conflict; put(conflict);
    } else {
      base.current = conflict;
      put({ ...local.current, version: conflict.version });
      schedule(0);
    }
    setConflict(null);
  }
  return { doc, status, error, setError, conflict, resolve, edit, transform, replace, projectId, undo: () => history("undo"), redo: () => history("redo"), flush: save };
}

const PAGE_KIND: DocKind<Page, PageOp> = {
  event: "page",
  read: (projectId) => window.nami.call("page", { projectId }),
  save: (projectId, version, p) => window.nami.call("pageSave", { projectId, version, madeFor: p.madeFor, blocks: p.blocks }),
  apply: (p, ops) => applyPageOps(p, ops, { by: "user" }),
  merge: mergePage,
  key: (p) => JSON.stringify([p.madeFor, p.blocks]),
  text: (p) => p.blocks.map(blockText).join("\n\n"),
};
export type PageDoc = ReturnType<typeof usePage>;
/** One project's page. */
export function usePage(projectId: string) {
  const d = useSaved(projectId, PAGE_KIND);
  return { ...d, page: d.doc };
}
/** What the block editor needs: the blocks, a way to edit them, and where errors go. */
export type BlocksDoc = {
  page: Page | null; edit: (ops: PageOp[] | ((p: Page) => PageOp[]), group?: string) => boolean; projectId: string; setError: (s: string) => void;
  undo?: () => boolean; redo?: () => boolean;
};

/* ---------- Small pieces ---------- */

/** "material" (pick from Materials) and "record" (Record material) are actions, only on the full Page. */
type MenuType = BlockType | "material" | "record";
const MENU: { group: string; type: MenuType; label: string; icon: string }[] = [
  { group: "Basic", type: "text", label: "Text", icon: "T" },
  { group: "Basic", type: "heading", label: "Heading", icon: "H" },
  { group: "Basic", type: "list", label: "List", icon: "≡" },
  { group: "Basic", type: "checklist", label: "Checklist", icon: "☑" },
  { group: "Basic", type: "toggle", label: "Toggle", icon: "›" },
  { group: "Basic", type: "callout", label: "Callout", icon: "!" },
  { group: "Structure", type: "table", label: "Table", icon: "▦" },
  { group: "Structure", type: "divider", label: "Divider", icon: "—" },
  { group: "Media", type: "material", label: "Material", icon: "◫" },
  { group: "Media", type: "record", label: "Record", icon: "◉" },
  { group: "Media", type: "image", label: "Image", icon: "▣" },
  { group: "Media", type: "video", label: "Video or clip", icon: "▶" },
  { group: "Media", type: "file", label: "File", icon: "⎙" },
  { group: "Media", type: "link", label: "Link", icon: "↗" },
];
const TURN_INTO: BlockType[] = ["text", "heading", "list", "checklist", "toggle", "callout"];
const label = (t: BlockType) => MENU.find((m) => m.type === t)!.label;

function mediaURL(projectId: string, path: string) {
  if (path.startsWith("asset:")) return `nami-media://asset/${encodeURIComponent(path.slice(6))}`;
  if (path.startsWith("export:")) return `nami-media://export/${encodeURIComponent(path.slice(7))}`;
  return `nami-media://page/${projectId}/${encodeURIComponent(path.slice("page-files/".length))}`;
}
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});

/** Light markdown: **bold**, *italic*, [▶ m:ss](time:<us>), [text](https://…) and bare links. */
function Inline({ text, onSeek }: { text: string; onSeek?: (timeUs: number) => void }) {
  const out: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((time:\d+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s]+)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = out.length;
    if (m[1]) out.push(<strong key={k}>{m[1]}</strong>);
    else if (m[2]) out.push(<em key={k}>{m[2]}</em>);
    else if (m[4]) {
      const us = Number(m[4].slice(5));
      out.push(
        <button
          key={k}
          type="button"
          className="page-time-link"
          title="Jump to this time in the editor"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (Number.isFinite(us)) onSeek?.(us); }}
        >
          {m[3]}
        </button>,
      );
    } else {
      const url = m[6] || m[7];
      out.push(<a key={k} href={url} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openLink(url); }}>{m[5] || url}</a>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}

/** A textarea that grows with its text. */
function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { focusKey?: number; inputRef?: (el: HTMLTextAreaElement | null) => void }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const { focusKey, inputRef, ...rest } = props;
  const fit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = el.scrollHeight + "px";
  };
  useLayoutEffect(fit, [props.value]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (focusKey && ref.current) {
      ref.current.focus();
      const n = ref.current.value.length;
      ref.current.setSelectionRange(n, n);
    }
  }, [focusKey]);
  return <textarea rows={1} ref={(el) => { ref.current = el; inputRef?.(el); }} spellCheck {...rest} />;
}

/** Closes a popup on outside click or Escape. */
export function usePopup(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key, true); };
  }, [open]);
  return ref;
}

/* ---------- The / menu ---------- */

function SlashMenu({ query, onPick, onClose, materials }: { query: string; onPick: (t: MenuType) => void; onClose: () => void; materials: boolean }) {
  const items = MENU.filter((m) => (materials || (m.type !== "material" && m.type !== "record")) &&
    (!query || m.label.toLowerCase().includes(query.toLowerCase()) || m.type.startsWith(query.toLowerCase())));
  const [i, setI] = useState(0);
  const [place, setPlace] = useState<{ up: boolean; max?: number }>({ up: false });
  const ref = usePopup(true, onClose);
  useEffect(() => setI(0), [query]);
  useLayoutEffect(() => {
    // Open on the side with more room inside the scrolling area, and never past its edge.
    const el = ref.current, anchor = el?.parentElement;
    if (!el || !anchor) return;
    let box = anchor.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const b = box?.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const below = Math.min(window.innerHeight, b?.bottom ?? Infinity) - a.bottom - 8;
    const above = a.top - Math.max(0, b?.top ?? 0) - 8;
    const need = el.scrollHeight;
    if (need <= below) setPlace({ up: false });
    else if (above > below) setPlace({ up: true, max: Math.max(120, Math.min(340, above)) });
    else setPlace({ up: false, max: Math.max(120, Math.min(340, below)) });
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") { e.preventDefault(); setI((v) => Math.min(items.length - 1, v + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setI((v) => Math.max(0, v - 1)); }
      else if (e.key === "Enter" && items[i]) { e.preventDefault(); e.stopPropagation(); onPick(items[i].type); }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [items, i]);
  useEffect(() => { ref.current?.querySelector(".active")?.scrollIntoView({ block: "nearest" }); }, [i]);
  if (!items.length) return <div className={`page-popup page-slash ${place.up ? "up" : ""}`} style={{ maxHeight: place.max }} ref={ref}><p className="page-popup-empty">No block called “{query}”</p></div>;
  return (
    <div className={`page-popup page-slash ${place.up ? "up" : ""}`} style={{ maxHeight: place.max }} ref={ref} role="listbox" aria-label="Blocks">
      {items.map((m, n) => (
        <React.Fragment key={m.type}>
          {(n === 0 || items[n - 1].group !== m.group) && <span className="page-popup-group">{m.group.toUpperCase()}</span>}
          <button role="option" aria-selected={n === i} className={n === i ? "active" : ""} onMouseEnter={() => setI(n)}
            onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(m.type)}>
            <span className="page-popup-icon">{m.icon}</span>
            <span><strong>{m.label}</strong></span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

/* ---------- The ⋮⋮ block menu ---------- */

type Action =
  | "dup" | "up" | "down" | "delete" | "link"
  | "numbers" | "header" | "wide" | "row" | "col" | "-row" | "-col"
  | BlockType;

export type MenuItem = { label: string; checked?: boolean; run: () => void; group?: string };

function BlockMenu({ block, first, last, who, onClose, run, extra = [] }: {
  block: Block; first: boolean; last: boolean; who: string; onClose: () => void; run: (a: Action) => void; extra?: MenuItem[];
}) {
  const [sub, setSub] = useState(false);
  const ref = usePopup(true, onClose);
  const text = TURN_INTO.includes(block.type);
  const rows = block.rows?.length ?? 0, cols = block.rows?.[0]?.length ?? 0;
  const item = (a: Action, label: React.ReactNode, key?: string, on = true) =>
    on && (
      <button role="menuitem" onClick={() => run(a)}>
        <span>{label}</span>
        {key && <span className="page-menu-key">{key}</span>}
      </button>
    );
  return (
    <div className="page-popup page-block-menu" ref={ref} role="menu">
      <p className="page-menu-who">{who}</p>
      {text && (
        <div className="page-menu-sub" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
          <button role="menuitem" aria-haspopup="menu" aria-expanded={sub} onClick={() => setSub((v) => !v)}>
            <span>Turn into</span><span className="page-menu-key">›</span>
          </button>
          {sub && (
            <div className="page-popup page-turn-into" role="menu">
              {TURN_INTO.map((t) => (
                <button role="menuitemradio" aria-checked={t === block.type} key={t} onClick={() => run(t)}>
                  <span>{label(t)}</span>{t === block.type && <span className="page-menu-key">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {block.type === "list" && item("numbers", "Numbered", block.ordered ? "✓" : "")}
      {block.type === "table" && (
        <>
          {item("header", "Header row", block.header ? "✓" : "")}
          {item("wide", "Wide table", block.width === "wide" ? "✓" : "")}
          {item("row", "Add row", "", rows < LIMITS.rows)}
          {item("col", "Add column", "", cols < 10)}
          {item("-row", "Remove last row", "", rows > 1)}
          {item("-col", "Remove last column", "", cols > 1)}
          <hr />
        </>
      )}
      {(text || block.type === "list") && block.type !== "table" && <hr />}
      {extra.map((m, i) => (
        <React.Fragment key={m.label}>
          {m.group && (i === 0 || extra[i - 1].group !== m.group) && <span className="page-popup-group">{m.group.toUpperCase()}</span>}
          <button role={m.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={m.checked} onClick={() => { m.run(); onClose(); }}>
            <span>{m.label}</span>{m.checked && <span className="page-menu-key">✓</span>}
          </button>
        </React.Fragment>
      ))}
      {extra.length > 0 && <hr />}
      {item("dup", "Duplicate", shortcuts.label("D"))}
      {item("up", "Move up", "", !first)}
      {item("down", "Move down", "", !last)}
      {item("link", "Copy link to block")}
      <hr />
      <button role="menuitem" className="danger" onClick={() => run("delete")}>
        <span>Delete</span><span className="page-menu-key">⌫</span>
      </button>
    </div>
  );
}

/* ---------- One block ---------- */

export type PageMatchView = {
  view: PartsView;
  mode: "draft" | "filmed";
  onMode: (mode: "draft" | "filmed") => void;
  onPlaySource: (startUs: number, endUs?: number) => void;
  canPlaySource: (startUs: number, endUs?: number) => boolean;
};

type BlockProps = {
  block: Block;
  projectId: string;
  focus: number;
  /** Typing-sized edits: several within a moment undo together. */
  edit: (patch: Partial<Block>) => void;
  /** A change worked out from the latest block (it may have changed while a file uploaded). One undo step. */
  change?: (fn: (b: Block) => Partial<Block>) => boolean;
  onError?: (message: string) => void;
  /** Enter at the end of a text block: a new text block below. */
  onEnter: () => void;
  /** Backspace in an empty block. */
  onEmptyBack: () => void;
  /** The text as typed, so the editor can open or filter the / menu. */
  onSlash: (text: string | null) => void;
  /** Jump to a timeline time (microseconds) when a clickable time link is pressed. */
  onSeek?: (timeUs: number) => void;
  compact?: boolean;
  matchView?: PageMatchView | null;
  partForCell?: (block: Block, r: number, c: number) => { top?: React.ReactNode; bottom?: React.ReactNode } | null;
};

function TextBlock({ block, focus, edit, onEnter, onEmptyBack, onSlash, onSeek, compact }: BlockProps) {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState(0);
  useEffect(() => { if (focus) { setEditing(true); setKey(focus); } }, [focus]);
  const text = block.text || "";
  const cls = block.type === "heading" ? `page-h${block.level}` : "";
  const hint = block.type === "heading" ? "Heading" : compact ? "Type here" : "Type / for blocks";
  if (!editing)
    return (
      <div className={`page-text ${cls} ${text ? "" : "page-placeholder"}`} onClick={(e) => { if (!(e.target as HTMLElement).closest("a, button")) { setEditing(true); setKey(Date.now()); } }}>
        {text ? text.split("\n").map((line, i) => <p key={i}>{line ? <Inline text={line} onSeek={onSeek} /> : <br />}</p>) : hint}
      </div>
    );
  return (
    <Grow
      className={`page-text page-input ${cls}`}
      focusKey={key}
      value={text}
      maxLength={20000}
      placeholder={hint}
      onBlur={() => { setEditing(false); onSlash(null); }}
      onChange={(e) => {
        const v = e.target.value;
        edit({ text: block.type === "heading" ? v.replace(/\n/g, " ") : v });
        onSlash(v);
      }}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        if (e.key === "Enter" && !e.shiftKey && !text.startsWith("/")) {
          if (el.selectionStart === text.length || block.type === "heading") { e.preventDefault(); onEnter(); }
        }
        if (e.key === "Backspace" && !text) { e.preventDefault(); onEmptyBack(); }
      }}
    />
  );
}

function Items({ block, edit, onEmptyBack, onSeek, focus }: BlockProps) {
  const check = block.type === "checklist";
  const rows: string[] = check ? block.checks!.map((c) => c.text) : block.items!;
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [want, setWant] = useState<number | null>(null);
  const [editingRow, setEditingRow] = useState<number | null>(null);
  useEffect(() => { if (focus) setWant(rows.length - 1); }, [focus]);
  useEffect(() => {
    if (want === null) return;
    const el = refs.current[want];
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    setWant(null);
  }, [want, rows.length, editingRow]);
  const doneList = check ? block.checks!.map((c) => c.done) : [];
  const set = (next: string[], done?: boolean[]) =>
    edit(check ? { checks: next.map((text, i) => ({ text, done: done ? done[i] : block.checks![i]?.done ?? false })) } : { items: next });
  return (
    <div className={check ? "page-checklist" : block.ordered ? "page-list ordered" : "page-list"}>
      {rows.map((v, i) => {
        const hasTimeLink = editingRow !== i && /\[[^\]]+\]\(time:\d+\)/.test(v);
        return (
        <div className={`page-item ${check && doneList[i] ? "done" : ""}`} key={i}>
          {check ? (
            <input type="checkbox" aria-label="Done" checked={doneList[i]} onChange={(e) => set(rows, doneList.map((d, n) => (n === i ? e.target.checked : d)))} />
          ) : (
            <span className="page-bullet">{block.ordered ? `${i + 1}.` : "•"}</span>
          )}
          {hasTimeLink ? (
            <div
              className="page-text page-item-text page-item-rich"
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest("a, button")) {
                  setEditingRow(i);
                  setWant(i);
                }
              }}
            >
              <Inline text={v} onSeek={onSeek} />
            </div>
          ) : (
            <Grow
              className="page-input page-item-text"
              inputRef={(el) => { refs.current[i] = el; }}
              value={v}
              maxLength={2000}
              placeholder={check ? "To do" : "List item"}
              aria-label={check ? "Checklist item" : "List item"}
              onBlur={() => setEditingRow((cur) => (cur === i ? null : cur))}
              onChange={(e) => set(rows.map((r, n) => (n === i ? e.target.value.replace(/\n/g, " ") : r)))}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (rows.length >= 500) return;
                  set([...rows.slice(0, i + 1), "", ...rows.slice(i + 1)], check ? [...doneList.slice(0, i + 1), false, ...doneList.slice(i + 1)] : undefined);
                  setEditingRow(i + 1);
                  setWant(i + 1);
                }
                if (e.key === "Backspace" && !v) {
                  e.preventDefault();
                  if (rows.length === 1) return onEmptyBack();
                  set(rows.filter((_, n) => n !== i), check ? doneList.filter((_, n) => n !== i) : undefined);
                  setWant(Math.max(0, i - 1));
                }
                if (e.key === "ArrowUp" && i > 0 && el.selectionStart === 0) { e.preventDefault(); setWant(i - 1); }
                if (e.key === "ArrowDown" && i < rows.length - 1 && el.selectionEnd === v.length) { e.preventDefault(); setWant(i + 1); }
              }}
            />
          )}
        </div>
        );
      })}
    </div>
  );
}

/** A column is narrow when every cell is a short label like "#" or "12". */
const narrowColumns = (rows: string[][]) => rows[0].map((_, c) => rows.every((r) => r[c].trim().length <= 3));
const fileName = (path: string) => path.replace(/^page-files\//, "").replace(/^(asset|export):/, "");
const fileIcon = (path: string) => (/\.(mov|mp4|m4v|webm)$/i.test(path) ? "▶" : /\.(png|jpe?g|webp|gif)$/i.test(path) ? "▣" : "⎙");
/** The table fields of a block, as a patch (several helpers can run one after another on a copy). */
const tableFields = (b: Block): TablePatch => ({ rows: b.rows, rowIds: b.rowIds, colWidths: b.colWidths, rowHeights: b.rowHeights, merges: b.merges, files: b.files });
const inArea = (a: Merge, r: number, c: number) => r >= a.r && r < a.r + a.rows && c >= a.c && c < a.c + a.cols;

/** Which cells a merge hides, and the merge each visible cell starts. */
function tableLayout(b: Block) {
  const hidden = new Set<string>(), start = new Map<string, Merge>();
  for (const m of b.merges ?? []) {
    start.set(`${m.r},${m.c}`, m);
    for (let r = m.r; r < m.r + m.rows; r++) for (let c = m.c; c < m.c + m.cols; c++) if (r !== m.r || c !== m.c) hidden.add(`${r},${c}`);
  }
  const files = new Map((b.files ?? []).map((f) => [`${f.r},${f.c}`, f.paths]));
  return { hidden, start, files };
}

function CellFiles({ paths, onRemove }: { paths: string[]; onRemove?: (path: string) => void }) {
  const mats = React.useContext(PageMaterialsContext);
  const [preview, setPreview] = useState<{ assetId: string; kind?: "video" | "audio" | "image"; name: string } | null>(null);
  return (
    <div className="page-cell-files">
      {paths.map((p) => {
        // asset:<id> is a Material: its name and a small thumbnail; it opens a preview. Others open the file.
        const id = p.startsWith("asset:") ? p.slice(6) : "";
        const item = id ? pageItem(mats, id) : undefined;
        const name = id ? item?.name ?? (mats?.view ? "File missing" : "…") : fileName(p);
        return (
          <span className={"page-chip page-cell-chip" + (id ? " is-material" : "")} key={p} title={name}>
            <button className="page-cell-chip-open" onMouseDown={(e) => e.stopPropagation()}
              onClick={() => item && !item.missing ? setPreview(placed(item)) : p.startsWith("page-files/") && void window.nami.call("fileAction", { path: p }).catch(() => {})}>
              {id ? <MaterialThumb item={item ?? { assetId: id, missing: true }} className="page-cell-thumb" /> : <span aria-hidden="true">{fileIcon(p)}</span>}
              <span className="page-cell-chip-name">{name}</span>
            </button>
            {onRemove && (
              <button className="page-cell-chip-x" aria-label={`Remove ${name} from this cell`} title="Remove from this cell"
                onMouseDown={(e) => e.stopPropagation()} onClick={() => onRemove(p)}>×</button>
            )}
          </span>
        );
      })}
      {preview && <MaterialPreview item={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

type CellMenuAt = { x: number; y: number; r: number; c: number; ask?: { what: "row" | "col"; count: number } };

/** Right-click on a cell: rows, columns, merge, files. Uses the same popup look as the block menu. */
function CellMenu({ at, block, area, onClose, run }: {
  at: CellMenuAt; block: Block; area: Merge; onClose: () => void;
  run: (a: "rowAbove" | "rowBelow" | "-row" | "colLeft" | "colRight" | "-col" | "merge" | "unmerge" | "attach" | "material" | "record" | "confirm") => void;
}) {
  const ref = usePopup(true, onClose);
  const materials = !!React.useContext(PickContext);
  const R = block.rows!.length, C = block.rows![0].length;
  const merged = (block.merges ?? []).some((m) => inArea(m, at.r, at.c));
  const many = area.rows * area.cols > 1 && !(block.merges ?? []).some((m) => m.r === area.r && m.c === area.c && m.rows === area.rows && m.cols === area.cols);
  const head = !!block.header && area.r === 0;
  const item = (a: Parameters<typeof run>[0], label: string, on = true) => (
    <button role="menuitem" disabled={!on} onClick={() => run(a)}><span>{label}</span></button>
  );
  const rowsLabel = area.rows > 1 ? `Delete ${area.rows} rows` : "Delete row";
  const colsLabel = area.cols > 1 ? `Delete ${area.cols} columns` : "Delete column";
  return (
    <div className="page-popup page-cell-menu" ref={ref} role="menu" style={{ left: at.x, top: at.y }} onMouseDown={(e) => e.stopPropagation()}>
      {at.ask ? (
        <>
          <p className="page-cell-ask">
            {at.ask.what === "row" ? (area.rows > 1 ? "These rows have" : "This row has") : area.cols > 1 ? "These columns have" : "This column has"}{" "}
            {at.ask.count} {at.ask.count === 1 ? "file" : "files"}. Delete {at.ask.count === 1 ? "it" : "them"} from the table?
            <small>{at.ask.count === 1 ? "The file stays" : "The files stay"} in the project.</small>
          </p>
          <button role="menuitem" className="danger" onClick={() => run("confirm")}><span>{at.ask.what === "row" ? rowsLabel : colsLabel}</span></button>
          <button role="menuitem" onClick={onClose}><span>Cancel</span></button>
        </>
      ) : (
        <>
          {item("rowAbove", "Insert row above", !head && R < LIMITS.rows)}
          {item("rowBelow", "Insert row below", R < LIMITS.rows)}
          {item("-row", rowsLabel, area.rows < R && !head)}
          <hr />
          {item("colLeft", "Insert column left", C < LIMITS.cols)}
          {item("colRight", "Insert column right", C < LIMITS.cols)}
          {item("-col", colsLabel, area.cols < C)}
          <hr />
          {many && item("merge", "Merge cells")}
          {merged && !many && item("unmerge", "Unmerge cells")}
          {materials && item("material", "Add material…")}
          {materials && item("record", "Record…")}
          {item("attach", "Attach file…")}
        </>
      )}
    </div>
  );
}

const SCRIPT_COL_RE = /^(script|spoken|vo|voiceover|voice over|line|lines)$/i;

function mmss(us: number) {
  const s = Math.max(0, Math.round(us / 1e6));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
function shortQuote(text: string, max = 68) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

/** Draft / As filmed switch over matched tables or heading sections. */
function DiffSwitch({ mode, onChange }: { mode: "draft" | "filmed"; onChange: (m: "draft" | "filmed") => void }) {
  return (
    <div className="page-diff-switch" role="group" aria-label="Script view">
      <button type="button" aria-pressed={mode === "draft"} className={mode === "draft" ? "active" : ""} onClick={() => onChange("draft")}>
        Draft
      </button>
      <button type="button" aria-pressed={mode === "filmed"} className={mode === "filmed" ? "active" : ""} onClick={() => onChange("filmed")}>
        As filmed
      </button>
    </div>
  );
}

function TimePill({ part, matchView }: { part: PartWithTimeline; matchView: PageMatchView }) {
  if (!part.source) return <span className="page-part-unmatched">Not found in video</span>;
  const disp = part.timeline ?? part.source;
  const playable = !!part.timeline && matchView.canPlaySource(part.source.start, part.source.end);
  return (
    <button
      type="button"
      className={"page-time-pill" + (part.timeline ? "" : " page-time-pill-cut")}
      disabled={!playable}
      title={part.timeline ? "Play this part in the editor" : "This part was cut from the timeline"}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); matchView.onPlaySource(part.source!.start, part.source!.end); }}
    >
      <span className="page-time-pill-icon" aria-hidden="true">▶</span>
      <span>{part.timeline ? `${mmss(disp.start)}–${mmss(disp.end)}` : `Cut · ${mmss(part.source.start)}–${mmss(part.source.end)}`}</span>
    </button>
  );
}

function DiffText({ diff }: { diff: DiffOp[] }) {
  return (
    <div className="page-diff-text" aria-label="As filmed comparison">
      {diff.map((op, i) =>
        op.op === "delete" ? (
          <del key={i} className="page-diff-del">{op.text}</del>
        ) : op.op === "insert" ? (
          <ins key={i} className="page-diff-ins">{op.text}</ins>
        ) : (
          <React.Fragment key={i}>{op.text}</React.Fragment>
        ),
      )}
    </div>
  );
}

function PartFlags({ part, matchView }: { part: PartWithTimeline; matchView: PageMatchView }) {
  const repeats = part.repeats ?? [], added = part.added ?? [];
  if (!repeats.length && !added.length) return null;
  return (
    <div className="page-part-flags">
      {repeats.map((rep, i) => {
        const first = rep.takes[0];
        const playable = matchView.canPlaySource(first.start, first.end);
        const times = rep.takes.map((t) => mmss(t.start)).join(", ");
        const label = rep.takes.length === 2 ? "Said twice" : `Said ${rep.takes.length} times`;
        return (
          <button
            type="button"
            key={`r-${i}`}
            className="page-flag page-flag-repeat"
            disabled={!playable}
            title={rep.takes.map((t, k) => `Take ${k + 1} (${mmss(t.start)}): ${t.text}`).join("\n")}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); matchView.onPlaySource(first.start, first.end); }}
          >
            <span className="page-flag-tag">↻ {label} · {times}</span>
            <span className="page-flag-quote">“{shortQuote(rep.text, 90)}”</span>
          </button>
        );
      })}
      {added.map((line, i) => {
        const playable = matchView.canPlaySource(line.start, line.end);
        return (
          <button
            type="button"
            key={`a-${i}`}
            className="page-flag page-flag-added"
            disabled={!playable}
            title={line.text}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); matchView.onPlaySource(line.start, line.end); }}
          >
            <span className="page-flag-tag">+ New line · {mmss(line.start)}–{mmss(line.end)}</span>
            <span className="page-flag-quote">“{shortQuote(line.text, 160)}”</span>
          </button>
        );
      })}
    </div>
  );
}

function Table({ block, edit, change, focus, compact, projectId, onError, matchView, partForCell }: BlockProps) {
  const rows = block.rows!;
  const R = rows.length, cols = rows[0].length;
  const wrap = useRef<HTMLDivElement>(null), table = useRef<HTMLTableElement>(null);
  const [sel, setSel] = useState<{ r0: number; c0: number; r1: number; c1: number } | null>(null);
  const [menu, setMenu] = useState<CellMenuAt | null>(null);
  const [drop, setDrop] = useState<string | null>(null);
  const pick = React.useContext(PickContext), mats = React.useContext(PageMaterialsContext);
  const [live, setLive] = useState<{ w?: number[]; h?: (number | null)[] } | null>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => { if (focus) wrap.current?.querySelector("textarea")?.focus(); }, [focus]);
  const set = (r: number, c: number, v: string) => edit({ rows: rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const run = (fn: (b: Block) => Partial<Block>) => change?.(fn) ?? false;
  const fail = (e: unknown) => onError?.(String(e).replace(/^Error: /, ""));
  const narrow = narrowColumns(rows);
  const { hidden, start, files } = tableLayout(block);
  const area = sel ? selectionArea(block, sel.r0, sel.c0, sel.r1, sel.c1) : null;
  const focusCell = (r: number, c: number) => setTimeout(() => wrap.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${r},${c}"] textarea`)?.focus());
  const addRow = () => { if (R < LIMITS.rows && run((b) => insertRow(b, b.rows!.length))) focusCell(R, 0); };

  // The coral box around a selection of 2+ cells.
  useLayoutEffect(() => {
    if (compact || !area || area.rows * area.cols < 2 || !wrap.current) return setBox(null);
    const w = wrap.current.getBoundingClientRect();
    let l = Infinity, t = Infinity, r = -Infinity, btm = -Infinity;
    wrap.current.querySelectorAll<HTMLElement>("td[data-cell]").forEach((td) => {
      const [y, x] = td.dataset.cell!.split(",").map(Number);
      if (!inArea(area, y, x)) return;
      const b = td.getBoundingClientRect();
      l = Math.min(l, b.left); t = Math.min(t, b.top); r = Math.max(r, b.right); btm = Math.max(btm, b.bottom);
    });
    const next = l === Infinity ? null : { left: l - w.left, top: t - w.top, width: r - l, height: btm - t };
    setBox((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  });
  // A click outside the table clears the selection.
  useEffect(() => {
    if (!sel) return;
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setSel(null); };
    document.addEventListener("mousedown", down);
    return () => document.removeEventListener("mousedown", down);
  }, [!!sel]);

  if (compact) {
    // Beside the canvas there's no room for columns: each row is a line, the other cells sit under it.
    const head = block.header ? rows[0] : null;
    const body = rows.map((row, r) => ({ row, r })).filter(({ r }) => !(block.header && r === 0));
    const num = narrow[0] ? 0 : -1;
    // A first column merged down over rows (like "Intro" over its lines) is a section label, not the row's main text.
    const section = num < 0 && (block.merges ?? []).some((m) => m.c === 0 && m.cols === 1 && m.rows > 1) ? 0 : -1;
    const main = (r: number) => rows[r].findIndex((_: string, c: number) => c !== num && c !== section && !hidden.has(`${r},${c}`));
    return (
      <div className="page-crows" ref={wrap}>
        {body.map(({ row, r }) => (
          <div className="page-crow" key={r}>
            {num === 0 && <span className="page-crow-num">{hidden.has(`${r},0`) ? "" : row[0] || "·"}</span>}
            <div className="page-crow-cells">
              {row.map((cell, c) => c === num || hidden.has(`${r},${c}`) ? null : (
                <React.Fragment key={c}>
                  <Grow className={`page-input ${c === section ? "page-crow-section" : c === main(r) ? "page-crow-main" : "page-crow-more"} ${cell ? "" : "empty"}`}
                    value={cell} maxLength={LIMITS.cell} placeholder={head?.[c] || `Column ${c + 1}`} aria-label={head?.[c] || `Column ${c + 1}`}
                    onChange={(e) => set(r, c, e.target.value)} />
                  {files.get(`${r},${c}`) && <CellFiles paths={files.get(`${r},${c}`)!} />}
                </React.Fragment>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  const widths = live?.w ?? block.colWidths;
  const heights = live?.h ?? block.rowHeights;
  /** Drag a column border: only the two columns beside it change. One undo step on release; double-click resets. */
  function dragCol(e: React.PointerEvent, k: number) {
    e.preventDefault();
    e.stopPropagation();
    const t = table.current!;
    const measured = Array.from(t.querySelectorAll("col")).map((col) => col.getBoundingClientRect().width);
    const sum = measured.reduce((a, x) => a + x, 0) || 1;
    const start = block.colWidths ?? measured.map((x) => x / sum);
    const total = t.getBoundingClientRect().width, x0 = e.clientX;
    let cur: number[] | null = null;
    const move = (ev: PointerEvent) => {
      const pair = start[k] + start[k + 1];
      const a = Math.min(pair - 0.04, Math.max(0.04, start[k] + (ev.clientX - x0) / total));
      cur = start.map((w, i) => (i === k ? a : i === k + 1 ? pair - a : w));
      setLive({ w: cur });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      setLive(null);
      if (cur) { const w = fitWidths(cur); run(() => ({ colWidths: w })); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }
  /** Drag a row's bottom border: sets the row's minimum height. Taller text still grows it. */
  function dragRow(e: React.PointerEvent, r: number) {
    e.preventDefault();
    e.stopPropagation();
    const tr = table.current!.rows[r];
    const h0 = tr.getBoundingClientRect().height, y0 = e.clientY;
    const base = block.rowHeights ?? rows.map(() => null);
    let h: number | null = null;
    const move = (ev: PointerEvent) => {
      h = Math.round(Math.min(2000, Math.max(24, h0 + ev.clientY - y0)));
      setLive({ h: base.map((x, i) => (i === r ? h : x)) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      setLive(null);
      if (h !== null) { const v = h; run((b) => ({ rowHeights: (b.rowHeights ?? b.rows!.map(() => null)).map((x, i) => (i === r ? v : x)) })); }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }
  async function attach(r: number, c: number, list: File[]) {
    const paths: string[] = [];
    for (const file of list.slice(0, 20)) {
      try {
        // On the full Page, media becomes a Material and the cell links it.
        const [m] = pick ? await asMaterials(projectId, [file]) : [null];
        if (m) { paths.push(`asset:${m.assetId}`); continue; }
        if (file.size > 200 * 1024 * 1024) throw new Error(`${file.name} is over 200 MB. Use Attach file… (right-click the cell) to add it.`);
        const got = await window.nami.call("pageAttach", { projectId, name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
        paths.push(got.path);
      } catch (e) { fail(e); }
    }
    if (paths.length) run((b) => paths.reduce((x, p) => ({ ...x, ...attachToCell({ ...b, ...x }, r, c, p) }), tableFields(b)));
  }
  /** Files that a row/column delete would take out of the table (a merge's first cell hands its files on instead). */
  function lostFiles(b: Block, what: "row" | "col", a: Merge) {
    const [lo, n] = what === "row" ? [a.r, a.rows] : [a.c, a.cols];
    return (b.files ?? []).filter((f) => {
      const k = what === "row" ? f.r : f.c;
      if (k < lo || k >= lo + n) return false;
      const m = (b.merges ?? []).find((m) => m.r === f.r && m.c === f.c);
      return !m || (what === "row" ? m.r + m.rows : m.c + m.cols) <= lo + n;
    });
  }
  function remove(what: "row" | "col", a: Merge) {
    return run((b) => {
      const gone = lostFiles(b, what, a);
      let x: Block = { ...b, files: b.files?.filter((f) => !gone.includes(f)) };
      x = { ...x, files: x.files?.length ? x.files : undefined };
      const [lo, n] = what === "row" ? [a.r, a.rows] : [a.c, a.cols];
      for (let i = lo + n - 1; i >= lo; i--) x = { ...x, ...(what === "row" ? removeRow(x, i) : removeCol(x, i)) };
      return tableFields(x);
    });
  }
  function act(a: Parameters<React.ComponentProps<typeof CellMenu>["run"]>[0]) {
    const at = menu!;
    const target = area && inArea(area, at.r, at.c) ? area : cellAt(block, at.r, at.c);
    if (a === "-row" || a === "-col") {
      const count = lostFiles(block, a === "-row" ? "row" : "col", target).reduce((n, f) => n + f.paths.length, 0);
      if (count) return setMenu({ ...at, ask: { what: a === "-row" ? "row" : "col", count } });
    }
    setMenu(null);
    if (a === "rowAbove") run((b) => insertRow(b, target.r));
    else if (a === "rowBelow") run((b) => insertRow(b, target.r + target.rows));
    else if (a === "colLeft") run((b) => insertCol(b, target.c));
    else if (a === "colRight") run((b) => insertCol(b, target.c + target.cols));
    else if (a === "-row" || (a === "confirm" && at.ask?.what === "row")) { if (remove("row", target)) setSel(null); }
    else if (a === "-col" || (a === "confirm" && at.ask?.what === "col")) { if (remove("col", target)) setSel(null); }
    else if (a === "merge") { if (run((b) => mergeCells(b, target))) { setSel({ r0: target.r, c0: target.c, r1: target.r, c1: target.c }); focusCell(target.r, target.c); } }
    else if (a === "unmerge") run((b) => unmergeCells(b, at.r, at.c));
    else if (a === "attach") {
      void window.nami.call("pageChooseFile", { projectId, kind: "file" }).then((f: { path: string } | null) => {
        if (f) run((b) => attachToCell(b, target.r, target.c, f.path));
      }).catch(fail);
    }
    else if (a === "material") pick?.({ kind: "cell", blockId: block.id, r: target.r, c: target.c });
    else if (a === "record") mats?.record({ kind: "cell", blockId: block.id, r: target.r, c: target.c });
  }
  const visible = rows.flatMap((row, r) => row.map((_, c) => [r, c] as const)).filter(([r, c]) => !hidden.has(`${r},${c}`));
  const scriptCol = block.header ? rows[0].findIndex((h) => SCRIPT_COL_RE.test(h.trim())) : -1;
  const rowIds = tableRowIds(block);
  const partsByRow = new Map<string, PartWithTimeline>();
  if (matchView && scriptCol >= 0) {
    for (const part of matchView.view.parts) {
      if ("blockId" in part.from && part.from.blockId === block.id && part.from.rowId) {
        partsByRow.set(part.from.rowId, part);
      }
    }
  }
  const hasMatch = partsByRow.size > 0;
  return (
    <>
      {hasMatch && matchView && (
        <div className="page-diff-bar">
          <DiffSwitch mode={matchView.mode} onChange={matchView.onMode} />
        </div>
      )}
      <div className={`page-table-wrap ${live ? "resizing" : ""}`} ref={wrap}>
        <table className="page-table" ref={table}>
          <colgroup>
            {rows[0].map((_, c) => <col key={c} style={widths ? { width: `${widths[c] * 100}%` } : narrow[c] ? { width: 52 } : undefined} />)}
          </colgroup>
          <tbody>
            {rows.map((row, r) => {
              const rowPart = hasMatch && r > 0 ? partsByRow.get(rowIds[r - 1]) : undefined;
              return (
                <tr key={r} className={r === 0 && block.header ? "head" : ""} style={heights?.[r] ? { height: heights[r]! } : undefined}>
                  {row.map((cell, c) => {
                    const key = `${r},${c}`;
                    if (hidden.has(key)) return null;
                    const m = start.get(key);
                    const span = { rows: m?.rows ?? 1, cols: m?.cols ?? 1 };
                    const paths = files.get(key);
                    const part = c === scriptCol ? rowPart : undefined;
                    const showDiff = !!(part && matchView?.mode === "filmed" && part.source && part.diff.length > 0);
                    const cellPart = !compact ? partForCell?.(block, r, c) : null;
                    return (
                      <td key={c} data-cell={key} data-part-id={part?.id} rowSpan={span.rows > 1 ? span.rows : undefined} colSpan={span.cols > 1 ? span.cols : undefined}
                        className={drop === key ? "drop" : undefined}
                        onMouseDown={(e) => {
                          if (e.button !== 0) return;
                          if (e.shiftKey && sel) { e.preventDefault(); setSel({ ...sel, r1: r, c1: c }); }
                          else setSel({ r0: r, c0: c, r1: r, c1: c });
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (!area || !inArea(area, r, c)) setSel({ r0: r, c0: c, r1: r, c1: c });
                          const w = wrap.current!.getBoundingClientRect();
                          setMenu({ x: Math.max(0, Math.min(e.clientX - w.left, w.width - 214)), y: e.clientY - w.top + 2, r, c });
                        }}
                        onDragOver={(e) => {
                          const card = materialDrop(e) && !!pick && !(r === 0 && block.header);
                          if (!card && !e.dataTransfer.types.includes("Files")) return;
                          e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (drop !== key) setDrop(key);
                        }}
                        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop((d) => (d === key ? null : d)); }}
                        onDrop={(e) => {
                          // A Materials card: the cell links it (a chip). Finder files: attached (media becomes a Material).
                          const card = materialDrop(e) && pick && !(r === 0 && block.header) ? readDrop(e) : null;
                          if (card) {
                            e.preventDefault(); e.stopPropagation(); setDrop(null);
                            run((b) => attachToCell(b, r, c, `asset:${card.assetId}`));
                            return;
                          }
                          if (!e.dataTransfer.files.length) return;
                          e.preventDefault();
                          setDrop(null);
                          void attach(r, c, Array.from(e.dataTransfer.files));
                        }}
                      >
                        {part && matchView ? (
                          <div className="page-part-bar">
                            <TimePill part={part} matchView={matchView} />
                            {cellPart?.top}
                          </div>
                        ) : (
                          cellPart?.top
                        )}
                        {showDiff ? (
                          <DiffText diff={part!.diff} />
                        ) : (
                          <Grow
                            className="page-input page-cell"
                            value={cell}
                            maxLength={LIMITS.cell}
                            aria-label={`Row ${r + 1}, column ${c + 1}`}
                            onChange={(e) => set(r, c, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key !== "Tab") return;
                              // Tab and Shift+Tab move between cells; Tab on the last cell adds a row, like Notion.
                              e.preventDefault();
                              const i = visible.findIndex(([y, x]) => y === r && x === c) + (e.shiftKey ? -1 : 1);
                              if (i >= visible.length) addRow();
                              else if (i >= 0) focusCell(...visible[i]);
                            }}
                          />
                        )}
                        {part && matchView && <PartFlags part={part} matchView={matchView} />}
                        {paths && <CellFiles paths={paths} onRemove={(p) => run((b) => detachFromCell(b, r, c, p))} />}
                        {cellPart?.bottom}
                        {c + span.cols < cols && (
                          <span className="page-col-grip" aria-hidden="true" title="Drag to resize · double-click for automatic"
                            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                            onPointerDown={(e) => dragCol(e, c + span.cols - 1)}
                            onDoubleClick={() => run(() => ({ colWidths: undefined }))} />
                        )}
                        <span className="page-row-grip" aria-hidden="true" title="Drag to set the row height · double-click for automatic"
                          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                          onPointerDown={(e) => dragRow(e, r + span.rows - 1)}
                          onDoubleClick={() => run((b) => {
                            const h = (b.rowHeights ?? b.rows!.map(() => null)).map((x, i) => (i === r + span.rows - 1 ? null : x));
                            return { rowHeights: h.some((x) => x !== null) ? h : undefined };
                          })} />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
        {box && <div className="page-table-sel" style={box} aria-hidden="true" />}
        {menu && area && (
          <CellMenu at={menu} block={block} area={inArea(area, menu.r, menu.c) ? area : cellAt(block, menu.r, menu.c)}
            onClose={() => setMenu(null)} run={act} />
        )}
        <button className="page-table-add page-table-add-row" title="Add a row" aria-label="Add a row" disabled={R >= LIMITS.rows} onClick={addRow}>+</button>
        <button className="page-table-add page-table-add-col" title="Add a column" aria-label="Add a column" disabled={cols >= LIMITS.cols}
          onClick={() => run((b) => insertCol(b, b.rows![0].length))}>+</button>
      </div>
    </>
  );
}

function Toggle(props: BlockProps) {
  const { block, edit, focus } = props;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  return (
    <div className={`page-toggle ${open ? "open" : ""}`}>
      <div className="page-toggle-row">
        <button className="page-caret" aria-expanded={open} aria-label={open ? "Hide details" : "Show details"} onClick={() => setOpen(!open)}>▸</button>
        <input ref={ref} value={block.title} maxLength={500} placeholder="Toggle" aria-label="Toggle title" onChange={(e) => edit({ title: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setOpen(true); } if (e.key === "Backspace" && !block.title && !block.text) { e.preventDefault(); props.onEmptyBack(); } }} />
      </div>
      {open && <Grow className="page-text page-input page-toggle-body" value={block.text} maxLength={20000} placeholder="Details" onChange={(e) => edit({ text: e.target.value })} />}
    </div>
  );
}

function Media({ block, projectId, edit, compact }: BlockProps) {
  const [big, setBig] = useState(false);
  const mats = React.useContext(PageMaterialsContext);
  const assetId = block.path!.startsWith("asset:") ? block.path!.slice(6) : "";
  const item = assetId ? pageItem(mats, assetId) : undefined;
  // A Material shows the file its card uses now (after a swap or its undo).
  const src = mediaURL(projectId, item && !item.missing ? `asset:${item.assetId}` : block.path!);
  const name = block.name || item?.name || block.path!.split("/").at(-1)!.replace(/^(asset|export):/, "");
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  return (
    <figure className={`page-media page-${block.type}`}>
      {block.type === "image" && !failed && (
        <img src={src} alt={block.caption || name} className={compact ? "thumb" : ""} onClick={() => compact && setBig(true)} onError={() => setFailed(true)} />
      )}
      {block.type === "video" && !failed && <video src={src} controls preload="metadata" onError={() => setFailed(true)} />}
      {(block.type === "file" || failed) && (
        <button className="page-chip" title={name} onClick={() => item && !failed ? setPreview(true) : block.path!.startsWith("page-files/") && void window.nami.call("fileAction", { path: block.path }).catch(() => {})}>
          <span>{block.type === "video" ? "▶" : block.type === "image" ? "▣" : item?.kind === "audio" ? "♪" : "⎙"}</span>{name}{failed && " (missing)"}
        </button>
      )}
      {preview && item && <MaterialPreview item={placed(item)} onClose={() => setPreview(false)} />}
      <input className="page-caption" value={block.caption} maxLength={500} placeholder="Add a caption" aria-label="Caption" onChange={(e) => edit({ caption: e.target.value })} />
      {big && (
        <div className="page-lightbox" onClick={() => setBig(false)} role="dialog" aria-label={name}>
          <img src={src} alt={block.caption || name} />
        </div>
      )}
    </figure>
  );
}

function LinkBlock({ block, edit, focus }: BlockProps) {
  const [url, setUrl] = useState(block.url || "");
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => setUrl(block.url || ""), [block.url]);
  useEffect(() => { if (focus) ref.current?.focus(); }, [focus]);
  const commit = () => {
    const v = url.trim() && !/^[a-z]+:/i.test(url.trim()) ? "https://" + url.trim() : url.trim();
    try {
      if (v) { const u = new URL(v); if (!/^https?:$/.test(u.protocol)) throw 0; }
      setBad(false);
      if (v !== block.url) edit({ url: v });
      setUrl(v);
    } catch { setBad(true); }
  };
  return (
    <div className="page-link">
      <span className="page-popup-icon">↗</span>
      <div>
        <input value={block.title} maxLength={500} placeholder="Title (optional)" aria-label="Link title" onChange={(e) => edit({ title: e.target.value })} />
        <input ref={ref} className={`page-link-url ${bad ? "bad" : ""}`} value={url} placeholder="https://…" aria-label="Link address" onChange={(e) => setUrl(e.target.value)} onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()} />
        {bad && <small className="page-bad">Use a full web address, like https://example.com</small>}
      </div>
      {block.url && <button className="page-mini" onClick={() => openLink(block.url!)}>Open ↗</button>}
    </div>
  );
}

function Body(props: BlockProps) {
  const t = props.block.type;
  if (t === "text" || t === "heading") return <TextBlock {...props} />;
  if (t === "callout")
    return (
      <div className="page-callout">
        <span className="page-callout-icon">{props.block.icon}</span>
        <TextBlock {...props} />
      </div>
    );
  if (t === "list" || t === "checklist") return <Items {...props} />;
  if (t === "table") return <Table {...props} />;
  if (t === "toggle") return <Toggle {...props} />;
  if (t === "divider") return <hr className="page-divider" />;
  if (t === "link") return <LinkBlock {...props} />;
  return <Media {...props} />;
}

/* ---------- The editor ---------- */

const who = (b: Block) => {
  const name = (v?: string) => (!v || v === "user" ? "you" : v);
  const maker = b.by === "user" ? "You" : b.agent || "Agent";
  return b.editedBy ? `${maker} · edited by ${name(b.editedBy)}` : maker;
};

export function PageEditor({ doc, compact = false, emptyHint, emptyLabel, extraMenu, badge, starters = true, onSeek, matchView = null, partForCell, partForBlock }: {
  doc: BlocksDoc;
  compact?: boolean;
  emptyHint?: React.ReactNode;
  /** What an empty editor says where you click to start typing (the Post tab's Notes field says "Notes"). */
  emptyLabel?: string;
  /** Extra block-menu items, e.g. "Move to Publish" or "Send to: YouTube". */
  extraMenu?: (b: Block) => MenuItem[];
  /** Something to show on the block, e.g. which apps a More block is for. */
  badge?: (b: Block) => React.ReactNode;
  starters?: boolean;
  onSeek?: (timeUs: number) => void;
  matchView?: PageMatchView | null;
  /** Optional part overlays for table cells (Stage 5). */
  partForCell?: (block: Block, r: number, c: number) => { top?: React.ReactNode; bottom?: React.ReactNode } | null;
  /** Optional part overlay for heading/non-table blocks (Stage 5). */
  partForBlock?: (block: Block) => React.ReactNode;
}) {
  const { page, edit, projectId, setError } = doc;
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  // The / menu: typed as "/…", or opened by a + button (then the whole text filters it).
  const [slash, setSlash] = useState<{ id: string; query: string; plus?: boolean } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);
  // Materials (full Page only): the Add material picker, and a Materials card dragged over a line.
  const mats = React.useContext(PageMaterialsContext);
  const [picker, setPicker] = useState<MaterialTarget | null>(null);
  const [cardOver, setCardOver] = useState<{ id: string; after: boolean } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  // ⌘Z / ⇧⌘Z on the full Page undo and redo your page edits (typing in a cell included).
  useEffect(() => {
    if (compact || !doc.undo || !doc.redo) return;
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = document.activeElement;
      if (t && t !== document.body && !root.current?.contains(t)) return;
      e.preventDefault();
      if (e.shiftKey) doc.redo!(); else doc.undo!();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [compact, doc.undo, doc.redo]);
  if (!page) return <div className="page-loading">Loading the page…</div>;
  const blocks = page.blocks;
  const focusOn = (id: string) => setFocus({ id, n: Date.now() });
  /** One undoable change to a block, worked out from its latest version. */
  const change = (blockId: string, fn: (b: Block) => Partial<Block>) =>
    edit((p) => {
      const cur = p.blocks.find((x) => x.id === blockId);
      if (!cur) throw new Error("That block was removed. Read the page again.");
      return [{ op: "update", id: blockId, patch: fn(cur) }];
    });
  const id = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  function add(after: string | null | undefined, block: Partial<Block> & { type: BlockType }, withMenu = false) {
    const nid = id();
    if (edit([{ op: "add", after, block: { ...block, id: nid } }])) {
      focusOn(nid);
      if (withMenu) setSlash({ id: nid, query: "", plus: true });
    }
    return nid;
  }
  async function pickMedia(kind: "image" | "video" | "file") {
    const f = await window.nami.call("pageChooseFile", { projectId, kind }).catch((e: unknown) => { setError(String(e)); return null; });
    return f as { path: string; name: string } | null;
  }
  /** Puts a Material at a line or cell: one undoable Page edit. */
  function placeAt(target: MaterialTarget, m: PlacedMaterial) {
    edit((p) => placeMaterialOps(p, target, m, id));
  }
  async function choose(b: Block, type: MenuType) {
    setSlash(null);
    if (type === "material" || type === "record") {
      // The empty line stays as the spot; the pick (or the recording) takes its place.
      if (b.text) edit([{ op: "update", id: b.id, patch: { text: "" } }]);
      if (type === "material") setPicker({ kind: "line", blockId: b.id });
      else mats?.record({ kind: "line", blockId: b.id });
      return;
    }
    if (type === "image" || type === "video" || type === "file") {
      const f = await pickMedia(type);
      if (!f) return;
      // The menu was opened from an empty block: the file takes its place.
      edit([{ op: "add", after: b.id, block: { type, path: f.path, name: f.name, caption: "" } }, { op: "remove", id: b.id }]);
      return;
    }
    if (type === "text") { edit([{ op: "update", id: b.id, patch: { text: "" } }]); focusOn(b.id); return; }
    const fresh: Partial<Block> =
      type === "table" ? { rows: [["", "", ""], ["", "", ""], ["", "", ""]], header: true }
      : type === "list" ? { items: [""] } : type === "checklist" ? { checks: [{ text: "", done: false }] }
      : type === "heading" ? { text: "", level: 2 } : type === "callout" ? { text: "", icon: "💡" }
      : type === "toggle" ? { title: "", text: "" } : type === "link" ? { url: "", title: "" } : {};
    const nid = id();
    if (edit([{ op: "add", after: b.id, block: { type, id: nid, ...fresh } }, { op: "remove", id: b.id }])) {
      if (type === "divider") add(nid, { type: "text", text: "" });
      else focusOn(nid);
    }
  }
  function blockAction(b: Block, a: Action) {
    setMenu(null);
    const i = blocks.indexOf(b), rows = b.rows ?? [];
    const patch = (p: Partial<Block>) => edit([{ op: "update", id: b.id, patch: p }]);
    const table = (fn: (t: Block) => Partial<Block>) => change(b.id, fn);
    if (a === "dup") { const { id: _i, by: _b, agent: _a, editedBy: _e, updatedAt: _u, ...rest } = b; add(b.id, rest); }
    else if (a === "up") edit([{ op: "move", id: b.id, after: i > 1 ? blocks[i - 2].id : null }]);
    else if (a === "down") edit([{ op: "move", id: b.id, after: blocks[i + 1].id }]);
    else if (a === "delete") edit([{ op: "remove", id: b.id }]);
    else if (a === "numbers") patch({ ordered: !b.ordered });
    else if (a === "header") patch({ header: !b.header });
    else if (a === "wide") patch({ width: b.width === "wide" ? undefined : "wide" });
    else if (a === "row") table((t) => insertRow(t, t.rows!.length));
    else if (a === "col") table((t) => insertCol(t, t.rows![0].length));
    else if (a === "-row") table((t) => removeRow(t, t.rows!.length - 1));
    else if (a === "-col") table((t) => removeCol(t, t.rows![0].length - 1));
    else if (a === "link") {
      const words = blockText(b).split("\n")[0].slice(0, 60);
      void navigator.clipboard?.writeText(`NamiCut Page block ${b.id}${words ? ` (“${words}”)` : ""} in project ${projectId}`);
    } else patch({ type: a });
  }
  async function dropFiles(files: FileList, after: string | null | undefined) {
    for (const file of Array.from(files).slice(0, 20)) {
      try {
        // On the full Page, media becomes a Material and the block points at it.
        const [m] = mats ? await asMaterials(projectId, [file]) : [null];
        if (m) { after = add(after, { ...materialBlockOf(m) }); continue; }
        if (file.size > 200 * 1024 * 1024) throw new Error(`${file.name} is over 200 MB. Use / → File to add it.`);
        const r = await window.nami.call("pageAttach", { projectId, name: file.name, data: new Uint8Array(await file.arrayBuffer()) });
        const type: BlockType = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "file";
        after = add(after, { type, path: r.path, name: r.name, caption: "" });
      } catch (e) {
        setError(String(e).replace(/^Error: /, ""));
      }
    }
  }
  const empty = !blocks.length;
  const matchedTableIds = new Set<string>();
  const headingParts = new Map<string, PartWithTimeline>();
  if (!compact && matchView) {
    for (const part of matchView.view.parts) {
      if ("blockId" in part.from && part.from.rowId) matchedTableIds.add(part.from.blockId);
      else if ("headingId" in part.from) headingParts.set(part.from.headingId, part);
    }
  }
  const firstHeadingId = headingParts.size > 0 && matchedTableIds.size === 0
    ? blocks.find((b) => headingParts.has(b.id))?.id ?? null
    : null;
  const cls = (b: Block) =>
    `page-block page-block-${b.type}${b.type === "heading" ? ` page-block-h${b.level}` : ""}${b.type === "table" && b.width === "wide" && !compact ? " page-block-wide" : ""}${b.type === "table" && matchedTableIds.has(b.id) ? " has-match" : ""}`;
  return (
    <PickContext.Provider value={mats && !compact ? setPicker : null}>
    <div
      ref={root}
      className={`page-editor ${compact ? "page-compact" : ""} ${dropping ? "dropping" : ""}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); }
        else if (mats && materialDrop(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
      }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) { setDropping(false); setCardOver(null); } }}
      onDrop={(e) => {
        setDropping(false);
        // A Materials card dropped below the last line: a block at the end.
        if (mats && materialDrop(e) && !e.defaultPrevented) {
          e.preventDefault();
          setCardOver(null);
          const m = readDrop(e);
          if (m) add(blocks.at(-1)?.id, materialBlockOf(m));
          return;
        }
        // A drop on a table cell was taken by the cell.
        if (!e.dataTransfer.files.length || e.defaultPrevented) return;
        e.preventDefault();
        void dropFiles(e.dataTransfer.files, drag?.over ?? blocks.at(-1)?.id);
      }}
    >
      {blocks.map((b, i) => (
        <div
          key={b.id}
          className={`${cls(b)} ${drag?.over === b.id ? (drag.after ? "drop-after" : "drop-before") : cardOver?.id === b.id ? (cardOver.after ? "drop-after" : "drop-before") : ""} ${menu === b.id ? "menu-open" : ""}`}
          data-block-id={b.id}
          onDragOver={(e) => {
            if (!drag && mats && materialDrop(e) && (e.target as HTMLElement).closest("td[data-cell]")) { if (cardOver) setCardOver(null); return; }
            if (!drag && mats && materialDrop(e) && !e.defaultPrevented) {
              // A Materials card over a line: it lands before or after it (a table cell takes it first).
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              const r = e.currentTarget.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
              if (cardOver?.id !== b.id || cardOver.after !== after) setCardOver({ id: b.id, after });
              return;
            }
            if (!drag) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            setDrag({ ...drag, over: b.id, after: e.clientY > r.top + r.height / 2 });
          }}
          onDrop={(e) => {
            if (!drag && mats && materialDrop(e)) {
              if (e.defaultPrevented) { setCardOver(null); return; }
              e.preventDefault();
              e.stopPropagation();
              const m = readDrop(e), after = cardOver?.id === b.id ? cardOver.after : true;
              setCardOver(null);
              if (!m) return;
              // An empty line takes the Material's place; otherwise it goes before or after the line.
              if (b.type === "text" && !b.text) placeAt({ kind: "line", blockId: b.id }, m);
              else add(after ? b.id : i > 0 ? blocks[i - 1].id : null, materialBlockOf(m));
              return;
            }
            if (!drag || e.dataTransfer.files.length) return;
            e.preventDefault();
            e.stopPropagation();
            if (drag.id !== b.id) {
              const after = drag.after ? b.id : i > 0 ? blocks[i - 1].id : null;
              if (after !== drag.id) edit([{ op: "move", id: drag.id, after }]);
            }
            setDrag(null);
          }}
        >
          <div className="page-gutter">
            {!compact && (
              <button className="page-handle-add" aria-label="Add a block below" title="Add a block below" onClick={() => add(b.id, { type: "text", text: "" }, true)}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9" /></svg>
              </button>
            )}
            <button
              className="page-handle"
              aria-label="Drag to move, click for options"
              title="Drag to move · click for options"
              draggable
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.id); setDrag({ id: b.id }); }}
              onDragEnd={() => setDrag(null)}
              onClick={() => setMenu(menu === b.id ? null : b.id)}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                {compact
                  ? [4, 8, 12].map((x) => <circle key={x} cx={x} cy="8" r="1.2" />)
                  : [5.5, 10.5].flatMap((x) => [4, 8, 12].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" />))}
              </svg>
            </button>
            {menu === b.id && <BlockMenu block={b} who={who(b)} first={i === 0} last={i === blocks.length - 1} onClose={() => setMenu(null)} run={(a) => blockAction(b, a)} extra={extraMenu?.(b)} />}
          </div>
          {badge && <div className="page-badge-row">{badge(b)}</div>}
          <div className="page-body" onKeyDown={(e) => {
            if (e.defaultPrevented || e.nativeEvent.isComposing || !shortcuts.primary(e) || e.key.toLowerCase() !== "d") return;
            e.preventDefault();
            e.stopPropagation();
            blockAction(b, "dup");
          }}>
            {firstHeadingId === b.id && matchView && (
              <div className="page-diff-bar page-diff-bar-heading">
                <DiffSwitch mode={matchView.mode} onChange={matchView.onMode} />
              </div>
            )}
            <Body
              block={b}
              projectId={projectId}
              compact={compact}
              matchView={compact ? null : matchView}
              partForCell={partForCell}
              focus={focus?.id === b.id ? focus.n : 0}
              edit={(patch) => edit([{ op: "update", id: b.id, patch }], b.id)}
              change={(fn) => change(b.id, fn)}
              onError={setError}
              onSeek={onSeek}
              onEnter={() => add(b.id, { type: "text", text: "" })}
              onEmptyBack={() => {
                const prev = blocks[i - 1];
                if (b.type !== "text") return void edit([{ op: "update", id: b.id, patch: { type: "text" } }]);
                if (blocks.length > 1 && edit([{ op: "remove", id: b.id }]) && prev) focusOn(prev.id);
              }}
              onSlash={(text) => {
                if (text === null) return setSlash((s) => (s?.id === b.id ? null : s));
                if (text.startsWith("/") && !/\s/.test(text)) return setSlash({ id: b.id, query: text.slice(1) });
                if (slash?.id === b.id && slash.plus && !/\s/.test(text)) return setSlash({ ...slash, query: text });
                setSlash((s) => (s?.id === b.id ? null : s));
              }}
            />
            {!compact && matchView && headingParts.has(b.id) && (() => {
              const part = headingParts.get(b.id)!;
              return (
                <div className="page-heading-match" data-part-id={part.id}>
                  <div className="page-part-bar">
                    <TimePill part={part} matchView={matchView} />
                  </div>
                  {matchView.mode === "filmed" && part.source && part.diff.length > 0 && (
                    <div className="page-heading-diff">
                      <DiffText diff={part.diff} />
                    </div>
                  )}
                  <PartFlags part={part} matchView={matchView} />
                </div>
              );
            })()}
            {!compact && partForBlock?.(b)}
            {slash?.id === b.id && (
              <SlashMenu
                materials={!!mats && !compact}
                query={slash.query}
                onPick={(t) => void choose(b, t)}
                onClose={() => {
                  // A line made by + and left empty goes away with its menu.
                  if (slash.plus && !b.text) edit([{ op: "remove", id: b.id }]);
                  setSlash(null);
                }}
              />
            )}
          </div>
        </div>
      ))}
      <button className="page-add-end" onClick={() => (empty ? add(undefined, { type: "text", text: "" }) : add(blocks.at(-1)!.id, { type: "text", text: "" }, true))}>
        {empty ? emptyLabel ?? "Type / for blocks" : compact ? "+ Add" : "+ Add a block"}
      </button>
      {empty && !compact && starters && (
        <div className="page-starters">
          {([["script", "Script", "Numbered lines, hook first"], ["scenes", "Scene board", "Spoken, on screen, layout"], ["shots", "Shot list", "Checklist of shots to get"]] as const).map(([k, title, hint]) => (
            <button key={k} onClick={() => edit(starter(k))}>
              <strong>{title}</strong>
              <small>{hint}</small>
            </button>
          ))}
        </div>
      )}
      {empty && emptyHint}
      {picker && mats && (
        <MaterialPicker projectId={projectId} view={mats.view} onClose={() => setPicker(null)}
          onPick={(m) => placeAt(picker, m)} onRecord={() => mats.record(picker)} />
      )}
    </div>
    </PickContext.Provider>
  );
}

/** Shown above the page when two people changed the same block. Nothing is dropped without asking. */
export function PageNotices({ doc }: { doc: { conflict: unknown; resolve: (k: "mine" | "theirs") => void; error: string; setError: (s: string) => void } }) {
  return (
    <>
      {doc.conflict && (
        <div className="home-error page-conflict" role="alert">
          <span>Someone else changed the same part of this page while you were typing.</span>
          <button onClick={() => doc.resolve("mine")}>Keep mine</button>
          <button onClick={() => doc.resolve("theirs")} title="Your version is copied to the clipboard first">Use theirs</button>
        </div>
      )}
      {doc.error && (
        <div className="home-error" role="alert">
          {doc.error}
          <button onClick={() => doc.setError("")}>Dismiss</button>
        </div>
      )}
    </>
  );
}

/** The editor's Page panel: Parts view (when the project has parts) or the whole Page, compact, beside the canvas. */
export function PagePanel({
  projectId,
  onOpenFull,
  onSeek,
  project,
  partsFile,
  time = 0,
}: {
  projectId: string;
  onOpenFull: () => void;
  onSeek?: (timeUs: number) => void;
  project?: Project;
  partsFile?: PartsFile;
  time?: number;
}) {
  const doc = usePage(projectId);
  const hasParts = Boolean(project && partsFile && partsFile.parts.length > 0);
  const [mode, setMode] = useState<"parts" | "whole">("parts");
  const showParts = hasParts && mode === "parts";
  return (
    <Panel title="Page" actions={<button className="page-open-full" onClick={onOpenFull} title="Open the Page tab">Open full ↗</button>}>
      <div className="inspector-content page-panel pc-block">
        {hasParts && (
          <div className="pc-row pc-choice page-panel-switch">
            <div className="choice-tabs" role="group" aria-label="Page view">
              <button type="button" aria-pressed={mode === "parts"} onClick={() => setMode("parts")}>Parts</button>
              <button type="button" aria-pressed={mode === "whole"} onClick={() => setMode("whole")}>Whole page</button>
            </div>
          </div>
        )}
        {showParts ? (
          <PagePartsView project={project!} page={doc.page} partsFile={partsFile!} time={time} onJump={onSeek ?? (() => {})} />
        ) : (
          <>
            <PageNotices doc={doc} />
            <PageEditor doc={doc} compact onSeek={onSeek} emptyHint={<p className="home-muted page-agent-hint">Notes, script and references for this video. Open full for starters.</p>} />
          </>
        )}
      </div>
    </Panel>
  );
}
