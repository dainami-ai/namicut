import { shortcuts } from "./shortcuts";
import { agentOn, type AgentRow } from "./agents-ui";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Splitter } from "./workspace-ui";
import { ProfileAvatar, useLocalProfile, UpdateDot } from "./settings-ui";
import { FolderMenu, MoveToItem } from "./folder-menu";
import { dragProps, useFolderDrop } from "./folder-drag";
import type { Folders } from "./use-folders";
import { StageDot } from "./home-stage";
import { ActionIcon, ProjectMenu, type MenuProject } from "./project-menu";
import { PillIcon, WindowPill } from "./topbar";
import "./navigation-scenes.css";
import "./sidebar.css";

type NavItem = { kind: "project" | "folder"; id: string; name: string };
type Rename = NavItem & { value: string };
export type NavProject = MenuProject & { stage?: string };

function NavIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === "folder" ? (
        <path d="M3 7V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
      ) : name === "folder-plus" ? (
        <><path d="M3 7V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /><path d="M12 11v5M9.5 13.5h5" /></>
      ) : name === "chevron" ? (
        <path d="m9 6 6 6-6 6" />
      ) : name === "compose" ? (
        <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
      ) : name === "search" ? (
        <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>
      ) : name === "library" ? (
        <path d="M4 4v16M9 4v16M14 5l6 14" />
      ) : name === "home" ? (
        <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />
      ) : name === "posts" ? (
        <path d="M21 3 10 14M21 3l-7 18-4-7-7-4Z" />
      ) : name === "record" ? (
        <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" /></>
      ) : name === "import" ? (
        <path d="M12 4v11m-4-4 4 4 4-4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
      ) : name === "page" ? (
        <><path d="M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" /><path d="M9 10h6M9 14h6M9 18h4" /></>
      ) : (
        <><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3Z" /></>
      )}
    </svg>
  );
}

