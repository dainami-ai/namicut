import React, { useRef, useState } from "react";
import { STAGES } from "../../../packages/project-core/home-types";
import { AgentLogo, agentOn, type AgentRow } from "./agents-ui";
import { ActionIcon, ProjectMenu, type MenuAnchor } from "./project-menu";
import { HomePicture, type ProjectKind } from "./home-picture";
import { HomePick, ViewSwitch, useHomeView } from "./home-toolbar";
export type ProjectRow = {
  id: string;
  name: string;
  updatedAt?: string;
  directory?: string;
  stage?: string;
  scenes?: number;
  takes?: number;
  sources?: number;
  unavailable?: string;
  relative?: string;
  missingFolder?: boolean;
  hasPreview?: boolean;
  kind?: ProjectKind;
  /** Derived from post records: Scheduled beats Posted. The stage itself never changes. */
  publish?: { state: "Scheduled" | "Posted" | null; apps: { app: string; live: boolean }[] };
  /** Why Move to Trash is off right now (recording, exporting or an agent editing). */
  blocked?: string;
};
export function WorkspaceHome({
  agents = [],
  workspace,
  projects,
  busy,
  create,
  open,
  rename,
  openFolder,
  send,
  onTrash,
  stage,
  setStage,
  folder,
  clearFolder,
}: {
  agents?: AgentRow[];
  workspace: string;
  projects: ProjectRow[];
  busy: boolean;
  create: (intent: string) => void;
  open: (id: string) => void;
  rename: (id: string, name: string) => Promise<any>;
  openFolder: (id?: string) => void;
  send: (m: string, a?: any) => Promise<any>;
  onTrash: (project: ProjectRow) => void;
  stage: string;
  setStage: (stage: string) => void;
  /** The sidebar folder being shown, or null for every project. */
  folder: { id: string; name: string; projectIds: string[] } | null;
  clearFolder: () => void;
}) {
  const [menu, setMenu] = useState<{ project: ProjectRow; anchor: MenuAnchor } | null>(null);
  const [view, setView] = useHomeView();
  const [sort, setSort] = useState("recent"),
    [editing, setEditing] = useState(""),
    [name, setName] = useState("");
  const [removed, setRemoved] = useState<ProjectRow[]>([]);
  const lastRemoved = removed[removed.length - 1];
  const pending = useRef(new Set<string>());
  // A single click on a title opens the project; a double-click renames it instead.
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const startRename = (p: ProjectRow) => {
    clearTimeout(opening.current);
    setName(p.name);
    setEditing(p.id);
  };
  async function changeDismissal(project: ProjectRow, undo = false) {
    if (pending.current.has(project.id)) return;
    pending.current.add(project.id);
    try {
      const result = await send("projectAction", {
        type: undo ? "undoDismissUnavailable" : "dismissUnavailable",
        workspace, id: project.id, relative: project.relative,
      });
      if (!result) return;
      if (undo) setRemoved((rows) => rows.filter((row) => row.id !== project.id));
      else if (result.changed) setRemoved((rows) => [...rows, project]);
    } finally {
      pending.current.delete(project.id);
    }
  }
  const rows = projects
    .filter(
      (p) =>
        (!folder || stage === "Archived" || folder.projectIds.includes(p.id)) &&
        // Archived projects only show under the Archived filter.
        (stage === "All stages" ? p.stage !== "Archived" : stage === "Scheduled" || stage === "Posted" ? p.publish?.state === stage && p.stage !== "Archived" : p.stage === stage),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : (b.updatedAt || "").localeCompare(a.updatedAt || ""),
    );
  return (
    <main className="workspace-home">
      <div className="workspace-home-heading">
        <h1>Your videos</h1>
      </div>
      <div className="home-start-actions start-cards">
        {([
          ["record", "rec", "New recording", "Screen, camera, or both"],
          ["import", "imp", "Import video", "Bring in footage to edit"],
          ["page", "page", "Plan on Page", "Script and notes for agents"],
        ] as const).map(([intent, pic, title, hint]) => (
          <button key={intent} className="start-card" disabled={busy || !workspace} onClick={() => create(intent)}>
            <span className="start-card-pic"><img src={`./start/start-${pic}.webp`} alt="" draggable={false} /></span>
            <strong>{title}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>
      <div className="home-library-toolbar">
        <h2>
          {folder && stage !== "Archived" ? (
            <span className="home-crumb">
              <button onClick={clearFolder}>Projects</button>
              <i aria-hidden="true">›</i>
              <span className="home-crumb-folder" title={folder.name}>{folder.name}</span>
            </span>
          ) : stage === "Archived" ? "Archived" : "Projects"}
          <span className="count-pill">{rows.length}</span>
        </h2>
        <HomePick
          label="Filter stage"
          value={stage}
          onPick={setStage}
          shown={stage === "All stages" ? "Stage" : stage}
          options={[
            { value: "All stages", label: "All stages" },
            ...STAGES.filter((s) => s !== "Archived").map((s, i) => ({ value: s as string, label: s as string, divider: i === 0 })),
            { value: "Scheduled", label: "Scheduled" },
            { value: "Posted", label: "Posted" },
            { value: "Archived", label: "Archived", divider: true },
          ]}
        />
        <HomePick
          label="Sort projects"
          value={sort}
          onPick={setSort}
          options={[{ value: "recent", label: "Recently edited" }, { value: "name", label: "Name" }]}
        />
        <ViewSwitch value={view} onPick={setView} />
      </div>
      {lastRemoved && (
        <div className="home-dismiss-notice" role="status">
          <span>{lastRemoved.name} removed from list.</span>
          <button disabled={busy} onClick={() => void changeDismissal(lastRemoved, true)}>Undo</button>
        </div>
      )}
      <div className={`home-projects ${view}`}>
        {rows.map((p) => (
          <article className="home-project-card" key={p.id}
            onContextMenu={(e) => {
              if (busy || (e.target as HTMLElement).closest("input")) return;
              e.preventDefault();
              setMenu({ project: p, anchor: { x: e.clientX, y: e.clientY } });
            }}>
            <button
              className="home-project-cover"
              disabled={busy || !!p.unavailable}
              aria-label={`Open ${p.name}`}
              onClick={() => open(p.id)}
            >
              <HomePicture id={p.id} has={p.hasPreview && !p.unavailable} kind={p.kind} version={p.updatedAt} />
              <span className={`home-stage-badge ${p.publish?.state ? "pub-" + p.publish.state.toLowerCase() : ""}`}>
                {p.unavailable ? "Unavailable" : p.publish?.state || p.stage || "Planning"}
              </span>
              {(() => {
                const a = agentOn(agents, p.id);
                return a ? (
                  <span className={`home-agent-badge ${a.state}`}>
                    <AgentLogo name={a.client} />
                    {a.client} · {a.state === "ready" ? "ready for you" : a.state === "checking" ? "checking frames" : a.state === "idle" ? "on review notes" : "editing"}
                  </span>
                ) : null;
              })()}
            </button>
            <div className="home-project-detail">
              <div className={p.unavailable ? "home-project-name unavailable" : "home-project-name"}>
                {editing === p.id ? (
                  <input
                    aria-label="Rename project"
                    autoFocus
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={() => setEditing("")}
                    onFocus={(e) => e.target.select()}
                    onKeyDown={async (e) => {
                      if (e.key === "Escape") setEditing("");
                      if (e.key === "Enter" && name.trim()) {
                        if (await rename(p.id, name.trim())) setEditing("");
                      }
                    }}
                  />
                ) : (
                  <button
                    className="home-project-title"
                    disabled={busy || !!p.unavailable}
                    title={p.name}
                    onClick={(e) => {
                      if (e.detail > 1) return;
                      clearTimeout(opening.current);
                      opening.current = setTimeout(() => open(p.id), 250);
                    }}
                    onDoubleClick={() => startRename(p)}
                  >
                    {p.name}
                  </button>
                )}
                <button
                  className={`home-project-more ${menu?.project.id === p.id ? "on" : ""}`}
                  aria-label={`More actions for ${p.name}`}
                  aria-haspopup="menu"
                  aria-expanded={menu?.project.id === p.id}
                  title="More"
                  disabled={busy}
                  onClick={(e) => {
                    if (menu?.project.id === p.id) return setMenu(null);
                    setMenu({ project: p, anchor: { rect: e.currentTarget.getBoundingClientRect(), align: "right" } });
                  }}
                >
                  <ActionIcon name="more" size={16} />
                </button>
              </div>
              <span className={`home-stage-badge home-list-stage ${p.publish?.state ? "pub-" + p.publish.state.toLowerCase() : ""}`}>
                {p.unavailable ? "Unavailable" : p.publish?.state || p.stage || "Planning"}
              </span>
              <small>{p.updatedAt ? shortDate(p.updatedAt) : ""}</small>
            </div>
          </article>
        ))}
      </div>
      {menu && (
        <ProjectMenu
          project={menu.project}
          anchor={menu.anchor}
          busy={busy}
          send={send}
          onClose={() => setMenu(null)}
          onRename={() => startRename(menu.project)}
          onTrash={() => onTrash(menu.project)}
          extra={menu.project.unavailable ? (
            <>
              <button role="menuitem" disabled={busy} onClick={() => { const row = menu.project; setMenu(null); openFolder(row.id); }}>
                <ActionIcon name="folder" /><span>Locate folder…</span>
              </button>
              <button role="menuitem" disabled={busy} onClick={() => { const row = menu.project; setMenu(null); void changeDismissal(row); }}>
                <ActionIcon name="close" /><span>Remove from list</span>
              </button>
            </>
          ) : undefined}
        />
      )}
      {!rows.length && (
        <div className="home-empty-state">
          <span>▣</span>
          <h2>
            {projects.length
              ? "No matching projects"
              : "Your next video starts here"}
          </h2>
          <p>
            {projects.length
              ? "Try a different stage."
              : "Record something new or bring in your existing media."}
          </p>
        </div>
      )}
    </main>
  );
}


/** "18 Dec" (the year only when it is not this year). */
function shortDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
