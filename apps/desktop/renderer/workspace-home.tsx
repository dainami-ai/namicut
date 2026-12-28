import { Dialog } from "./layer";
import { useDialogFocus } from "./dialog-focus";
import React, { useRef, useState } from "react";
import { WORK_STAGES, type WorkStage } from "../../../packages/project-core/home-types";
import type { PageApp } from "../../../packages/project-core/page";
import { AgentLogo, agentOn, type AgentRow } from "./agents-ui";
import { ActionIcon, ProjectMenu, type MenuAnchor } from "./project-menu";
import { HomePicture, type ProjectKind } from "./home-picture";
import { HomePick, ViewSwitch, useHomeView } from "./home-toolbar";
import { HomeBoard } from "./home-board";
import { ChangeStageItem, StageChip, shortDate } from "./home-stage";
export type ProjectRow = {
  revision?: number;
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
  /** It has a finished video export. */
  hasFilm?: boolean;
  kind?: ProjectKind;
  /** Set when someone picked the stage (it stays until Auto); absent = the stage moves on its own. */
  stageSetBy?: "user" | "agent";
  /** The soonest post still to go out (Ready cards on the Board). */
  scheduledAt?: string;
  waiting?: string;
  waitingApps?: PageApp[];
  waitingWhen?: string;
  /** The exact sends the Board can approve. */
  waitingApprovals?: { reviewId: string; approvalKey: string; when: string | null; destinations: { app: PageApp; label?: string }[] }[];
  /** The picked Post cover: the project's picture (and its version). */
  picture?: string;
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
  const [bin,setBin] = useState<{id:string;name:string}[] | null>(null);
  const binRoot = useRef<HTMLDivElement>(null);
  useDialogFocus(binRoot,!!bin);
  const showBin = async () => setBin(await send("workspaceBin"));
  const [menu, setMenu] = useState<{ project: ProjectRow; anchor: MenuAnchor } | null>(null);
  const [view, setView] = useHomeView();
  const [sort, setSort] = useState("recent"),
    [editing, setEditing] = useState(""),
    [name, setName] = useState("");
  const [removed, setRemoved] = useState<ProjectRow[]>([]);
  const lastRemoved = removed[removed.length - 1];
  /** A stage picked in a menu or by a Board drag; "Auto" hands it back. The list reloads with the result. */
  async function setProjectStage(id: string, next: WorkStage | "Auto") {
    await send("projectStage", { id, stage: next });
    await send("projects");
  }
  /** Mark posted: a by-hand post record, so the project moves to Posted with no connection set up. */
  async function markPosted(id: string) {
    await send("markPosted", { id });
    await send("projects");
  }
  /** The Board's Approve: approves this project's waiting posts in the Posts queue. */
  async function approveWaiting(id: string) {
    const items = projects.find((p) => p.id === id)?.waitingApprovals?.map(({ reviewId, approvalKey }) => ({ reviewId, approvalKey })) ?? [];
    await send("reviewApprove", { items });
    await send("projects");
  }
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
  // Archived shows as a list; the Board is for the stages.
  const board = view === "board" && stage !== "Archived";
  const shownView = view === "board" && !board ? "grid" : view;
  const rows = projects
    .filter(
      (p) =>
        (!folder || stage === "Archived" || folder.projectIds.includes(p.id)) &&
        // Archived projects only show under the Archived filter. The Board shows every stage.
        (stage === "Archived" ? p.stage === "Archived" : p.stage !== "Archived" && (board || stage === "All stages" || p.stage === stage)),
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
        <button className="home-bin" onClick={showBin}><ActionIcon name="trash"/>Bin</button>
        {bin && <Dialog label="NamiCut Bin" className="modal trash-dialog" onClose={()=>setBin(null)}>
          <div ref={binRoot}>
            <h2>NamiCut Bin</h2>
            {bin.length===0 ? <p>Bin is empty</p> : <p>Project files stay on this drive and still use storage.</p>}
            <div className="home-bin-list">{bin.map(item=><div key={item.id}>
              <span>{item.name}</span>
              <button className="home-bin" disabled={busy} onClick={async()=>{
                if(await send("restoreProject",{workspace,id:item.id})) { await showBin(); await send("projects"); }
              }}>Restore</button>
            </div>)}</div>
            <div className="trash-actions"><button onClick={()=>setBin(null)}>Close</button></div>
          </div>
        </Dialog>}
        {!board && <HomePick
          label="Filter stage"
          value={stage}
          onPick={setStage}
          shown={stage === "All stages" ? "Stage" : stage}
          options={[
            { value: "All stages", label: "All stages" },
            ...WORK_STAGES.map((s, i) => ({ value: s as string, label: s as string, dot: s, divider: i === 0 })),
            { value: "Archived", label: "Archived", divider: true },
          ]}
        />}
        <HomePick
          label="Sort projects"
          value={sort}
          onPick={setSort}
          options={[{ value: "recent", label: "Recently edited" }, { value: "name", label: "Name" }]}
        />
        <ViewSwitch value={shownView} onPick={(v) => { setView(v); if (v === "board" && stage !== "All stages") setStage("All stages"); }} />
      </div>
      {lastRemoved && (
        <div className="home-dismiss-notice" role="status">
          <span>{lastRemoved.name} removed from list.</span>
          <button disabled={busy} onClick={() => void changeDismissal(lastRemoved, true)}>Undo</button>
        </div>
      )}
      {board ? (
        <HomeBoard rows={rows} busy={busy} menuId={menu?.project.id}
          open={open} approve={(id) => void approveWaiting(id)}
          setStage={setProjectStage} markPosted={markPosted}
          onMenu={(project, anchor) => setMenu(menu?.project.id === project.id ? null : { project, anchor })} />
      ) : (
      <div className={`home-projects ${shownView}`}>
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
              <HomePicture id={p.id} has={p.hasPreview && !p.unavailable} kind={p.kind} version={`${p.updatedAt ?? ""}|${p.picture ?? ""}`} />
              <StageChip stage={p.stage} unavailable={!!p.unavailable} />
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
              <span className="home-list-stage"><StageChip stage={p.stage} unavailable={!!p.unavailable} /></span>
              <small>{p.updatedAt ? shortDate(p.updatedAt) : ""}</small>
            </div>
          </article>
        ))}
      </div>
      )}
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
          ) : menu.project.stage !== "Archived" ? (
            <ChangeStageItem picked={menu.project.stageSetBy ? menu.project.stage : undefined} disabled={busy}
              onPick={(next) => { const row = menu.project; setMenu(null); void setProjectStage(row.id, next); }} />
          ) : undefined}
        />
      )}
      {!rows.length && (!board || !projects.length) && (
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
