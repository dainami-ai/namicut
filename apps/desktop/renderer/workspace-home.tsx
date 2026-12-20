import React, { useRef, useState } from "react";
import { STAGES } from "../../../packages/project-core/home-types";
import { AgentLogo, agentOn, type AgentRow } from "./agents-ui";
import "./publish-pack.css";
import { AppIcon } from "./app-logos";
import { ActionIcon, ProjectMenu, type MenuAnchor } from "./project-menu";
export type ProjectRow = {
  id: string;
  name: string;
  updatedAt?: string;
  directory?: string;
  stage?: string;
  clips?: number;
  materials?: number;
  scenes?: number;
  takes?: number;
  sources?: number;
  unavailable?: string;
  relative?: string;
  missingFolder?: boolean;
  hasPreview?: boolean;
  exportCount?: number;
  hasFinal?: boolean;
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
  chooseWorkspace, location, chooseLocation, clearLocation,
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
  chooseWorkspace: () => void;
  location: string; chooseLocation: () => void; clearLocation: () => void;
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
  const [search, setSearch] = useState(""),
    [view, setView] = useState("grid"),
    [sort, setSort] = useState("recent"),
    [editing, setEditing] = useState(""),
    [name, setName] = useState("");
  const [removed, setRemoved] = useState<ProjectRow[]>([]);
  const lastRemoved = removed[removed.length - 1];
  const pending = useRef(new Set<string>());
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
        p.name.toLowerCase().includes(search.toLowerCase()) &&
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
        <div>
          <h1>Your videos</h1>
          <p className="file-path" title={workspace}>
            {workspace || "Choose where your projects live."}
          </p>
          {location && (
            <p className="file-path home-location" title={location}>
              New projects go to {location} · <button onClick={clearLocation}>Use default</button>
            </p>
          )}
        </div>
        <div className="workspace-home-actions">
          <button disabled={busy || !workspace} onClick={chooseLocation}>Choose project location…</button>
          <button disabled={busy} onClick={chooseWorkspace}>
            {workspace ? "Change workspace" : "Choose workspace"}
          </button>
        </div>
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
        <button disabled={!workspace || busy} onClick={() => openFolder()}>
          Open folder…
        </button>
        <input
          aria-label="Search projects"
          placeholder="Search projects…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Filter stage"
          value={stage}
          onChange={(e) => setStage(e.target.value)}
        >
          <option>All stages</option>
          {STAGES.filter((s) => s !== "Archived").map((s) => (
            <option key={s}>{s}</option>
          ))}
          <option>Scheduled</option>
          <option>Posted</option>
          <option>Archived</option>
        </select>
        <select
          aria-label="Sort projects"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="recent">Recently edited</option>
          <option value="name">Name</option>
        </select>
        <button
          aria-label="Grid view"
          className={view === "grid" ? "active" : ""}
          onClick={() => setView("grid")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" /></svg>
        </button>
        <button
          aria-label="List view"
          className={view === "list" ? "active" : ""}
          onClick={() => setView("list")}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4h11M2.5 8h11M2.5 12h11" /></svg>
        </button>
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
              if (busy || p.missingFolder || (e.target as HTMLElement).closest("input")) return;
              e.preventDefault();
              setMenu({ project: p, anchor: { x: e.clientX, y: e.clientY } });
            }}>
            <button
              className="home-project-cover"
              disabled={busy || !!p.unavailable}
              aria-label={`Open ${p.name}`}
              onClick={() => open(p.id)}
            >
              {p.hasPreview ? (
                <HomeCover id={p.id} />
              ) : (
                <span>▣</span>
              )}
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
                <div className={p.unavailable ? "home-project-name unavailable" : "home-project-name"}>
                  <button
                    disabled={busy || !!p.unavailable}
                    title={p.name}
                    onClick={() => open(p.id)}
                  >
                    {p.name}
                  </button>
                  {!p.missingFolder && <button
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
                  </button>}
                </div>
              )}
              <p>
                {p.unavailable
                  ? (p.missingFolder ? "Folder missing from its saved location." : "NamiCut couldn’t read this project.")
                  : `${p.clips || 0} clips · ${p.materials || 0} materials · ${p.hasFinal ? "Final selected" : p.exportCount ? `${p.exportCount} exports` : "No export yet"}`}
              </p>
              {!!p.publish?.apps.length && (
                <span className="home-pub-apps" aria-label={`Sent to ${p.publish.apps.map((a) => a.app).join(", ")}`}>
                  {p.publish.apps.map((a) => (
                    <AppIcon key={a.app} app={a.app} className={a.live ? "live" : ""} title={`${a.app}${a.live ? " · live" : ""}`} />
                  ))}
                </span>
              )}
              {p.unavailable && (
                <div className="home-unavailable-actions">
                  <button disabled={busy} onClick={() => openFolder(p.id)}>Locate folder…</button>
                  <button disabled={busy} onClick={() => void changeDismissal(p)}>Remove from list</button>
                </div>
              )}
              {p.updatedAt && (
                <small>
                  Edited{" "}
                  {new Date(p.updatedAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </small>
              )}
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
          onRename={() => {
            setName(menu.project.name);
            setEditing(menu.project.id);
          }}
          onTrash={() => onTrash(menu.project)}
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
              ? "Try a different name or stage."
              : "Record something new or bring in your existing media."}
          </p>
        </div>
      )}
    </main>
  );
}


function HomeCover({ id }: { id: string }) {
  const video = useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const el = video.current!;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      el.src = "nami-media://thumbnail/" + encodeURIComponent(id) + "#t=0.1";
      observer.disconnect();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeAttribute("src");
      el.load();
    };
  }, [id]);
  return <video ref={video} muted preload="metadata" />;
}
