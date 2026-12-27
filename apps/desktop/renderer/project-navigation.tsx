import { shortcuts } from "./shortcuts";
import { agentOn, type AgentRow } from "./agents-ui";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Splitter } from "./workspace-ui";
import { ProfileAvatar, useLocalProfile, UpdateDot } from "./settings-ui";
import type { Catalog } from "../../../packages/project-core/catalog";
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
      ) : name === "grid" ? (
        <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>
      ) : name === "posts" ? (
        <path d="M21 3 10 14M21 3l-7 18-4-7-7-4Z" />
      ) : name === "close" ? (
        <path d="M6 6l12 12M18 6 6 18" />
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
  workspace, projects, agents = [], current, busy, send, onOpen, onNew, onSettings,
  open: shown, overlay, onToggle, withPill, fullScreen, folderId, onFolder, archivedCount, archived, onArchived, onTrash,
  newMenu, setNewMenu, searching, setSearching, projectsOn, onProjects, libraryOn, onLibrary, postsOn, postsWaiting, onPosts,
}: {
  workspace: string;
  projects: NavProject[];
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
  onFolder: (folder: { id: string; name: string; projectIds: string[] } | null) => void;
  archivedCount: number;
  archived: boolean;
  onArchived: () => void;
  onTrash: (project: NavProject) => void;
  newMenu: boolean;
  setNewMenu: (v: boolean) => void;
  searching: boolean;
  setSearching: (v: boolean) => void;
  /** The Posts page is showing. */
  /** Home shows every project (no folder, not Posts, not Archived). */
  projectsOn: boolean;
  onProjects: () => void;
  libraryOn: boolean;
  onLibrary: () => void;
  postsOn: boolean;
  /** Posts waiting for approval (the count on the Posts item). */
  postsWaiting: number;
  onPosts: () => void;
}) {
  const profileName = useLocalProfile();
  const [width, setWidth] = useState(Math.max(220, Number(localStorage.getItem("projectsWidth")) || 248));
  const [catalog, setCatalog] = useState<Catalog>({ folders: [], projects: {} });
  const [adding, setAdding] = useState<{ parentId: string | null; name: string } | null>(null);
  const folderSaving = useRef(false);
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [rename, setRename] = useState<Rename | null>(null);
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ item: NavItem; rect?: DOMRect; x?: number; y?: number; move?: boolean } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
  const renameSaving = useRef(false);
  const newButton = useRef<HTMLButtonElement>(null);
  const moveRef = useRef<HTMLDivElement>(null);
  const projectIds = projects.map((p) => p.id).join("|");
  useEffect(() => {
    let alive = true;
    void send("catalog").then((c) => { if (alive && c) setCatalog(c); });
    return () => { alive = false; };
  }, [workspace, projectIds]);
  useEffect(() => { if (!searching) setQuery(""); }, [searching]);
  // Picking a folder opens it and its parents once; after that only its arrow opens or closes it.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (folderId === revealed.current) return;
    if (!folderId || !catalog.folders.some((f) => f.id === folderId)) { if (!folderId) revealed.current = null; return; }
    revealed.current = folderId;
    const open: Record<string, boolean> = {};
    for (let id: string | null = folderId, n = 0; id && n < 20; n++) {
      open[id] = true;
      id = catalog.folders.find((f) => f.id === id)?.parentId || null;
    }
    setOpenFolders((v) => ({ ...v, ...open }));
  }, [folderId, catalog]);
  // The folder filter on Home follows the catalog (renamed or removed folders).
  useEffect(() => {
    if (!folderId) return;
    const f = catalog.folders.find((f) => f.id === folderId);
    onFolder(f ? { id: f.id, name: f.name, projectIds: folderProjects(f.id).map((p) => p.id) } : null);
  }, [catalog, projectIds]);
  useEffect(() => {
    if (!menu?.move) return;
    const close = (e: MouseEvent) => { if (!moveRef.current?.contains(e.target as Node)) setMenu(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(null); } };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("mousedown", close, true); window.removeEventListener("keydown", key, true); };
  }, [menu?.move]);
  async function organize(command: any) {
    const value = await send("organize", command);
    if (value) setCatalog(value);
    return value;
  }
  function folderPath(id: string, visited = new Set<string>()): string {
    const f = catalog.folders.find((f) => f.id === id);
    if (!f || visited.has(id)) return "";
    visited.add(id);
    return (f.parentId ? folderPath(f.parentId, visited) + " / " : "") + f.name;
  }
  async function saveRename() {
    if (!rename || renameSaving.current) return;
    renameSaving.current = true;
    try {
      const value = rename.value.trim();
      if (value && value !== rename.name) {
        if (rename.kind === "project") await send("projectAction", { type: "rename", id: rename.id, name: value });
        else await organize({ type: "folder", id: rename.id, name: value, parentId: catalog.folders.find((f) => f.id === rename.id)?.parentId || null });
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
  function canMoveFolder(id: string, destination: string | null) {
    const seen = new Set<string>();
    let cursor = destination;
    while (cursor) {
      if (cursor === id || seen.has(cursor)) return false;
      seen.add(cursor);
      cursor = catalog.folders.find((f) => f.id === cursor)?.parentId || null;
    }
    return true;
  }
  async function move(item: NavItem, destination: string | null) {
    if (item.kind === "folder" && !canMoveFolder(item.id, destination)) return;
    await organize(item.kind === "project"
      ? { type: "moveProject", id: item.id, parentId: destination }
      : { type: "folder", id: item.id, name: item.name, parentId: destination });
    if (destination) setOpenFolders((v) => ({ ...v, [destination]: true }));
    setMenu(null);
  }
  function dropProps(destination: string | null) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (busy || !e.dataTransfer.types.includes("application/x-nami-project")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropTarget(destination);
      },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(undefined); },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(undefined);
        try {
          const item = JSON.parse(e.dataTransfer.getData("application/x-nami-project"));
          if ((item.kind === "project" && projects.some((p) => p.id === item.id)) ||
            (item.kind === "folder" && catalog.folders.some((f) => f.id === item.id)))
            void move(item, destination);
        } catch {}
      },
    };
  }
  function draggable(item: NavItem) {
    return {
      draggable: !busy && !rename,
      onDragStart: (e: React.DragEvent) => {
        e.dataTransfer.setData("application/x-nami-project", JSON.stringify(item));
        e.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => setDropTarget(undefined),
    };
  }
  const q = query.trim().toLowerCase();
  const matches = (p: NavProject) => !q || p.name.toLowerCase().includes(q);
  function folderHasMatch(id: string, depth = 0): boolean {
    if (depth > 12) return false;
    return projects.some((p) => catalog.projects[p.id] === id && matches(p)) ||
      catalog.folders.some((f) => f.parentId === id && folderHasMatch(f.id, depth + 1));
  }
  /** A folder's projects, its subfolders' included. */
  function folderProjects(id: string) {
    const ids = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of catalog.folders) if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) { ids.add(f.id); grew = true; }
    }
    return projects.filter((p) => ids.has(catalog.projects[p.id] ?? ""));
  }
  function folderCount(id: string) {
    return folderProjects(id).length;
  }
  function chooseFolder(id: string) {
    if (folderId === id) return onFolder(null);
    const f = catalog.folders.find((f) => f.id === id);
    if (!f) return;
    onFolder({ id, name: f.name, projectIds: folderProjects(id).map((p) => p.id) });
  }
  function tree(folder: string | null, depth = 0): React.ReactNode {
    if (depth > 12) return null;
    return (
      <>
        {catalog.folders.filter((f) => f.parentId === folder && (!q || folderHasMatch(f.id))).map((f) => {
          const item: NavItem = { kind: "folder", id: f.id, name: f.name };
          const expanded = q ? true : openFolders[f.id] === true;
          return (
            <div key={f.id}>
              <div className={`sb-row nav-folder ${folderId === f.id ? "on" : ""} ${dropTarget === f.id ? "drop-target" : ""}`}
                style={{ paddingLeft: depth * 14 }}
                onContextMenu={(e) => { e.preventDefault(); setMenu({ item, x: e.clientX, y: e.clientY }); }}
                {...dropProps(f.id)} {...draggable(item)}>
                {rename?.id === f.id ? renameInput(item) : (
                  <button className="sb-item sb-folder" title={folderPath(f.id)} onClick={() => chooseFolder(f.id)}
                    onDoubleClick={() => setRename({ ...item, value: item.name })}>
                    <NavIcon name="folder" />
                    <span className="sb-text">{f.name}</span>
                    <span className="count-pill">{folderCount(f.id)}</span>
                  </button>
                )}
                <button className={`sb-chev ${expanded ? "open" : ""}`} aria-label={`${expanded ? "Collapse" : "Expand"} ${f.name}`}
                  aria-expanded={expanded} onClick={() => setOpenFolders((v) => ({ ...v, [f.id]: !expanded }))}>
                  <NavIcon name="chevron" size={12} />
                </button>
              </div>
              {expanded && tree(f.id, depth + 1)}
            </div>
          );
        })}
        {projects.filter((p) => (catalog.projects[p.id] || null) === folder && matches(p)).map((p) => {
          const item: NavItem = { kind: "project", id: p.id, name: p.name };
          const agent = agentOn(agents, p.id);
          return (
            <div key={p.id} className={`sb-row nav-project ${current === p.id ? "on" : ""} ${menu?.item.id === p.id ? "menu-open" : ""}`}
              style={{ paddingLeft: depth * 14 }}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ item, x: e.clientX, y: e.clientY }); }}
              {...draggable(item)}>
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
  const nothing = q && !projects.some(matches);
  return (
    <>
      {overlay && <div className="sb-scrim" onMouseDown={onToggle} />}
      <aside className={`project-navigation clean-navigation sb ${overlay ? "overlay" : ""} ${withPill ? "with-pill" : ""}`}
        style={{ width: overlay ? 260 : width }}
        onKeyDown={(e) => { if (e.key === "Escape" && overlay && !searching && !rename) onToggle(); }}>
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
          {searching ? (
            <div className="sb-search">
              <NavIcon name="search" />
              <input autoFocus aria-label="Search projects" placeholder="Search projects" value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); setSearching(false); } }} />
              <button aria-label="Close search" title="Close search" onClick={() => setSearching(false)}><NavIcon name="close" size={14} /></button>
            </div>
          ) : (
            <button className="sb-item" onClick={() => setSearching(true)} disabled={!workspace}>
              <NavIcon name="search" /><span className="sb-text">Search projects</span><kbd>{shortcuts.label("K")}</kbd>
            </button>
          )}
          <button className={`sb-item sb-home ${projectsOn ? "on" : ""}`} aria-current={projectsOn ? "page" : undefined} onClick={onProjects} disabled={!workspace}>
            <NavIcon name="grid" /><span className="sb-text">All projects</span>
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
          <div className={`sb-sec ${dropTarget === null ? "drop-target" : ""}`} {...dropProps(null)}>
            <button className="sb-sec-label" onClick={() => onFolder(null)} title="Show every project">Projects</button>
            <button className="sb-icon" title="New folder" aria-label="New folder" disabled={!workspace || busy}
              onClick={() => setAdding({ parentId: null, name: "" })}>
              <NavIcon name="folder-plus" />
            </button>
          </div>
          {adding && (
            <form className="sb-adding" onSubmit={async (e) => {
              e.preventDefault();
              if (!adding.name.trim() || folderSaving.current || busy) return;
              folderSaving.current = true;
              try {
                if (await organize({ type: "folder", name: adding.name, parentId: adding.parentId })) setAdding(null);
              } finally { folderSaving.current = false; }
            }}>
              <NavIcon name="folder" />
              <input autoFocus aria-label="New folder name" placeholder="Folder name" value={adding.name}
                onChange={(e) => setAdding({ ...adding, name: e.target.value })}
                onBlur={() => { if (!folderSaving.current) setAdding(null); }}
                onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); setAdding(null); } }} />
            </form>
          )}
          <div className="project-tree">
            {tree(null)}
            {nothing && <p className="sb-none">No projects match “{query.trim()}”</p>}
            {!projects.length && !catalog.folders.length && <p className="sb-none">Your videos will appear here.</p>}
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
      {menu && !menu.move && menuProject && (
        <ProjectMenu project={menuProject} busy={busy} send={send}
          anchor={menu.rect ? { rect: menu.rect, align: "right" } : { x: menu.x!, y: menu.y! }}
          onClose={() => setMenu((m) => (m?.move ? m : null))}
          onRename={() => setRename({ ...menu.item, value: menu.item.name })}
          onTrash={() => onTrash(menuProject)}
          extra={<button role="menuitem" disabled={busy} onClick={(e) => { e.stopPropagation(); setMenu({ ...menu, move: true }); }}>
            <ActionIcon name="move-folder" /><span>Move to folder…</span></button>} />
      )}
      {menu && (menu.move || menu.item.kind === "folder") && createPortal(
        <div ref={moveRef} className="project-menu" role="menu" aria-label={`${menu.item.name} options`}
          style={{ left: Math.min(menu.rect?.left ?? menu.x ?? 8, window.innerWidth - 240), top: Math.min((menu.rect?.bottom ?? menu.y ?? 8) + 4, window.innerHeight - 260) }}>
          {menu.move ? (
            <>
              <div className="project-menu-label">Move to</div>
              {[{ id: null as string | null, name: "Projects (no folder)" }, ...catalog.folders
                .filter((f) => menu.item.kind !== "folder" || canMoveFolder(menu.item.id, f.id))
                .map((f) => ({ id: f.id, name: folderPath(f.id) }))].map((f) => (
                <button role="menuitem" key={f.id || "root"} disabled={busy} onClick={() => void move(menu.item, f.id)}>
                  <ActionIcon name="folder" /><span>{f.name}</span>
                </button>
              ))}
            </>
          ) : (
            <>
              <button role="menuitem" disabled={busy} onClick={() => { setMenu(null); chooseFolder(menu.item.id); setNewMenu(true); }}>
                <ActionIcon name="pencil" /><span>New video in folder</span></button>
              <button role="menuitem" disabled={busy} onClick={() => { setMenu(null); setRename({ ...menu.item, value: menu.item.name }); }}>
                <ActionIcon name="pencil" /><span>Rename</span></button>
              <button role="menuitem" disabled={busy} onClick={() => setMenu({ ...menu, move: true })}>
                <ActionIcon name="move-folder" /><span>Move to folder…</span></button>
              <hr />
              <button role="menuitem" disabled={busy} title="Moves its projects and subfolders up one level. No files are deleted."
                onClick={async () => {
                  await organize({ type: "deleteFolder", id: menu.item.id });
                  if (folderId === menu.item.id) onFolder(null);
                  setMenu(null);
                }}>
                <ActionIcon name="folder" /><span>Remove folder, keep projects</span></button>
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
