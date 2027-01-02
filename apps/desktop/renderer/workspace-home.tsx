import { WorkspaceBin } from "./workspace-bin";
import React, { useEffect, useRef, useState } from "react";
import { WORK_STAGES, type WorkStage } from "../../../packages/project-core/home-types";
import type { PageApp } from "../../../packages/project-core/page";
import { AgentLogo, agentOn, type AgentRow } from "./agents-ui";
import { ActionIcon, ProjectMenu, type MenuAnchor } from "./project-menu";
import { HomePicture, type ProjectKind } from "./home-picture";
import { HomePick, ViewSwitch, useHomeView } from "./home-toolbar";
import { HomeBoard } from "./home-board";
import { FolderPath, MoveToItem } from "./folder-menu";
import { dragProps, useFolderDrop } from "./folder-drag";
import { FolderPiles, SearchPage, StartCards, type FolderActions } from "./home-folders";
import { openedTimes } from "./home-memory";
import { recentFirst } from "./folder-tree";
import type { Folders } from "./use-folders";
import type { HomeNav } from "./home-place";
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
  folders,
  nav,
  newVideoIn,
  removeFolder,
  listed,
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
  folders: Folders;
  /** Where you are on Home, and the ways to move. */
  nav: HomeNav;
  newVideoIn: (folderId: string) => void;
  removeFolder: (folderId: string) => void;
  /** The project list was read (not just remembered), so none means none. */
  listed: boolean;
}) {
  const { place, stage, setStage } = nav, { tree } = folders;
  const [menu, setMenu] = useState<{ project: ProjectRow; anchor: MenuAnchor; spot?: string } | null>(null);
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
  // `spot` is the card being renamed: a video can be in Recent and in Projects at once.
  const startRename = (p: ProjectRow, spot = p.id) => {
    clearTimeout(opening.current);
    setName(p.name);
    setEditing(spot);
  };
  const saveRename = async (p:ProjectRow, spot:string) => {
    if(pending.current.has(p.id)) return;
    const next=name.trim();
    if (!next || next===p.name) { setEditing(""); return; }
    pending.current.add(p.id);
    try {
      if (await rename(p.id,next)) setEditing(current=>current===spot?"":current);
    } finally {pending.current.delete(p.id)}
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
  const archived = stage === "Archived";
  const live = projects.filter((p) => p.stage !== "Archived");
  const folder = place.page === "folder" ? tree.get(place.id) : undefined;
  // A folder that is gone shows the front page.
  const page = place.page === "folder" && !folder ? "home" : place.page;
  const front = page === "home" && !archived;
  // No folders yet: the front page is the grid of every project.
  const sections = front && tree.folders.length > 0;
  const grid = archived || (page !== "search" && !sections && (!front || folders.ready));
  // A folder shows its folders first and then its own projects. The Board and a picked stage reach into them all.
  const split = !!folder && !board && stage === "All stages";
  const inside = folder && split ? tree.children(folder.id) : [];
  const naming = nav.naming !== undefined && nav.naming === (folder?.id ?? null);
  const loose = recentFirst(tree.direct(null), {});
  const scope = new Set((folder ? (split ? tree.direct(folder.id) : tree.all(folder.id)) : page === "loose" ? loose : live).map((p) => p.id));
  const rows = projects
    .filter((p) => archived ? p.stage === "Archived" : scope.has(p.id) && (board || stage === "All stages" || p.stage === stage))
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : (b.updatedAt || "").localeCompare(a.updatedAt || ""),
    );
  const [opened] = useState(() => openedTimes(workspace));
  const drop = useFolderDrop(folders, busy), {over,zone} = drop;
  const actions: FolderActions = { busy, newVideoIn, remove: removeFolder };
  const main = useRef<HTMLElement>(null);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [page, folder?.id, archived]);
  const previous = useRef(tree);
  useEffect(() => {
    if (!folders.ready) return;
    if (place.page === "folder" && !folder && previous.current.get(place.id)) {
      const parent = previous.current.trail(place.id).reverse().find(f=>tree.get(f.id));
      nav.go(parent ? {page:"folder",id:parent.id} : {page:"home"},stage);
    }
    previous.current = tree;
  },[tree,place,folders.ready]);
  const title = archived ? "Archived" : front ? "Projects" : (
    <FolderPath key={folder?.id || page} trail={folder ? tree.trail(folder.id) : []}
      name={folder?.name ?? (page === "loose" ? "Projects" : "All projects")}
      go={id=>nav.go(id ? {page:"folder",id} : {page:"home"})} drop={drop}/>
  );
  const bin = <WorkspaceBin key={workspace} workspace={workspace} projects={projects} busy={busy} send={send}/>;
  const newFolder = (parentId: string | null) => (
    <button className="home-pick home-new-folder" disabled={busy} onClick={() => nav.setNaming(parentId)}><ActionIcon name="folder" />New folder</button>
  );
  const notice = lastRemoved && (
    <div className="home-dismiss-notice" role="status">
      <span>{lastRemoved.name} removed from list.</span>
      <button disabled={busy} onClick={() => void changeDismissal(lastRemoved, true)}>Undo</button>
    </div>
  );
  const card = (p: ProjectRow, withFolder = false, row = "") => {
    const spot = row + p.id;
    return (
    <article className="home-project-card" key={p.id} {...dragProps({ kind: "project", id: p.id }, busy || editing === spot || p.stage === "Archived")}
      onContextMenu={(e) => {
        if (busy || (e.target as HTMLElement).closest("input")) return;
        e.preventDefault();
        setMenu({ project: p, spot, anchor: { x: e.clientX, y: e.clientY } });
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
          {editing === spot ? (
            <input
              aria-label="Rename project"
              autoFocus
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => void saveRename(p, spot)}
              onFocus={(e) => e.target.select()}
              onKeyDown={(e) => {
                if(e.nativeEvent.isComposing)return;
                if (e.key === "Escape") setEditing("");
                if (e.key === "Enter") void saveRename(p, spot);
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
              onDoubleClick={() => startRename(p, spot)}
            >
              {p.name}
            </button>
          )}
          <button
            className={`home-project-more ${menu?.spot === spot ? "on" : ""}`}
            aria-label={`More actions for ${p.name}`}
            aria-haspopup="menu"
            aria-expanded={menu?.spot === spot}
            title="More"
            disabled={busy}
            onClick={(e) => {
              if (menu?.spot === spot) return setMenu(null);
              setMenu({ project: p, spot, anchor: { rect: e.currentTarget.getBoundingClientRect(), align: "right" } });
            }}
          >
            <ActionIcon name="more" size={16} />
          </button>
        </div>
        <span className="home-list-stage"><StageChip stage={p.stage} unavailable={!!p.unavailable} /></span>
        <small>
            <span className="home-date">{p.updatedAt ? shortDate(p.updatedAt) : ""}</span>
            {withFolder && tree.folderOf(p.id) && <span className="home-in-folder" title={tree.path(tree.folderOf(p.id)!.id)}><ActionIcon name="folder" size={12} /><span>{tree.folderOf(p.id)!.name}</span></span>}
          </small>
      </div>
    </article>
    );
  };
  return (
    <main className="workspace-home" ref={main}>
      {front && <>
        <div className="workspace-home-heading"><h1>Your videos</h1></div>
        <StartCards big={listed && !live.length} disabled={busy || !workspace} create={create} />
      </>}
      {page === "search" && !archived && <SearchPage projects={live} opened={opened} folders={folders} nav={nav} actions={actions} card={(p) => card(p, true)} />}
      {!grid && notice}
      {sections && <>
        {live.length > 0 && <>
          <div className="home-row-head"><h2>Recent</h2><button className="home-see-all" onClick={() => nav.go({ page: "all" })}>See all {live.length}</button></div>
          <div className="home-recent">{recentFirst(live, opened).slice(0, 4).map((p) => card(p))}</div>
        </>}
        <div className="home-row-head"><h2>Folders</h2>{bin}{newFolder(null)}</div>
        <FolderPiles list={tree.children(null)} folders={folders} nav={nav} actions={actions} naming={naming ? null : undefined} />
        {loose.length > 0 && (
          <div className={`home-loose ${over === null ? "drop" : ""}`} {...zone(null)}>
            <div className="home-row-head"><h2>Projects</h2><button className="home-see-all" onClick={() => nav.go({ page: "loose" })}>See all {loose.length}</button></div>
            <div className="home-recent">{loose.slice(0, 4).map((p) => card(p, false, "loose:"))}</div>
          </div>
        )}
      </>}
      {grid && <>
        <div className="home-library-toolbar">
          <h2>{title}<span className="count-pill">{folder && split ? tree.all(folder.id).length : rows.length}</span></h2>
          <div className="home-library-actions">
          {bin}
          {folder && !archived && newFolder(folder.id)}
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
        </div>
        {notice}
        {folder && !archived && (inside.length > 0 || naming) && <>
          <div className="home-row-head"><h2>Folders<span className="count-pill">{inside.length}</span></h2></div>
          <FolderPiles list={inside} folders={folders} nav={nav} actions={actions} naming={naming ? folder.id : undefined} />
          {rows.length > 0 && <div className="home-row-head"><h2>Projects<span className="count-pill">{rows.length}</span></h2></div>}
        </>}
        {board ? (
          <HomeBoard rows={rows} busy={busy} menuId={menu?.project.id}
            open={open} approve={(id) => void approveWaiting(id)}
            setStage={setProjectStage} markPosted={markPosted}
            onMenu={(project, anchor) => setMenu(menu?.project.id === project.id ? null : { project, anchor })} />
        ) : (
          <div className={`home-projects ${shownView} ${page === "all" && !archived ? "in-folders" : ""}`}>{rows.map((p) => card(p, page === "all" && !archived))}</div>
        )}
        {!rows.length && !inside.length && !naming && (!board || !projects.length) && (
          <div className="home-empty-state">
            <span>▣</span>
            <h2>
              {!projects.length ? "Your next video starts here" : split ? "This folder is empty" : "No matching projects"}
            </h2>
            <p>
              {!projects.length ? "Record something new or bring in your existing media." : split ? "Move a project here or start a new one." : "Try a different stage."}
            </p>
          </div>
        )}
      </>}
      {menu && (
        <ProjectMenu
          project={menu.project}
          anchor={menu.anchor}
          busy={busy}
          send={send}
          onClose={() => setMenu(null)}
          onRename={() => startRename(menu.project, menu.spot)}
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
            <>
            <MoveToItem item={{ kind: "project", id: menu.project.id }} folders={folders} busy={busy} onDone={() => setMenu(null)} />
            <ChangeStageItem picked={menu.project.stageSetBy ? menu.project.stage : undefined} disabled={busy}
              onPick={(next) => { const row = menu.project; setMenu(null); void setProjectStage(row.id, next); }} />
            </>
          ) : undefined}
        />
      )}
    </main>
  );
}
