import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  applyPageOps, mergePage, blockText, starter,
  type Block, type BlockType, type Page, type PageOp,
} from "../../../packages/project-core/page";
import "./page.css";
import { Panel } from "./panel-controls";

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

/** One project's document, saved about half a second after the last change. */
export function useSaved<T extends { version: number }, Op>(projectId: string, kind: DocKind<T, Op>) {
  const [doc, setDoc] = useState<T | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "unsaved">("saved");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<T | null>(null);
  const local = useRef<T | null>(null), base = useRef<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), busy = useRef(false), seen = useRef(0);
  const project = useRef(projectId);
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

  function schedule(ms = 500) {
    clearTimeout(timer.current);
    setStatus("unsaved");
    timer.current = setTimeout(() => void save(), ms);
  }

  useEffect(() => {
    project.current = projectId;
    put(null); base.current = null; setConflict(null); setError(""); setStatus("saved"); seen.current = 0;
    let live = true;
    kind.read(projectId).then((p) => {
      if (!live) return;
      base.current = p; seen.current = p.version; put(p);
    }).catch((e) => live && setError(String(e)));
    const off = window.nami.subscribe((e: any) => {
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

  /** Applies the user's edits locally and schedules a save. Returns false if an edit was refused. */
  function edit(ops: Op[]) {
    if (!local.current) return false;
    try {
      put(kind.apply(local.current, ops));
      setError("");
      schedule();
      return true;
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      return false;
    }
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
  return { doc, status, error, setError, conflict, resolve, edit, replace, projectId };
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
export type BlocksDoc = { page: Page | null; edit: (ops: PageOp[]) => boolean; projectId: string; setError: (s: string) => void };

/* ---------- Small pieces ---------- */

const MENU: { group: string; type: BlockType; label: string; hint: string; icon: string; extra?: Partial<Block> }[] = [
  { group: "Basic", type: "text", label: "Text", hint: "Plain writing", icon: "T" },
  { group: "Basic", type: "heading", label: "Heading", hint: "Section title", icon: "H" },
  { group: "Basic", type: "list", label: "List", hint: "Bullets or numbers", icon: "≡" },
  { group: "Basic", type: "checklist", label: "Checklist", hint: "Things to do", icon: "☑" },
  { group: "Basic", type: "toggle", label: "Toggle", hint: "Hide details inside", icon: "›" },
  { group: "Basic", type: "callout", label: "Callout", hint: "Make it stand out", icon: "!" },
  { group: "Structure", type: "table", label: "Table", hint: "Rows and columns", icon: "▦" },
  { group: "Structure", type: "divider", label: "Divider", hint: "A line between parts", icon: "—" },
  { group: "Media", type: "image", label: "Image", hint: "NamiCut keeps a copy", icon: "▣" },
  { group: "Media", type: "video", label: "Video or clip", hint: "A file, kept in the project", icon: "▶" },
  { group: "Media", type: "file", label: "File", hint: "PDF, audio, anything", icon: "⎙" },
  { group: "Media", type: "link", label: "Link", hint: "A web address", icon: "↗" },
];
const TURN_INTO: BlockType[] = ["text", "heading", "list", "checklist", "toggle", "callout"];
const label = (t: BlockType) => MENU.find((m) => m.type === t)!.label;

function mediaURL(projectId: string, path: string) {
  if (path.startsWith("asset:")) return `nami-media://asset/${encodeURIComponent(path.slice(6))}`;
  if (path.startsWith("export:")) return `nami-media://export/${encodeURIComponent(path.slice(7))}`;
  return `nami-media://page/${projectId}/${encodeURIComponent(path.slice("page-files/".length))}`;
}
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});

/** Light markdown: **bold**, *italic*, [text](https://…) and bare links. */
function Inline({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s]+)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = out.length;
    if (m[1]) out.push(<strong key={k}>{m[1]}</strong>);
    else if (m[2]) out.push(<em key={k}>{m[2]}</em>);
    else {
      const url = m[4] || m[5];
      out.push(<a key={k} href={url} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openLink(url); }}>{m[3] || url}</a>);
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
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = el.scrollHeight + "px";
  }, [props.value]);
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

