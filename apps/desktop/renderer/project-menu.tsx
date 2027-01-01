import { words } from "../../../packages/project-core/platform-words";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDialogFocus } from "./dialog-focus";
import "./project-menu.css";

/** One stroke icon set for project actions (1.8 stroke, drawn at 15 px). */
export function ActionIcon({ name, size = 15 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    share: <><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1q0-5 7-5t7 5v1M19 7v6M16 10h6"/></>,
    pencil: <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />,
    folder: <path d="M3 7V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
    archive: <><rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" /></>,
    trash: <path d="M4 7h16M9 7V4.8c0-.4.4-.8.8-.8h4.4c.4 0 .8.4.8.8V7M6.5 7l.9 12.2c.1.9.8 1.8 1.8 1.8h5.6c1 0 1.7-.9 1.8-1.8L17.5 7M10 11v6M14 11v6" />,
    unarchive: <path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6M4 4v4.6h4.6" />,
    more: <><circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none" /></>,
    chevron: <path d="m7 10 5 5 5-5" />,
    close: <path d="M6 6l12 12M18 6 6 18" />,
    stage: <><circle cx="12" cy="12" r="3.5" /><circle cx="12" cy="12" r="8.5" /></>,
    "move-folder": <><path d="M3 7V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /><path d="M10 13.5h5M13 11l2.5 2.5L13 16" /></>,
  };
  return (
    <svg className="action-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export type MenuProject = { id: string; revision?: number; name: string; stage?: string; blocked?: string; unavailable?: string; missingFolder?: boolean };
export type MenuAnchor = { rect: DOMRect; align: "left" | "right" } | { x: number; y: number };

/** The floating menu every project and folder menu uses: opens under what was clicked, closes on a click outside, Esc or blur. */
export function MenuShell({ label, anchor, onClose, children }: { label: string; anchor: MenuAnchor; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const menu = ref.current!;
    const { width, height } = menu.getBoundingClientRect();
    let left: number, top: number;
    if ("rect" in anchor) {
      left = anchor.align === "right" ? anchor.rect.right - width : anchor.rect.left;
      top = anchor.rect.bottom + 4;
      if (top + height > window.innerHeight - 8) top = Math.max(8, anchor.rect.top - height - 4);
    } else {
      left = anchor.x;
      top = anchor.y;
      if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
    }
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    setPlace({ left, top });
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      // The button that opened the menu toggles it itself.
      if ((e.target as Element).closest?.('[aria-haspopup="menu"][aria-expanded="true"]')) return;
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("mousedown", outside, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", outside, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      className="project-menu"
      role="menu"
      aria-label={label}
      style={place}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * The project menu: Rename, Show in Finder, Archive (or Unarchive) and Move to Trash. Used by the
 * Home card ⋯, right-click, the sidebar row ⋯ and the top-bar name. Opens under what was clicked.
 */
export function ProjectMenu({
  project, anchor, busy, send, onClose, onRename, onTrash, extra,
}: {
  project: MenuProject;
  anchor: MenuAnchor;
  busy?: boolean;
  send: (m: string, a?: any) => Promise<any>;
  onClose: () => void;
  onRename: () => void;
  /** Called once the user confirmed; the caller leaves the project if it is open, then trashes it. */
  onTrash: () => void;
  extra?: React.ReactNode;
}) {
  const archived = project.stage === "Archived";
  const off = busy || !!project.unavailable;
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <MenuShell label={`${project.name} options`} anchor={anchor} onClose={onClose}>
      {project.missingFolder ? extra : (<>
      {archived ? (
        <button role="menuitem" disabled={off} onClick={act(() => void send("projectAction", { type: "unarchive", id: project.id }))}>
          <ActionIcon name="unarchive" /><span>Unarchive</span>
        </button>
      ) : (
        <button role="menuitem" disabled={off} onClick={act(onRename)}>
          <ActionIcon name="pencil" /><span>Rename</span>
        </button>
      )}
      <button role="menuitem" disabled={busy} onClick={act(() => void send("projectAction", { type: "reveal", id: project.id }))}>
        <ActionIcon name="folder" /><span>Show in {words.files}</span>
      </button>
      {!archived && <button role="menuitem" disabled={off} onClick={act(()=>{window.dispatchEvent(new CustomEvent("namicut-share",{detail:{id:project.id,name:project.name}}))})}>
        <ActionIcon name="share"/><span>Share with agents</span>
      </button>}
      {extra}
      <hr />
      {!archived && (
        <button role="menuitem" disabled={off} onClick={act(() => void send("projectAction", { type: "archive", id: project.id }))}>
          <ActionIcon name="archive" /><span>Archive</span>
        </button>
      )}
      <span className="project-menu-tip" title={project.blocked || undefined}>
        <button role="menuitem" className="danger" disabled={off || !!project.blocked} onClick={act(onTrash)}>
          <ActionIcon name="trash" /><span>Move to {words.trash}…</span>
        </button>
      </span>
      </>)}
    </MenuShell>
  );
}

/** A row that opens more rows beside the menu (Change stage ▸, Move to folder ▸). */
export function SubmenuItem({ icon, label, disabled, children }: { icon: string; label: string; disabled?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const item = useRef<HTMLButtonElement>(null), sub = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!open) return;
    const r = item.current!.getBoundingClientRect(), m = sub.current!.getBoundingClientRect();
    // Beside the menu (5 px past its edge), flipped left when there is no room; top row lines up with this row.
    const left = r.right + 9 + m.width <= window.innerWidth - 8 ? r.right + 9 : Math.max(8, r.left - m.width - 9);
    const top = Math.max(8, Math.min(r.top - 5, window.innerHeight - m.height - 8));
    setPlace({ left, top });
  }, [open]);
  return (
    <div className="stage-menu-item" onMouseEnter={() => !disabled && setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button ref={item} role="menuitem" aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); setOpen(true); requestAnimationFrame(() => sub.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()); } }}>
        <ActionIcon name={icon} /><span>{label}</span>
        <svg className="stage-menu-arrow" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 3 3 3-3 3" /></svg>
      </button>
      {open && (
        <div ref={sub} className="project-menu stage-submenu" role="menu" aria-label={label} style={place}
          onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); setOpen(false); item.current?.focus(); } }}>
          {children}
        </div>
      )}
    </div>
  );
}