/** "New video ⌘N": three ways to start. Each opens that screen at once (an empty start is dropped later). */
export function NewVideoMenu({ anchor, onPick, onClose }: {
  anchor: DOMRect;
  onPick: (kind: "record" | "import" | "page") => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (e: MouseEvent) => {
      if ((e.target as Element).closest?.('[aria-haspopup="menu"][aria-expanded="true"]')) return;
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("mousedown", outside, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("mousedown", outside, true); window.removeEventListener("keydown", key, true); };
  }, [onClose]);
  const rows = [
    ["record", "record", "New recording", "Screen, camera, or both"],
    ["import", "import", "Import video", "Bring in footage"],
    ["page", "page", "Plan on Page", "Script first, record later"],
  ] as const;
  return createPortal(
    <div ref={ref} className="project-menu new-video-menu" role="menu" aria-label="New video"
      style={{ left: anchor.left, top: anchor.bottom + 4 }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }}>
      <p className="new-video-note">Opens as “Untitled video”. Rename any time.</p>
      {rows.map(([kind, icon, title, hint]) => (
        <button key={kind} role="menuitem" data-new={kind} onClick={() => { onClose(); onPick(kind); }}>
          <i className="new-video-tile"><NavIcon name={icon} /></i>
          <span className="new-video-copy"><strong>{title}</strong><small>{hint}</small></span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

export function ProjectNavigation({
  workspace, projects, folders, agents = [], current, busy, send, onOpen, onNew, onSettings,
  open: shown, overlay, onToggle, withPill, fullScreen, folderId, onFolder, onNewVideoIn, onNewFolderIn, onRemoveFolder, archivedCount, archived, onArchived, onTrash,
  newMenu, setNewMenu, searching, onSearch, homeOn, onHome, libraryOn, onLibrary, postsOn, postsWaiting, onPosts,
}: {
  workspace: string;
  projects: NavProject[];
  folders: Folders;
  agents?: AgentRow[];
  current?: string;
  busy: boolean;
  send: (m: string, a?: any) => Promise<any>;
  onOpen: (id: string) => void;
  /** Starts a new video: record, import or page; inside a folder when one is given. */
  onNew: (kind: "record" | "import" | "page", folderId?: string | null) => void;
  onSettings: () => void;
  open: boolean;
  /** Below 860 px the sidebar opens over the content with a dimmed backdrop. */
  overlay: boolean;
  onToggle: () => void;
  /** Home: the window pill (buttons + sidebar toggle) sits in the sidebar header. */
  withPill: boolean;
  fullScreen: boolean;
  folderId: string | null;
  onFolder: (id: string) => void;
  onNewVideoIn: (folderId: string) => void;
  onNewFolderIn: (folderId: string) => void;
  onRemoveFolder: (folderId: string) => void;
  archivedCount: number;
  archived: boolean;
  onArchived: () => void;
  onTrash: (project: NavProject) => void;
  newMenu: boolean;
  setNewMenu: (v: boolean) => void;
  searching: boolean;
  onSearch: () => void;
  /** Home is showing, or one of its full lists (not a folder, Posts or Archived). */
  homeOn: boolean;
  onHome: () => void;
  libraryOn: boolean;
  onLibrary: () => void;
  postsOn: boolean;
  /** Posts waiting for approval (the count on the Posts item). */
  postsWaiting: number;
  onPosts: () => void;
}) {
  const profileName = useLocalProfile();
  const [width, setWidth] = useState(Math.max(220, Number(localStorage.getItem("projectsWidth")) || 248));
  const { tree } = folders;
  const [adding, setAdding] = useState<{ name: string } | null>(null);
  const folderSaving = useRef(false);
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [rename, setRename] = useState<Rename | null>(null);
  const [menu, setMenu] = useState<{ item: NavItem; rect?: DOMRect; x?: number; y?: number } | null>(null);
  const { over, zone } = useFolderDrop(folders, busy);
  const renameSaving = useRef(false);
  const newButton = useRef<HTMLButtonElement>(null);
  // Going into a folder opens the folders above it once; after that only their arrows open or close them.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (folderId === revealed.current) return;
    if (folderId && !tree.get(folderId)) return;
    revealed.current = folderId;
    if (folderId) setOpenFolders((v) => ({ ...v, ...Object.fromEntries(tree.trail(folderId).map((f) => [f.id, true])) }));
  }, [folderId, tree]);
  async function saveRename() {
    if (!rename || renameSaving.current) return;
    renameSaving.current = true;
    try {
      const value = rename.value.trim();
      if (value && value !== rename.name) {
        if (rename.kind === "project") await send("projectAction", { type: "rename", id: rename.id, name: value });
        else await folders.rename(rename.id, value);
      }
      setRename(null);
    } finally {
      renameSaving.current = false;
    }
  }
  function renameInput(item: NavItem) {
    return (
      <input className="nav-rename-input" autoFocus aria-label={`Rename ${item.kind}`} value={rename?.value || ""}
        onFocus={(e) => e.target.select()} onClick={(e) => e.stopPropagation()}
        onChange={(e) => setRename((v) => v && { ...v, value: e.target.value })}
        onBlur={() => void saveRename()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); void saveRename(); }
          if (e.key === "Escape") { e.preventDefault(); setRename(null); }
        }} />
    );
  }
  function rows(folder: string | null, depth = 0): React.ReactNode {
    return (
      <>
        {tree.children(folder).map((f) => {
          const item: NavItem = { kind: "folder", id: f.id, name: f.name };
          const expanded = openFolders[f.id] === true;
          return (
            <div key={f.id}>
              <div className={`sb-row nav-folder ${folderId === f.id ? "on" : ""} ${over === f.id ? "drop-target" : ""}`}
                style={{ paddingLeft: depth * 14 }}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ item, x: e.clientX, y: e.clientY }); }}
                {...zone(f.id)} {...dragProps(item, busy || !!rename)}>
                {rename?.id === f.id ? renameInput(item) : (
                  <button className="sb-item sb-folder" title={tree.path(f.id)} onClick={() => onFolder(f.id)}
                    onDoubleClick={() => setRename({ ...item, value: item.name })}>
                    <NavIcon name="folder" />
                    <span className="sb-text">{f.name}</span>
                    <span className="count-pill">{tree.all(f.id).length}</span>
                  </button>
                )}
                <button className={`sb-chev ${expanded ? "open" : ""}`} aria-label={`${expanded ? "Collapse" : "Expand"} ${f.name}`}
                  aria-expanded={expanded} onClick={() => setOpenFolders((v) => ({ ...v, [f.id]: !expanded }))}>
                  <NavIcon name="chevron" size={12} />
                </button>
              </div>
              {expanded && rows(f.id, depth + 1)}
            </div>
          );
        })}
        {tree.direct(folder).map((p) => {
          const item: NavItem = { kind: "project", id: p.id, name: p.name };
          const agent = agentOn(agents, p.id);
          return (
            <div key={p.id} className={`sb-row nav-project ${current === p.id ? "on" : ""} ${menu?.item.id === p.id ? "menu-open" : ""}`}
              style={{ paddingLeft: depth * 14 }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ item, x: e.clientX, y: e.clientY }); }}
              {...dragProps(item, busy || !!rename)}>
              {rename?.id === p.id ? renameInput(item) : (
                <button className="sb-item sb-proj" disabled={busy} title={p.name} aria-current={current === p.id ? "page" : undefined}
                  onClick={() => { if (overlay) onToggle(); onOpen(p.id); }}
                  onDoubleClick={() => setRename({ ...item, value: item.name })}>
                  <span className={`sb-proj-icon ${agent ? `agent ${agent.state}` : ""}`} title={agent ? `${agent.client} is on this video` : undefined}>
                    <StageDot stage={p.stage} />
                  </span>
                  <span className="sb-text">{p.name}</span>
                </button>
              )}
              <button className="sb-more" aria-label={`More actions for ${p.name}`} aria-haspopup="menu"
                aria-expanded={menu?.item.id === p.id}
                onClick={(e) => setMenu(menu?.item.id === p.id ? null : { item, rect: e.currentTarget.getBoundingClientRect() })}>
                <ActionIcon name="more" size={16} />
              </button>
            </div>
          );
        })}
      </>
    );
  }
  if (!shown) return null;
  const menuProject = menu?.item.kind === "project" ? projects.find((p) => p.id === menu.item.id) : undefined;
  const menuFolder = menu?.item.kind === "folder" ? tree.get(menu.item.id) : undefined;
  const anchor = menu && (menu.rect ? { rect: menu.rect, align: "right" as const } : { x: menu.x!, y: menu.y! });
  return (
    <>
      {overlay && <div className="sb-scrim" onMouseDown={onToggle} />}
      <aside className={`project-navigation clean-navigation sb ${overlay ? "overlay" : ""} ${withPill ? "with-pill" : ""}`}
        style={{ width: overlay ? 260 : width }}
        onKeyDown={(e) => { if (e.key === "Escape" && overlay && !rename) onToggle(); }}>
        {withPill && (
          <div className="sb-head">
            <WindowPill fullScreen={fullScreen}>
              <button className="pill-button" aria-label="Hide sidebar" data-tip="Hide sidebar" data-keys={shortcuts.label("\\")} onClick={onToggle}>
                <PillIcon name="sidebar" />
              </button>
            </WindowPill>
          </div>
        )}
        <div className="sb-main">
          <button ref={newButton} className="sb-item sb-new" disabled={busy || !workspace} aria-haspopup="menu" aria-expanded={newMenu}
            onClick={() => setNewMenu(!newMenu)}>
            <NavIcon name="compose" /><span className="sb-text">New video</span><kbd>{shortcuts.label("N")}</kbd>
          </button>
          <button className={`sb-item sb-search ${searching ? "on" : ""}`} aria-current={searching ? "page" : undefined} onClick={onSearch} disabled={!workspace}>
            <NavIcon name="search" /><span className="sb-text">Search projects</span><kbd>{shortcuts.label("K")}</kbd>
          </button>
          <button className={`sb-item sb-home ${homeOn ? "on" : ""}`} aria-current={homeOn ? "page" : undefined} onClick={onHome} disabled={!workspace}>
            <NavIcon name="home" /><span className="sb-text">Home</span>
          </button>
          <button className={`sb-item sb-library ${libraryOn ? "on" : ""}`} aria-current={libraryOn ? "page" : undefined} onClick={onLibrary} disabled={!workspace || busy}>
            <NavIcon name="library" /><span className="sb-text">Library</span>
          </button>
          <button className={`sb-item sb-posts ${postsOn ? "on" : ""}`} aria-current={postsOn ? "page" : undefined} onClick={onPosts} disabled={!workspace}>
            <NavIcon name="posts" /><span className="sb-text">Posts</span>
            {postsWaiting > 0 && <span className="count-pill" aria-label={`${postsWaiting} waiting`}>{postsWaiting}</span>}
          </button>
        </div>
        <div className="sb-list">
          <div className={`sb-sec ${over === null ? "drop-target" : ""}`} {...zone(null)}>
            <button className="sb-sec-label" onClick={onHome} title="Home">Projects</button>
            <button className="sb-icon" title="New folder" aria-label="New folder" disabled={!workspace || busy}
              onClick={() => setAdding({ name: "" })}>
              <NavIcon name="folder-plus" />
            </button>
          </div>
          {adding && (
            <form className="sb-adding" onSubmit={async (e) => {
              e.preventDefault();
              if (!adding.name.trim() || folderSaving.current || busy) return;
              folderSaving.current = true;
              try {
                if (await folders.create(adding.name, null)) setAdding(null);
              } finally { folderSaving.current = false; }
            }}>
              <NavIcon name="folder" />
              <input autoFocus aria-label="New folder name" placeholder="Folder name" value={adding.name}
                onChange={(e) => setAdding({ name: e.target.value })}
                onBlur={() => { if (!folderSaving.current) setAdding(null); }}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); setAdding(null); } }} />
            </form>
          )}
          <div className="project-tree">
            {rows(null)}
            {!projects.length && !tree.folders.length && <p className="sb-none">Your videos will appear here.</p>}
          </div>
        </div>
        <button className={`sb-archived ${archived ? "on" : ""}`} onClick={onArchived} aria-pressed={archived}>
          <span>Archived{archivedCount ? ` · ${archivedCount}` : ""}</span>
        </button>
        <div className="sb-foot">
          <button className="sb-item sb-prof" title="Settings" onClick={onSettings}>
            <span className="nami-avatar-wrap"><ProfileAvatar name={profileName} /><UpdateDot /></span>
            <span className="sb-text">{profileName || "Local profile"}</span>
          </button>
        </div>
      </aside>
      {!overlay && (
        <Splitter label="Projects sidebar width" value={width} min={220} max={380}
          onChange={(v) => { setWidth(v); localStorage.setItem("projectsWidth", String(v)); }} />
      )}
      {newMenu && newButton.current && (
        <NewVideoMenu anchor={newButton.current.getBoundingClientRect()} onClose={() => setNewMenu(false)}
          onPick={(kind) => { if (overlay) onToggle(); onNew(kind, folderId); }} />
      )}
      {anchor && menuProject && (
        <ProjectMenu project={menuProject} busy={busy} send={send} anchor={anchor}
          onClose={() => setMenu(null)}
          onRename={() => setRename({ ...menu!.item, value: menu!.item.name })}
          onTrash={() => onTrash(menuProject)}
          extra={<MoveToItem item={menu!.item} folders={folders} busy={busy} onDone={() => setMenu(null)} />} />
      )}
      {anchor && menuFolder && (
        <FolderMenu folder={menuFolder} anchor={anchor} folders={folders} busy={busy} onClose={() => setMenu(null)}
          onNewVideo={() => onNewVideoIn(menuFolder.id)} onNewFolder={() => onNewFolderIn(menuFolder.id)}
          onRename={() => setRename({ ...menu!.item, value: menuFolder.name })} onRemove={() => onRemoveFolder(menuFolder.id)} />
      )}
    </>
  );
}