function SlashMenu({ query, onPick, onClose }: { query: string; onPick: (t: BlockType) => void; onClose: () => void }) {
  const items = MENU.filter((m) => !query || m.label.toLowerCase().includes(query.toLowerCase()) || m.type.startsWith(query.toLowerCase()));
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
            <span><strong>{m.label}</strong><small>{m.hint}</small></span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

/* ---------- The ⋮⋮ block menu ---------- */

type Action =
  | "dup" | "up" | "down" | "delete" | "link"
  | "numbers" | "header" | "row" | "col" | "-row" | "-col"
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
          {item("row", "Add row", "", rows < 50)}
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
      {item("dup", "Duplicate", "⌘D")}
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

type BlockProps = {
  block: Block;
  projectId: string;
  focus: number;
  edit: (patch: Partial<Block>) => void;
  /** Enter at the end of a text block: a new text block below. */
  onEnter: () => void;
  /** Backspace in an empty block. */
  onEmptyBack: () => void;
  /** The text as typed, so the editor can open or filter the / menu. */
  onSlash: (text: string | null) => void;
  compact?: boolean;
};

function TextBlock({ block, focus, edit, onEnter, onEmptyBack, onSlash, compact }: BlockProps) {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState(0);
  useEffect(() => { if (focus) { setEditing(true); setKey(focus); } }, [focus]);
  const text = block.text || "";
  const cls = block.type === "heading" ? `page-h${block.level}` : "";
  const hint = block.type === "heading" ? "Heading" : compact ? "Type here" : "Type / for blocks";
  if (!editing)
    return (
      <div className={`page-text ${cls} ${text ? "" : "page-placeholder"}`} onClick={(e) => { if ((e.target as HTMLElement).tagName !== "A") { setEditing(true); setKey(Date.now()); } }}>
        {text ? text.split("\n").map((line, i) => <p key={i}>{line ? <Inline text={line} /> : <br />}</p>) : hint}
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

function Items({ block, edit, onEmptyBack, focus }: BlockProps) {
  const check = block.type === "checklist";
  const rows: string[] = check ? block.checks!.map((c) => c.text) : block.items!;
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const [want, setWant] = useState<number | null>(null);
  useEffect(() => { if (focus) setWant(rows.length - 1); }, [focus]);
  useEffect(() => {
    if (want === null) return;
    const el = refs.current[want];
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    setWant(null);
  }, [want, rows.length]);
  const doneList = check ? block.checks!.map((c) => c.done) : [];
  const set = (next: string[], done?: boolean[]) =>
    edit(check ? { checks: next.map((text, i) => ({ text, done: done ? done[i] : block.checks![i]?.done ?? false })) } : { items: next });
  return (
    <div className={check ? "page-checklist" : block.ordered ? "page-list ordered" : "page-list"}>
      {rows.map((v, i) => (
        <div className={`page-item ${check && doneList[i] ? "done" : ""}`} key={i}>
          {check ? (
            <input type="checkbox" aria-label="Done" checked={doneList[i]} onChange={(e) => set(rows, doneList.map((d, n) => (n === i ? e.target.checked : d)))} />
          ) : (
            <span className="page-bullet">{block.ordered ? `${i + 1}.` : "•"}</span>
          )}
          <Grow
            className="page-input page-item-text"
            inputRef={(el) => { refs.current[i] = el; }}
            value={v}
            maxLength={2000}
            placeholder={check ? "To do" : "List item"}
            aria-label={check ? "Checklist item" : "List item"}
            onChange={(e) => set(rows.map((r, n) => (n === i ? e.target.value.replace(/\n/g, " ") : r)))}
            onKeyDown={(e) => {
              const el = e.currentTarget;
              if (e.key === "Enter") {
                e.preventDefault();
                if (rows.length >= 500) return;
                set([...rows.slice(0, i + 1), "", ...rows.slice(i + 1)], check ? [...doneList.slice(0, i + 1), false, ...doneList.slice(i + 1)] : undefined);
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
        </div>
      ))}
    </div>
  );
}

/** A column is narrow when every cell is a short label like "#" or "12". */
const narrowColumns = (rows: string[][]) => rows[0].map((_, c) => rows.every((r) => r[c].trim().length <= 3));

function Table({ block, edit, focus, compact }: BlockProps) {
  const rows = block.rows!;
  const cols = rows[0].length;
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focus) wrap.current?.querySelector("textarea")?.focus(); }, [focus]);
  const set = (r: number, c: number, v: string) => edit({ rows: rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const addRow = () => rows.length < 50 && edit({ rows: [...rows, Array(cols).fill("")] });
  const narrow = narrowColumns(rows);
  if (compact) {
    // Beside the canvas there's no room for columns: each row is a line, the other cells sit under it.
    const head = block.header ? rows[0] : null;
    const body = rows.map((row, r) => ({ row, r })).filter(({ r }) => !(block.header && r === 0));
    const num = narrow[0] ? 0 : -1;
    const main = (row: string[]) => row.findIndex((_: string, c: number) => c !== num);
    return (
      <div className="page-crows" ref={wrap}>
        {body.map(({ row, r }) => (
          <div className="page-crow" key={r}>
            {num === 0 && <span className="page-crow-num">{row[0] || "·"}</span>}
            <div className="page-crow-cells">
              {row.map((cell, c) => c === num ? null : (
                <Grow key={c} className={`page-input ${c === main(row) ? "page-crow-main" : "page-crow-more"} ${cell ? "" : "empty"}`}
                  value={cell} maxLength={2000} placeholder={head?.[c] || `Column ${c + 1}`} aria-label={head?.[c] || `Column ${c + 1}`}
                  onChange={(e) => set(r, c, e.target.value.replace(/\n/g, " "))} />
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="page-table-wrap" ref={wrap}>
      <table className="page-table">
        <colgroup>{narrow.map((n, c) => <col key={c} style={n ? { width: 52 } : undefined} />)}</colgroup>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={r === 0 && block.header ? "head" : ""}>
              {row.map((cell, c) => (
                <td key={c}>
                  <Grow
                    className="page-input page-cell"
                    value={cell}
                    maxLength={2000}
                    aria-label={`Row ${r + 1}, column ${c + 1}`}
                    onChange={(e) => set(r, c, e.target.value.replace(/\n/g, " "))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                      // Tab on the last cell adds a row, like Notion.
                      if (e.key === "Tab" && !e.shiftKey && r === rows.length - 1 && c === cols - 1 && rows.length < 50) {
                        e.preventDefault();
                        addRow();
                        setTimeout(() => wrap.current?.querySelector<HTMLTextAreaElement>("tr:last-child textarea")?.focus());
                      }
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <button className="page-table-add page-table-add-row" title="Add a row" aria-label="Add a row" disabled={rows.length >= 50} onClick={addRow}>+</button>
      <button className="page-table-add page-table-add-col" title="Add a column" aria-label="Add a column" disabled={cols >= 10}
        onClick={() => edit({ rows: rows.map((r) => [...r, ""]) })}>+</button>
    </div>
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
  const src = mediaURL(projectId, block.path!);
  const name = block.name || block.path!.split("/").at(-1)!.replace(/^(asset|export):/, "");
  const [failed, setFailed] = useState(false);
  return (
    <figure className={`page-media page-${block.type}`}>
      {block.type === "image" && !failed && (
        <img src={src} alt={block.caption || name} className={compact ? "thumb" : ""} onClick={() => compact && setBig(true)} onError={() => setFailed(true)} />
      )}
      {block.type === "video" && !failed && <video src={src} controls preload="metadata" onError={() => setFailed(true)} />}
      {(block.type === "file" || failed) && (
        <button className="page-chip" title={block.path} onClick={() => block.path!.startsWith("page-files/") && void window.nami.call("fileAction", { path: block.path }).catch(() => {})}>
          <span>{block.type === "video" ? "▶" : block.type === "image" ? "▣" : "⎙"}</span>{name}{failed && " (missing)"}
        </button>
      )}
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

export function PageEditor({ doc, compact = false, emptyHint, extraMenu, badge, starters = true }: {
  doc: BlocksDoc;
  compact?: boolean;
  emptyHint?: React.ReactNode;
  /** Extra block-menu items, e.g. "Move to Publish" or "Send to: YouTube". */
  extraMenu?: (b: Block) => MenuItem[];
  /** Something to show on the block, e.g. which apps a More block is for. */
  badge?: (b: Block) => React.ReactNode;
  starters?: boolean;
}) {
  const { page, edit, projectId, setError } = doc;
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  // The / menu: typed as "/…", or opened by a + button (then the whole text filters it).
  const [slash, setSlash] = useState<{ id: string; query: string; plus?: boolean } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);
  if (!page) return <div className="page-loading">Loading the page…</div>;
  const blocks = page.blocks;
  const focusOn = (id: string) => setFocus({ id, n: Date.now() });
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
  async function choose(b: Block, type: BlockType) {
    setSlash(null);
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
    if (a === "dup") { const { id: _i, by: _b, agent: _a, editedBy: _e, updatedAt: _u, ...rest } = b; add(b.id, rest); }
    else if (a === "up") edit([{ op: "move", id: b.id, after: i > 1 ? blocks[i - 2].id : null }]);
    else if (a === "down") edit([{ op: "move", id: b.id, after: blocks[i + 1].id }]);
    else if (a === "delete") edit([{ op: "remove", id: b.id }]);
    else if (a === "numbers") patch({ ordered: !b.ordered });
    else if (a === "header") patch({ header: !b.header });
    else if (a === "row") patch({ rows: [...rows, Array(rows[0].length).fill("")] });
    else if (a === "col") patch({ rows: rows.map((r) => [...r, ""]) });
    else if (a === "-row") patch({ rows: rows.slice(0, -1) });
    else if (a === "-col") patch({ rows: rows.map((r) => r.slice(0, -1)) });
    else if (a === "link") {
      const words = blockText(b).split("\n")[0].slice(0, 60);
      void navigator.clipboard?.writeText(`NamiCut Page block ${b.id}${words ? ` (“${words}”)` : ""} in project ${projectId}`);
    } else patch({ type: a });
  }
  async function dropFiles(files: FileList, after: string | null | undefined) {
    for (const file of Array.from(files).slice(0, 20)) {
      try {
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
  const cls = (b: Block) => `page-block page-block-${b.type}${b.type === "heading" ? ` page-block-h${b.level}` : ""}`;
  return (
    <div
      className={`page-editor ${compact ? "page-compact" : ""} ${dropping ? "dropping" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDropping(false); }}
      onDrop={(e) => {
        setDropping(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void dropFiles(e.dataTransfer.files, drag?.over ?? blocks.at(-1)?.id);
      }}
    >
      {blocks.map((b, i) => (
        <div
          key={b.id}
          className={`${cls(b)} ${drag?.over === b.id ? (drag.after ? "drop-after" : "drop-before") : ""} ${menu === b.id ? "menu-open" : ""}`}
          data-block-id={b.id}
          onDragOver={(e) => {
            if (!drag) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            setDrag({ ...drag, over: b.id, after: e.clientY > r.top + r.height / 2 });
          }}
          onDrop={(e) => {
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
          <div className="page-body" onKeyDown={(e) => { if (e.metaKey && e.key.toLowerCase() === "d") { e.preventDefault(); blockAction(b, "dup"); } }}>
            <Body
              block={b}
              projectId={projectId}
              compact={compact}
              focus={focus?.id === b.id ? focus.n : 0}
              edit={(patch) => edit([{ op: "update", id: b.id, patch }])}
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
            {slash?.id === b.id && (
              <SlashMenu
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
        {empty ? "Type / for blocks" : compact ? "+ Add" : "+ Add a block"}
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
    </div>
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

/** The editor's Page panel: the same page, compact, beside the canvas. */
export function PagePanel({ projectId, onOpenFull }: { projectId: string; onOpenFull: () => void }) {
  const doc = usePage(projectId);
  return (
    <Panel title="Page" actions={<button className="page-open-full" onClick={onOpenFull} title="Open the Page tab">Open full ↗</button>}>
      <div className="inspector-content page-panel pc-block">
        <PageNotices doc={doc} />
        <PageEditor doc={doc} compact emptyHint={<p className="home-muted page-agent-hint">Notes, script and references for this video. Open full for starters.</p>} />
      </div>
    </Panel>
  );
}