/** "Move to Trash?" Never deletes for good: the folder goes to the Mac's Trash. */
export function TrashDialog({ name, onCancel, onConfirm }: { name: string; onCancel: () => void; onConfirm: (bin:boolean) => Promise<void> }) {
  const dialog = useRef<HTMLElement>(null);
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState("");
  const bin = failure.startsWith("Trash unavailable.");
  const retry = !!failure && !bin;
  useDialogFocus(dialog, true);
  return (
    <div className="modal-backdrop trash-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !working) onCancel(); }}>
      <section ref={dialog} className="modal trash-dialog" role="alertdialog" aria-modal="true" aria-labelledby="trash-title"
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" && !working) onCancel(); }}>
        <h2 id="trash-title">Move “{name}” to {bin ? "NamiCut Bin" : words.trash}?</h2>
        {retry && <p role="alert">{failure}</p>}
        {bin ? <>
          <p role="alert">{failure}</p>
          <p>NamiCut Bin hides this project from your workspace. Files stay on the drive and still use storage. Restore from Bin on Home.</p>
        </> : !retry && <p>Move the project folder, recordings and exports to the {words.trash === "Trash" ? "system Trash" : words.trash}.</p>}
        <div className="trash-actions">
          <button disabled={working} onClick={onCancel}>Cancel</button>
          <button className="danger" disabled={working} onClick={async () => {
            setWorking(true);
            try { await onConfirm(bin); }
            catch (e) { setFailure(String((e as Error).message || e).replace(/^Error invoking remote method .*?: Error: /,"")); }
            finally { setWorking(false); }
          }}>{bin ? "Move to NamiCut Bin" : `Move to ${words.trash}`}</button>
        </div>
      </section>
    </div>
  );
}
