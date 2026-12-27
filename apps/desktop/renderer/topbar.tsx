import React, { useRef, useState } from "react";
import { ActionIcon, ProjectMenu, type MenuProject } from "./project-menu";
import { shortcuts } from "./shortcuts";
import "./topbar.css";

// Windows and Linux draw minimize, maximize and close over the top right corner. Sheets and the top bar keep clear of them.
if (!shortcuts.mac) globalThis.document?.documentElement.classList.add("window-controls-right");

/**
 * Mac: the window buttons sit inside this pill (main.ts moves them there). Elsewhere it starts with the app menu.
 * One icon button follows.
 */
export function WindowPill({ fullScreen, children }: { fullScreen: boolean; children: React.ReactNode }) {
  if (!shortcuts.mac)
    return (
      <div className="window-pill has-menu">
        <button className="pill-button" aria-label="Menu" aria-haspopup="menu" data-tip="Menu"
          onClick={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            void window.nami.call("appMenu", { x: box.left, y: box.bottom + 6 });
          }}>
          <PillIcon name="menu" />
        </button>
        <i className="window-pill-divider" aria-hidden="true" />
        {children}
      </div>
    );
  return (
    <div className={`window-pill ${fullScreen ? "full-screen" : ""}`}>
      {!fullScreen && <span className="window-lights" aria-hidden="true" />}
      {!fullScreen && <i className="window-pill-divider" aria-hidden="true" />}
      {children}
    </div>
  );
}

export function PillIcon({ name }: { name: "sidebar" | "back" | "menu" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "sidebar" ? (
        <><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></>
      ) : name === "menu" ? (
        <path d="M4 7h16M4 12h16M4 17h16" />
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
