import React, { useEffect, useState } from "react";
import { Splitter } from "./workspace-ui";
import type { Catalog } from "../../../packages/project-core/catalog";
export function ProjectNavigation({
  workspace,
  projects,
  current,
  busy,
  send,
  onOpen,
  onNew,
  onHome,
  onWorkspace,
}: {
  workspace: string;
  projects: { id: string; name: string }[];
  current?: string;
  busy: boolean;
  send: (m: string, a?: any) => Promise<any>;
  onOpen: (id: string) => void;
  onNew: () => void;
  onHome: () => void;
  onWorkspace: () => void;
}) {
  const [width, setWidth] = useState(
      Number(localStorage.getItem("projectsWidth")) || 210,
    ),
    [collapsed, setCollapsed] = useState(
      localStorage.getItem("projectsCollapsed") === "true",
    );
  const [catalog, setCatalog] = useState<Catalog>({
      folders: [],
      projects: {},
    }),
    [parent, setParent] = useState<string | null>(null),
    [name, setName] = useState(""),
    [adding, setAdding] = useState(false),
    [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    void send("catalog").then((c) => c && setCatalog(c));
  }, [workspace]);
  async function organize(c: any) {
    const v = await send("organize", c);
    if (v) setCatalog(v);
  }
  function tree(folder: string | null, depth = 0): React.ReactNode {
    if (depth > 12) return null;
    return (
      <>
        {catalog.folders
          .filter((f) => f.parentId === folder)
          .map((f) => (
            <div key={f.id}>
              <div className="folder-row" style={{ paddingLeft: depth * 10 }}>
                <button
                  className={parent === f.id ? "folder-selected" : ""}
                  onClick={() => {
                    setParent(f.id);
                    setOpen((v) => ({ ...v, [f.id]: v[f.id] === false }));
                  }}
                >
                  {open[f.id] === false ? "▸" : "▾"} ▱ {f.name}
                </button>
              </div>
              {open[f.id] !== false && tree(f.id, depth + 1)}
            </div>
          ))}
        {projects
          .filter((p) => (catalog.projects[p.id] || null) === folder)
          .map((p) => (
            <div
              key={p.id}
              className={`project-nav-row ${current === p.id ? "current" : ""}`}
              style={{ marginLeft: depth * 10 }}
            >
              <button
                title={p.name}
                disabled={busy}
                onClick={() => onOpen(p.id)}
              >
                ◦ <span>{p.name}</span>
              </button>
              <select
                aria-label={`Move ${p.name} to folder`}
                title="Move to folder"
                value={catalog.projects[p.id] || ""}
                disabled={busy}
                onChange={(e) =>
                  organize({
                    type: "moveProject",
                    id: p.id,
                    parentId: e.target.value || null,
                  })
                }
              >
                <option value="">All projects</option>
                {catalog.folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {folderPath(f.id)}
                  </option>
                ))}
              </select>
            </div>
          ))}
      </>
    );
  }
  function folderPath(id: string): string {
    const f = catalog.folders.find((f) => f.id === id);
    return f ? (f.parentId ? folderPath(f.parentId) + " / " : "") + f.name : "";
  }
  return (
    <>
      <aside
        className={`project-navigation ${collapsed ? "collapsed" : ""}`}
        style={{ width: collapsed ? 46 : width }}
      >
        <div className="project-navigation-header">
          <button
            title={collapsed ? "Expand projects" : "Collapse projects"}
            onClick={() => {
              setCollapsed(!collapsed);
              localStorage.setItem("projectsCollapsed", String(!collapsed));
            }}
          >
            ☷
          </button>
          {!collapsed && <strong>Workspace</strong>}
        </div>
        {!collapsed && (
          <>
            <button onClick={onNew} disabled={busy || !workspace}>
              ＋ New video
            </button>
            <button
              onClick={() => {
                setParent(null);
                onHome();
              }}
            >
              ▦ All projects
            </button>
            <div className="folder-tools">
              <span>{parent ? folderPath(parent) : "Projects"}</span>
              <button
                title={parent ? "New subfolder" : "New folder"}
                disabled={!workspace || busy}
                onClick={() => setAdding((v) => !v)}
              >
                ＋▱
              </button>
            </div>
            {adding && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await organize({ type: "folder", name, parentId: parent });
                  if (parent) setOpen((v) => ({ ...v, [parent]: true }));
                  setName("");
                  setAdding(false);
                }}
              >
                <input
                  autoFocus
                  aria-label="Folder name"
                  placeholder={parent ? "Subfolder name" : "Folder name"}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button disabled={!name.trim()}>Create</button>
              </form>
            )}
            <div className="project-tree">{tree(null)}</div>
            <button
              className="workspace-switch"
              onClick={onWorkspace}
              disabled={busy}
            >
              ▱ {workspace.split("/").at(-1) || "Choose workspace"}
            </button>
          </>
        )}
      </aside>
      {!collapsed && (
        <Splitter
          label="Projects sidebar width"
          value={width}
          min={170}
          max={320}
          onChange={(v) => {
            setWidth(v);
            localStorage.setItem("projectsWidth", String(v));
          }}
        />
      )}
    </>
  );
}
