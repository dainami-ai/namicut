import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  applyPageOps, mergePage, blockText, starter,
  type Block, type BlockType, type Page, type PageOp,
} from "../../../packages/project-core/page";
import "./page.css";

/* ---------- The page document: load, autosave, and merge when someone else saved ---------- */

export type PageDoc = ReturnType<typeof usePage>;
const same = (a: Page, b: Page) => JSON.stringify([a.madeFor, a.blocks]) === JSON.stringify([b.madeFor, b.blocks]);

/** One project's page, saved about half a second after the last change. */
export function usePage(projectId: string) {
  const [page, setPage] = useState<Page | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "unsaved">("saved");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<Page | null>(null);
  const local = useRef<Page | null>(null), base = useRef<Page | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined), busy = useRef(false), seen = useRef(0);
  const project = useRef(projectId);
  const put = (p: Page | null) => { local.current = p; setPage(p); };
  const dirty = () => !!local.current && !!base.current && !same(local.current, base.current);

  const sync = useCallback(async () => {
    if (busy.current) return;
    const id = project.current;
    const remote: Page = await window.nami.call("page", { projectId: id });
    if (project.current !== id || !local.current || !base.current) return;
    seen.current = Math.max(seen.current, remote.version);
    if (remote.version === base.current.version) return;
    if (!dirty()) { base.current = remote; put(remote); setStatus("saved"); return; }
    const merged = mergePage(base.current, local.current, remote);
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
      const saved: Page = await window.nami.call("pageSave", {
        projectId: id, version: base.current.version, madeFor: sent.madeFor, blocks: sent.blocks,
      });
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
    window.nami.call("page", { projectId }).then((p: Page) => {
      if (!live) return;
      base.current = p; seen.current = p.version; put(p);
    }).catch((e) => live && setError(String(e)));
    const off = window.nami.subscribe((e: any) => {
      if (e.type !== "page" || e.projectId !== project.current) return;
      seen.current = Math.max(seen.current, e.version);
      if (base.current && e.version > base.current.version) void sync().catch((x) => setError(String(x)));
    });
    return () => {
      live = false;
      off();
      // Leaving the page: save what's left right away.
      clearTimeout(timer.current);
      if (dirty() && base.current && local.current)
        void window.nami.call("pageSave", { projectId, version: base.current.version, madeFor: local.current.madeFor, blocks: local.current.blocks }).catch(() => {});
    };
  }, [projectId]);

  /** Applies the user's edits locally and schedules a save. Returns false if an edit was refused. */
  function edit(ops: PageOp[]) {
    if (!local.current) return false;
    try {
      put(applyPageOps(local.current, ops, { by: "user" }));
      setError("");
      schedule();
      return true;
    } catch (e) {
      setError(String(e).replace(/^Error: /, ""));
      return false;
    }
  }
  function resolve(keep: "mine" | "theirs") {
    if (!conflict || !local.current) return;
    if (keep === "theirs") {
      void navigator.clipboard?.writeText(local.current.blocks.map(blockText).join("\n\n")).catch(() => {});
      base.current = conflict; put(conflict);
    } else {
      base.current = conflict;
      put({ ...local.current, version: conflict.version });
      schedule(0);
    }
    setConflict(null);
  }
  return { page, status, error, setError, conflict, resolve, edit, projectId };
}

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
function Grow(props: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { focusKey?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const { focusKey, ...rest } = props;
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
  return <textarea rows={1} ref={ref} spellCheck {...rest} />;
}

/** Closes a popup on outside click or Escape. */
function usePopup(open: boolean, close: () => void) {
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

function BlockMenu({ block, first, last, onClose, run }: {
  block: Block; first: boolean; last: boolean; onClose: () => void;
  run: (a: "dup" | "up" | "down" | "delete" | "link" | BlockType) => void;
}) {
  const [sub, setSub] = useState(false);
  const ref = usePopup(true, onClose);
  const text = TURN_INTO.includes(block.type);
  return (
    <div className="page-popup page-block-menu" ref={ref} role="menu">
      {text && (
        <div className="page-menu-sub" onMouseEnter={() => setSub(true)} onMouseLeave={() => setSub(false)}>
          <button role="menuitem" onClick={() => setSub((v) => !v)}>Turn into <span className="page-menu-key">›</span></button>
          {sub && (
            <div className="page-popup page-turn-into" role="menu">
              {TURN_INTO.map((t) => (
                <button role="menuitemradio" aria-checked={t === block.type} key={t} onClick={() => run(t)}>
                  {label(t)}{t === block.type && <span className="page-menu-key">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <button role="menuitem" onClick={() => run("dup")}>Duplicate <span className="page-menu-key">⌘D</span></button>
      {!first && <button role="menuitem" onClick={() => run("up")}>Move up</button>}
      {!last && <button role="menuitem" onClick={() => run("down")}>Move down</button>}
      <button role="menuitem" onClick={() => run("link")}>Copy link to block</button>
      <hr />
      <button role="menuitem" className="danger" onClick={() => run("delete")}>Delete <span className="page-menu-key">⌫</span></button>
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
  onEnter: (rest?: string) => void;
  /** Backspace in an empty block. */
  onEmptyBack: () => void;
  onSlash: (query: string | null) => void;
  compact?: boolean;
};

function TextBlock({ block, focus, edit, onEnter, onEmptyBack, onSlash, compact }: BlockProps) {
  const [editing, setEditing] = useState(false);
  const [key, setKey] = useState(0);
  useEffect(() => { if (focus) { setEditing(true); setKey(focus); } }, [focus]);
  const text = block.text || "";
  const cls = block.type === "heading" ? `page-h${block.level}` : "";
  if (!editing)
    return (
      <div className={`page-text ${cls} ${text ? "" : "page-placeholder"}`} onClick={(e) => { if ((e.target as HTMLElement).tagName !== "A") { setEditing(true); setKey(Date.now()); } }}>
        {text ? text.split("\n").map((line, i) => <p key={i}>{line ? <Inline text={line} /> : <br />}</p>) : block.type === "heading" ? "Heading" : compact ? "Type here" : "Type / for blocks"}
      </div>
    );
  return (
    <Grow
      className={`page-text page-input ${cls}`}
      focusKey={key}
      value={text}
      maxLength={20000}
      placeholder={block.type === "heading" ? "Heading" : "Type / for blocks"}
      onBlur={() => { setEditing(false); onSlash(null); }}
      onChange={(e) => {
        const v = e.target.value;
        edit({ text: block.type === "heading" ? v.replace(/\n/g, " ") : v });
        onSlash(v.startsWith("/") && !v.includes(" ") && !v.includes("\n") ? v.slice(1) : null);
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
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const [want, setWant] = useState<number | null>(null);
  useEffect(() => { if (focus) setWant(rows.length - 1); }, [focus]);
  useEffect(() => { if (want !== null) { refs.current[want]?.focus(); setWant(null); } }, [want, rows.length]);
  const set = (next: string[], done?: boolean[]) =>
    edit(check ? { checks: next.map((text, i) => ({ text, done: done ? done[i] : block.checks![i]?.done ?? false })) } : { items: next });
  const doneList = check ? block.checks!.map((c) => c.done) : [];
  return (
    <div className={check ? "page-checklist" : block.ordered ? "page-list ordered" : "page-list"}>
      {rows.map((v, i) => (
        <div className={`page-item ${check && doneList[i] ? "done" : ""}`} key={i}>
          {check ? (
            <input type="checkbox" aria-label="Done" checked={doneList[i]} onChange={(e) => set(rows, doneList.map((d, n) => (n === i ? e.target.checked : d)))} />
          ) : (
            <span className="page-bullet">{block.ordered ? `${i + 1}.` : "•"}</span>
          )}
          <input
            ref={(el) => { refs.current[i] = el; }}
            value={v}
            maxLength={2000}
            placeholder={check ? "To do" : "List item"}
            aria-label={check ? "Checklist item" : "List item"}
            onChange={(e) => set(rows.map((r, n) => (n === i ? e.target.value : r)))}
            onKeyDown={(e) => {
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
              if (e.key === "ArrowUp" && i > 0) { e.preventDefault(); setWant(i - 1); }
              if (e.key === "ArrowDown" && i < rows.length - 1) { e.preventDefault(); setWant(i + 1); }
            }}
          />
        </div>
      ))}
      {block.type === "list" && (
        <button className="page-mini page-list-kind" onClick={() => edit({ ordered: !block.ordered })}>
          {block.ordered ? "1. Numbers" : "• Bullets"}
        </button>
      )}
    </div>
  );
}

function Table({ block, edit, focus }: BlockProps) {
  const rows = block.rows!;
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) first.current?.focus(); }, [focus]);
  const cols = rows[0].length;
  const set = (r: number, c: number, v: string) => edit({ rows: rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  return (
    <div className="page-table-wrap">
      <table className="page-table">
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={r === 0 && block.header ? "head" : ""}>
              {row.map((cell, c) => (
                <td key={c}>
                  <input
                    ref={r === 0 && c === 0 ? first : undefined}
                    value={cell}
                    maxLength={2000}
                    aria-label={`Row ${r + 1}, column ${c + 1}`}
                    onChange={(e) => set(r, c, e.target.value)}
                    onKeyDown={(e) => {
                      // Tab on the last cell adds a row, like Notion.
                      if (e.key === "Tab" && !e.shiftKey && r === rows.length - 1 && c === cols - 1 && rows.length < 50) {
                        e.preventDefault();
                        edit({ rows: [...rows, Array(cols).fill("")] });
                        setTimeout(() => (e.target as HTMLElement).closest("table")?.querySelector<HTMLInputElement>("tr:last-child input")?.focus());
                      }
                    }}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="page-table-tools">
        <button className="page-mini" disabled={rows.length >= 50} onClick={() => edit({ rows: [...rows, Array(cols).fill("")] })}>+ Row</button>
        <button className="page-mini" disabled={cols >= 10} onClick={() => edit({ rows: rows.map((r) => [...r, ""]) })}>+ Column</button>
        <button className="page-mini" disabled={rows.length <= 1} onClick={() => edit({ rows: rows.slice(0, -1) })}>− Row</button>
        <button className="page-mini" disabled={cols <= 1} onClick={() => edit({ rows: rows.map((r) => r.slice(0, -1)) })}>− Column</button>
        <label className="page-mini"><input type="checkbox" checked={!!block.header} onChange={(e) => edit({ header: e.target.checked })} /> Header row</label>
      </div>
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
        <input ref={ref} className={bad ? "bad" : ""} value={url} placeholder="https://…" aria-label="Link address" onChange={(e) => setUrl(e.target.value)} onBlur={commit}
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
  const name = (v?: string) => (!v || v === "user" ? "You" : v);
  const maker = b.by === "user" ? "You" : b.agent || "Agent";
  return b.editedBy ? `${maker} · edited by ${name(b.editedBy)}` : maker;
};

export function PageEditor({ doc, compact = false, emptyHint }: { doc: PageDoc; compact?: boolean; emptyHint?: React.ReactNode }) {
  const { page, edit, projectId, setError } = doc;
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [slash, setSlash] = useState<{ id: string; query: string } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; over?: string; after?: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);
  if (!page) return <div className="page-loading">Loading the page…</div>;
  const blocks = page.blocks;
  const focusOn = (id: string) => setFocus({ id, n: Date.now() });
  const id = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

  function add(after: string | null | undefined, block: Partial<Block> & { type: BlockType }) {
    const nid = id();
    if (edit([{ op: "add", after, block: { ...block, id: nid } }])) focusOn(nid);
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
      // The / was typed in an empty block: the file takes its place.
      edit([{ op: "add", after: b.id, block: { type, path: f.path, name: f.name, caption: "" } }, { op: "remove", id: b.id }]);
      return;
    }
    const fresh: Partial<Block> =
      type === "table" ? { rows: [["", "", ""], ["", "", ""], ["", "", ""]], header: true }
      : type === "list" ? { items: [""] } : type === "checklist" ? { checks: [{ text: "", done: false }] }
      : type === "heading" ? { text: "", level: 2 } : type === "callout" ? { text: "", icon: "💡" }
      : type === "toggle" ? { title: "", text: "" } : type === "link" ? { url: "", title: "" } : { text: "" };
    const nid = id();
    if (edit([{ op: "add", after: b.id, block: { type, id: nid, ...fresh } }, { op: "remove", id: b.id }])) {
      if (type === "divider") add(nid, { type: "text", text: "" });
      else focusOn(nid);
    }
  }
  function blockAction(b: Block, a: "dup" | "up" | "down" | "delete" | "link" | BlockType) {
    setMenu(null);
    const i = blocks.indexOf(b);
    if (a === "dup") { const { id: _i, by: _b, agent: _a, editedBy: _e, updatedAt: _u, ...rest } = b; add(b.id, rest); }
    else if (a === "up") edit([{ op: "move", id: b.id, after: i > 1 ? blocks[i - 2].id : null }]);
    else if (a === "down") edit([{ op: "move", id: b.id, after: blocks[i + 1].id }]);
    else if (a === "delete") edit([{ op: "remove", id: b.id }]);
    else if (a === "link") {
      const words = blockText(b).split("\n")[0].slice(0, 60);
      void navigator.clipboard?.writeText(`NamiCut Page block ${b.id}${words ? ` (“${words}”)` : ""} in project ${projectId}`);
    } else edit([{ op: "update", id: b.id, patch: { type: a } }]);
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
          className={`page-block page-block-${b.type} ${drag?.over === b.id ? (drag.after ? "drop-after" : "drop-before") : ""} ${menu === b.id ? "menu-open" : ""}`}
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
            <button className="page-handle-add" aria-label="Add a block below" title="Add a block below" onClick={() => add(b.id, { type: "text", text: "" })}>+</button>
            <button
              className="page-handle"
              aria-label="Drag to move, click for options"
              title="Drag to move · click for options"
              draggable
              onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", b.id); setDrag({ id: b.id }); }}
              onDragEnd={() => setDrag(null)}
              onClick={() => setMenu(menu === b.id ? null : b.id)}
            >⋮⋮</button>
            {menu === b.id && <BlockMenu block={b} first={i === 0} last={i === blocks.length - 1} onClose={() => setMenu(null)} run={(a) => blockAction(b, a)} />}
          </div>
          {!compact && <span className="page-who">{who(b)}</span>}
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
              onSlash={(q) => setSlash(q === null ? (slash?.id === b.id ? null : slash) : { id: b.id, query: q })}
            />
            {slash?.id === b.id && <SlashMenu query={slash.query} onPick={(t) => void choose(b, t)} onClose={() => setSlash(null)} />}
          </div>
        </div>
      ))}
      <button className="page-add-end" onClick={() => add(blocks.at(-1)?.id, { type: "text", text: "" })}>
        {empty ? "Type / for blocks" : "+ Add a block"}
      </button>
      {empty && !compact && (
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
export function PageNotices({ doc }: { doc: PageDoc }) {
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
    <>
      <div className="panel-heading">
        <h2>PAGE</h2>
        <button className="page-open-full" onClick={onOpenFull} title="Open the Page tab">Open full ↗</button>
      </div>
      <div className="inspector-content page-panel">
        <PageNotices doc={doc} />
        <PageEditor doc={doc} compact emptyHint={<p className="home-muted page-agent-hint">Notes, script and references for this video. Open full for starters.</p>} />
      </div>
    </>
  );
}
