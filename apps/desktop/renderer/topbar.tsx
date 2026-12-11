import React, { useRef, useState } from "react";
import { ActionIcon, ProjectMenu, type MenuProject } from "./project-menu";
import "./topbar.css";

/** The macOS window buttons sit inside this pill (main.ts moves them there); one icon button follows. */
export function WindowPill({ fullScreen, children }: { fullScreen: boolean; children: React.ReactNode }) {
  return (
    <div className={`window-pill ${fullScreen ? "full-screen" : ""}`}>
      {!fullScreen && <span className="window-lights" aria-hidden="true" />}
      {!fullScreen && <i className="window-pill-divider" aria-hidden="true" />}
      {children}
    </div>
  );
}

export function PillIcon({ name }: { name: "sidebar" | "back" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "sidebar" ? (
        <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>
      ) : (
        <path d="m14.5 6-6 6 6 6" />
      )}
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <img src="./brand-mark.svg" alt="" />
      <span>NamiCut</span>
    </div>
  );
}

/**
 * The project name in the top bar: one button (name + ⌄) that opens the project menu. Rename edits
 * the name in place. A long name ends in "…"; hovering shows all of it.
 */
export function TopbarName({
  project, busy, send, onRename, onTrash,
}: {
  project: MenuProject;
  busy: boolean;
  send: (m: string, a?: any) => Promise<any>;
  onRename: (name: string) => void;
  onTrash: () => void;
}) {
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const [editing, setEditing] = useState(false);
  // Enter saves and Esc cancels directly (not through blur, which an unfocused window never sends).
  const finished = useRef(false);
  const finish = (value: string | null) => {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);
    const next = value?.trim();
    if (next && next !== project.name) onRename(next);
  };
  if (editing && !busy)
    return (
      <input className="tb-name-input" aria-label="Project name" autoFocus maxLength={120}
        defaultValue={project.name} onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(e.currentTarget.value);
          if (e.key === "Escape") finish(null);
        }}
        onBlur={(e) => finish(e.currentTarget.value)} />
    );
  return (
    <>
      <button className={`tb-name ${menu ? "on" : ""}`} title={project.name} aria-haspopup="menu"
        aria-expanded={!!menu} aria-label={`${project.name}, project menu`}
        onClick={(e) => setMenu(menu ? null : e.currentTarget.getBoundingClientRect())}>
        <span>{project.name}</span>
        <ActionIcon name="chevron" size={14} />
      </button>
      {menu && (
        <ProjectMenu project={project} anchor={{ rect: menu, align: "left" }} busy={busy} send={send}
          onClose={() => setMenu(null)} onRename={() => { finished.current = false; setEditing(true); }} onTrash={onTrash} />
      )}
    </>
  );
}
