import { agentOn, type AgentRow } from "./agents-ui";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Splitter } from "./workspace-ui";
import { ProfileAvatar, useLocalProfile, UpdateDot } from "./settings-ui";
import type { Catalog } from "../../../packages/project-core/catalog";
import "./navigation-scenes.css";

type NavItem = { kind: "project" | "folder"; id: string; name: string };
type Rename = NavItem & { value: string };
function NavIcon({ name, size = 16 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "sidebar" ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M9 4v16" />
        </>
      ) : name === "folder" ? (
        <path d="M3 7V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
      ) : name === "chevron" ? (
        <path d="m9 6 6 6-6 6" />
      ) : name === "plus" ? (
        <path d="M12 5v14M5 12h14" />
      ) : name === "more" ? (
        <>
          <circle cx="5" cy="12" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
        </>
      ) : name === "home" ? (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      ) : (
        <>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m10 9 5 3-5 3Z" />
        </>
      )}
    </svg>
  );
}
export function ProjectNavigation({
  workspace,
  projects,
  agents = [],
  current,
  busy,
  send,
  onOpen,
  onNew,
  onHome,
  onSettings,
  narrow = false,
}: {
  workspace: string;
  projects: { id: string; name: string }[];
  agents?: AgentRow[];
  current?: string;
  busy: boolean;
  send: (m: string, a?: any) => Promise<any>;
  onOpen: (id: string) => void;
  onNew: (folderId?: string | null) => void;
  onHome: () => void;
  onWorkspace?: () => void;
  onSettings: () => void;
  /** Narrow window: start folded to icons; the toggle opens it without changing the saved choice. */
  narrow?: boolean;
}) {
  const profileName = useLocalProfile();
  const [width, setWidth] = useState(
    Number(localStorage.getItem("projectsWidth")) || 210,
  );
  const [collapsed, setCollapsed] = useState(
    localStorage.getItem("projectsCollapsed") === "true",
  );
  const [narrowOpen, setNarrowOpen] = useState(false);
  const folded = narrow ? !narrowOpen : collapsed;
  const [catalog, setCatalog] = useState<Catalog>({
    folders: [],
    projects: {},
  });
  const [parent, setParent] = useState<string | null>(null);
  const [adding, setAdding] = useState<{
    parentId: string | null;
    name: string;
  } | null>(null);
  const addingForm = useRef<HTMLFormElement>(null);
  const folderSaving = useRef(false);
  const [savingFolder, setSavingFolder] = useState(false);
  useEffect(() => {
    if (!adding) return;
    const cancelOutside = (event: PointerEvent) => {
      if (
        !folderSaving.current &&
        !addingForm.current?.contains(event.target as Node)
      )
        setAdding(null);
    };
    window.addEventListener("pointerdown", cancelOutside, true);
    return () => window.removeEventListener("pointerdown", cancelOutside, true);
  }, [!!adding]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [rename, setRename] = useState<Rename | null>(null);
  const [menu, setMenu] = useState<{
    item: NavItem;
    x: number;
    y: number;
    move?: boolean;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null | undefined>(
    undefined,
  );
  const renameSaving = useRef(false),
    menuRef = useRef<HTMLDivElement>(null);
  const projectIds = projects.map((p) => p.id).join("|");
  useEffect(() => {
    let alive = true;
    void send("catalog").then((c) => {
      if (alive && c) setCatalog(c);
    });
    return () => {
      alive = false;
    };
  }, [workspace, projectIds]);
  useEffect(() => {
    if (!menu) return;
    menuRef.current
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus();
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMenu(null);
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
    };
  }, [menu]);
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
  function showMenu(e: React.MouseEvent, item: NavItem) {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      item,
      x: Math.min(e.clientX, window.innerWidth - 240),
      y: Math.min(e.clientY, window.innerHeight - 300),
    });
  }
  function startRename(item: NavItem) {
    setMenu(null);
    setRename({ ...item, value: item.name });
  }
  async function saveRename() {
    if (!rename || renameSaving.current) return;
    renameSaving.current = true;
    try {
      const value = rename.value.trim();
      if (value && value !== rename.name) {
        if (rename.kind === "project")
          await send("projectAction", {
            type: "rename",
            id: rename.id,
            name: value,
          });
        else
          await organize({
            type: "folder",
            id: rename.id,
            name: value,
            parentId:
              catalog.folders.find((f) => f.id === rename.id)?.parentId || null,
          });
      }
      setRename(null);
    } finally {
      renameSaving.current = false;
    }
  }
  function renameInput(item: NavItem) {
    return (
      <input
        className="nav-rename-input"
        autoFocus
        aria-label={`Rename ${item.kind}`}
        value={rename?.value || ""}
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setRename((v) => v && { ...v, value: e.target.value })}
        onBlur={() => void saveRename()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void saveRename();
          }
          if (e.key === "Escape") {
            e.preventDefault();
            setRename(null);
          }
        }}
      />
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
    await organize(
      item.kind === "project"
        ? { type: "moveProject", id: item.id, parentId: destination }
        : {
            type: "folder",
            id: item.id,
            name: item.name,
            parentId: destination,
          },
    );
    if (destination) setOpen((v) => ({ ...v, [destination]: true }));
    setMenu(null);
  }
  function dropProps(destination: string | null) {
    return {
      onDragOver: (e: React.DragEvent) => {
        if (
          busy ||
          !e.dataTransfer.types.includes("application/x-nami-project")
        )
          return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropTarget(destination);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node))
          setDropTarget(undefined);
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(undefined);
        try {
          const item = JSON.parse(
            e.dataTransfer.getData("application/x-nami-project"),
          );
          if (
            (item.kind === "project" &&
              projects.some((p) => p.id === item.id)) ||
            (item.kind === "folder" &&
              catalog.folders.some((f) => f.id === item.id))
          )
            void move(item, destination);
        } catch {}
      },
    };
  }
  function draggable(item: NavItem) {
    return {
      draggable: !busy && !rename,
      onDragStart: (e: React.DragEvent) => {
        e.dataTransfer.setData(
          "application/x-nami-project",
          JSON.stringify(item),
        );
        e.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => setDropTarget(undefined),
    };
  }
  function tree(folder: string | null, depth = 0): React.ReactNode {
    if (depth > 12) return null;
    return (
      <>
        {catalog.folders
          .filter((f) => f.parentId === folder)
          .map((f) => {
            const item: NavItem = { kind: "folder", id: f.id, name: f.name };
            const expanded = open[f.id] !== false;
            return (
              <div key={f.id}>
                <div
                  className={`nav-tree-row nav-folder ${parent === f.id ? "is-selected" : ""} ${dropTarget === f.id ? "drop-target" : ""}`}
                  style={{ paddingLeft: 5 + depth * 13 }}
                  onContextMenu={(e) => showMenu(e, item)}
                  {...dropProps(f.id)}
                  {...draggable(item)}
                >
                  <button
                    className={`nav-chevron ${expanded ? "is-open" : ""}`}
                    aria-label={`${expanded ? "Collapse" : "Expand"} ${f.name}`}
                    aria-expanded={expanded}
                    onClick={() =>
                      setOpen((v) => ({ ...v, [f.id]: !expanded }))
                    }
                  >
                    <NavIcon name="chevron" size={12} />
                  </button>
                  {rename?.id === f.id ? (
                    renameInput(item)
                  ) : (
                    <button
                      className="nav-item-label"
                      title={folderPath(f.id)}
                      onClick={() => {
                        setParent(f.id);
                        setOpen((v) => ({ ...v, [f.id]: true }));
                      }}
                      onDoubleClick={() => startRename(item)}
                    >
                      <NavIcon name="folder" />
                      <span>{f.name}</span>
                    </button>
                  )}
                  <button
                    className="nav-row-more"
                    aria-label={`Options for ${f.name}`}
                    onClick={(e) => showMenu(e, item)}
                  >
                    <NavIcon name="more" />
                  </button>
                </div>
                {expanded && tree(f.id, depth + 1)}
              </div>
            );
          })}
        {projects
          .filter((p) => (catalog.projects[p.id] || null) === folder)
          .map((p) => {
            const item: NavItem = { kind: "project", id: p.id, name: p.name };
            return (
              <div
                key={p.id}
                className={`nav-tree-row nav-project ${current === p.id ? "is-current" : ""}`}
                style={{ paddingLeft: 14 + depth * 13 }}
                onContextMenu={(e) => showMenu(e, item)}
                {...draggable(item)}
              >
                {rename?.id === p.id ? (
                  renameInput(item)
                ) : (
                  <button
                    className="nav-item-label"
                    disabled={busy}
                    title={p.name}
                    aria-current={current === p.id ? "page" : undefined}
                    onClick={() => {
                      setParent(folder);
                      onOpen(p.id);
                    }}
                    onDoubleClick={() => startRename(item)}
                  >
                    <span
                      className={`nav-project-dot ${agentOn(agents, p.id) ? `agent ${agentOn(agents, p.id)!.state}` : ""}`}
                      title={agentOn(agents, p.id) ? `${agentOn(agents, p.id)!.client} is on this video` : undefined}
                    />
                    <span>{p.name}</span>
                  </button>
                )}
                <button
                  className="nav-row-more"
                  aria-label={`Options for ${p.name}`}
                  onClick={(e) => showMenu(e, item)}
                >
                  <NavIcon name="more" />
                </button>
              </div>
            );
          })}
        {folder &&
          !catalog.folders.some((f) => f.parentId === folder) &&
          !projects.some((p) => catalog.projects[p.id] === folder) && (
            <button
              className="nav-empty-folder"
              style={{ marginLeft: 24 + depth * 13 }}
              disabled={busy}
              onClick={() => onNew(folder)}
            >
              New video here
            </button>
          )}
      </>
    );
  }
  return (
    <>
      <aside
        className={`project-navigation clean-navigation ${folded ? "collapsed" : ""}`}
        style={{ width: folded ? 48 : width }}
      >
        <div className="project-navigation-header">
          <button
            className="nav-icon-button"
            title={folded ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={folded ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => {
              if (narrow) return setNarrowOpen(!narrowOpen);
              setCollapsed(!collapsed);
              localStorage.setItem("projectsCollapsed", String(!collapsed));
            }}
          >
            <NavIcon name="sidebar" size={18} />
          </button>
          {!folded && (
            <span className="nav-workspace-name" title={workspace}>
              {workspace.split("/").at(-1) || "Workspace"}
            </span>
          )}
        </div>
        <button
          className="nav-primary-action"
          title="New video"
          disabled={busy || !workspace}
          onClick={() => onNew(parent)}
        >
          <NavIcon name="plus" size={18} />
          {!folded && <span>New video</span>}
        </button>
        <button
          className={`nav-primary-action ${dropTarget === null ? "drop-target" : ""}`}
          title="All projects"
          onClick={() => {
            setParent(null);
            onHome();
          }}
          {...dropProps(null)}
        >
          <NavIcon name="home" />
          {!folded && <span>All projects</span>}
        </button>
        {!folded && (
          <>
            <div className="nav-section-header">
              <span>Projects</span>
              <button
                className="nav-icon-button"
                title="New folder"
                aria-label="New folder"
                disabled={!workspace || busy}
                onClick={() => setAdding({ parentId: null, name: "" })}
              >
                <NavIcon name="plus" size={15} />
              </button>
            </div>
            {adding && (
              <form
                ref={addingForm}
                className="nav-new-folder"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!adding.name.trim() || folderSaving.current || busy)
                    return;
                  const draft = adding;
                  folderSaving.current = true;
                  setSavingFolder(true);
                  try {
                    const result = await organize({
                      type: "folder",
                      name: draft.name,
                      parentId: draft.parentId,
                    });
                    if (result) {
                      if (draft.parentId)
                        setOpen((v) => ({ ...v, [draft.parentId!]: true }));
                      setAdding(null);
                    }
                  } finally {
                    folderSaving.current = false;
                    setSavingFolder(false);
                  }
                }}
              >
                <input
                  autoFocus
                  aria-label="New folder name"
                  disabled={savingFolder}
                  placeholder={
                    adding.parentId
                      ? `Folder in ${folderPath(adding.parentId)}`
                      : "Folder name"
                  }
                  value={adding.name}
                  onChange={(e) =>
                    setAdding({ ...adding, name: e.target.value })
                  }
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Escape") {
                      e.preventDefault();
                      if (!folderSaving.current) setAdding(null);
                    }
                  }}
                />
                <button
                  type="submit"
                  disabled={!adding.name.trim() || busy || savingFolder}
                  title="Create folder"
                >
                  <NavIcon name="plus" />
                </button>
              </form>
            )}
            <div className="project-tree">
              {tree(null)}
              {!projects.length && !catalog.folders.length && (
                <p className="nav-empty">Your videos will appear here.</p>
              )}
            </div>
          </>
        )}
        <button
          className="nav-profile-footer"
          title="Profile and settings"
          aria-label="Profile and settings"
          onClick={onSettings}
        >
          <span className="nami-avatar-wrap">
            <ProfileAvatar name={profileName} />
            <UpdateDot />
          </span>
          {!folded && (
            <>
              <span className="nav-profile-copy">
                <strong>{profileName || "Local profile"}</strong>
                <span>Settings</span>
              </span>
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m8 14 4-4 4 4" />
              </svg>
            </>
          )}
        </button>
      </aside>
      {!folded && (
        <Splitter
          label="Projects sidebar width"
          value={width}
          min={180}
          max={380}
          onChange={(v) => {
            setWidth(v);
            localStorage.setItem("projectsWidth", String(v));
          }}
        />
      )}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="nami-nav-menu"
            role="menu"
            aria-label={`${menu.item.name} options`}
            style={{
              left: Math.max(8, menu.x),
              top: Math.max(8, menu.y),
              maxHeight: Math.min(
                420,
                window.innerHeight - Math.max(8, menu.y) - 12,
              ),
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                e.preventDefault();
                setMenu(null);
                return;
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const buttons = Array.from(
                  e.currentTarget.querySelectorAll<HTMLButtonElement>(
                    "button:not(:disabled)",
                  ),
                );
                const at = buttons.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                buttons[
                  (at + (e.key === "ArrowDown" ? 1 : buttons.length - 1)) %
                    buttons.length
                ]?.focus();
              }
            }}
          >
            {menu.move ? (
              <>
                <button
                  role="menuitem"
                  onClick={() => setMenu({ ...menu, move: false })}
                >
                  ← Back
                </button>
                <div className="nav-menu-label">Move to</div>
                {[
                  { id: null, name: "All projects" },
                  ...catalog.folders
                    .filter(
                      (f) =>
                        menu.item.kind !== "folder" ||
                        canMoveFolder(menu.item.id, f.id),
                    )
                    .map((f) => ({ id: f.id, name: folderPath(f.id) })),
                ].map((f) => (
                  <button
                    role="menuitem"
                    key={f.id || "root"}
                    disabled={busy}
                    onClick={() => void move(menu.item, f.id)}
                  >
                    {f.name}
                  </button>
                ))}
              </>
            ) : (
              <>
                <div className="nav-menu-label">{menu.item.name}</div>
                {menu.item.kind === "folder" ? (
                  <>
                    <button
                      role="menuitem"
                      disabled={busy}
                      onClick={() => {
                        onNew(menu.item.id);
                        setMenu(null);
                      }}
                    >
                      New video in folder
                    </button>
                    <button
                      role="menuitem"
                      disabled={busy}
                      onClick={() => {
                        setAdding({ parentId: menu.item.id, name: "" });
                        setMenu(null);
                      }}
                    >
                      New subfolder
                    </button>
                  </>
                ) : (
                  <button
                    role="menuitem"
                    disabled={busy}
                    onClick={() => {
                      onOpen(menu.item.id);
                      setMenu(null);
                    }}
                  >
                    Open project
                  </button>
                )}
                <button
                  role="menuitem"
                  disabled={busy}
                  onClick={() => startRename(menu.item)}
                >
                  Rename
                </button>
                <button
                  role="menuitem"
                  disabled={busy}
                  onClick={() => setMenu({ ...menu, move: true })}
                >
                  Move to folder…
                </button>
                <button
                  role="menuitem"
                  disabled={busy}
                  onClick={() => {
                    void send(
                      "projectAction",
                      menu.item.kind === "project"
                        ? { type: "reveal", id: menu.item.id }
                        : { type: "reveal", folderId: menu.item.id },
                    );
                    setMenu(null);
                  }}
                >
                  {menu.item.kind === "project"
                    ? "Show files in Finder"
                    : "Show workspace files"}
                </button>
                {menu.item.kind === "folder" && (
                  <>
                    <hr />
                    <button
                      role="menuitem"
                      disabled={busy}
                      title="Moves contained projects and subfolders to the parent. No files are deleted."
                      onClick={async () => {
                        const f = catalog.folders.find(
                          (f) => f.id === menu.item.id,
                        );
                        await organize({
                          type: "deleteFolder",
                          id: menu.item.id,
                        });
                        if (parent === menu.item.id)
                          setParent(f?.parentId || null);
                        setMenu(null);
                      }}
                    >
                      Remove folder, keep projects
                    </button>
                  </>
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
