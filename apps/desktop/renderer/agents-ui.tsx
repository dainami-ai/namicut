import { shortcuts } from "./shortcuts";
import { words } from "../../../packages/project-core/platform-words";
import { canCreate, projectRole, roles, type AgentRole, type AccessOptions } from "../../../packages/mcp/roles";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./agents.css";
import type { SetupHint } from "../agent-setup";
import type { AgentHost } from "../agent-directory";
import type { Connector } from "../agent-access";
import { manualSetup, projectScopeLabel, setupReference } from "../agent-formats";
import { onApp } from "./app-events";

/** One agent session as reported by the app. */
export type AgentRow = {
  id: string;
  client: string;
  projectId: string;
  projectName: string;
  state: "idle" | "editing" | "checking" | "ready" | "stopped";
  activity: string;
  lastContact: number;
  stopped: boolean;
  closed: boolean;
  task?: { projectId: string; packetId: string; noteIds: string[]; since: number };
  /** The app this agent's chat is in ("Terminal", "Codex", "Cloudroom"), when NamiCut could tell. */
  host?: string;
  /** Numbered name on its video ("Codex 2") and colour index. */
  label?: string;
  color?: number;
  /** Where it said it works (timeline microseconds), its team and helper name (editor_focus / editor_team). */
  area?: { start: number; end: number; name?: string; partId?: string };
  team?: { code: string; name: string; lead: boolean; paired?: boolean };
  helperName?: string;
};
const mmss = (us: number) => { const s = Math.max(0, Math.round(us / 1e6)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
/** "0:00–0:04 · Hook · " for a row with an area. */
const areaText = (r: AgentRow) => (r.area ? `${mmss(r.area.start)}–${mmss(r.area.end)}${r.area.name ? ` · ${r.area.name}` : ""} · ` : "");
export type ChangeEntry = {
  revision: number;
  at: string;
  author: { kind: "user" | "agent"; client?: string };
  summary: string;
  undone?: boolean;
  /** Clips an agent change touched (this run only), for Jump. */
  focus?: { clipIds: string[]; start: number };
  /** Receipt id; rows without one (older changes) can't be undone one by one. */
  id?: string;
  /** "undo"/"redo" rows take back or put back other changes; "takeover" moves ownership between agents. */
  kind?: "undo" | "redo" | "takeover";
  /** The change that took this one back; Redo is offered while set. */
  undoneBy?: string;
  /** Who made it, and who owns it now after a takeover ("Claude Code → Codex"). */
  madeBy?: string;
  ownedBy?: string;
  takeover?: { id: string; userSaid: string; from: string; changeIds: string[] };
};
/** NamiCut sitting beside an agent's chat ("show me in NamiCut"). */
export type BesideState = {
  library?: boolean;
  active: boolean; sessionId: string; host: string; client: string; mode: "" | "tiled" | "mini";
  movedAgent: boolean; hostVisible: boolean; blocked?: number[]; minAgentW?: number; ratio: number; side: "left" | "right"; trusted: boolean; onlyNami: boolean;
  ask: { host: string; client: string; video: string } | null;
};
export type BesideNoticeEvent = { text: string; undo?: boolean; backSessionId?: string; backLabel?: string };
type AgentApp = Omit<import("../agent-apps").AgentApp, "setupId"> & {
  pairSlot?: string;
  tracked: boolean;
  restart: boolean;
  manual?: false;
} & import("../agent-access").ConnectionStatus;
export const roleLabels = { viewer: "Viewer", editor: "Timeline only", full: "Editor" };
const roleHelp = { viewer: "Inspect timelines, transcripts and previews", editor: "Edit the timeline and work with helpers",
  full: "Edit, import media, create graphics and export" };
export type Permission = AccessOptions & { managed?: string; revision?: string;  id: string; slot: string; name: string; role?: AgentRole; projects?: string[] | "workspace"; sessions?: string[]; live?: boolean };
type Connection = AgentApp | import("../agent-access").ManualConnection;
type Send = (method: string, args?: any) => Promise<any>;

const LOGOS: Record<string, string> = {
  "Claude Code": "claude",
  Claude: "claude",
  "Claude Desktop": "claude",
  "VS Code": "vscode",
  "Muse Code": "meta",
  OpenCode: "opencode",
  Cursor: "cursor",
  Codex: "codex",
  Antigravity: "antigravity",
  Grok: "grok",
  Kimi: "kimi",
};
const STATE_TEXT: Record<AgentRow["state"], string> = {
  idle: "Connected",
  editing: "Editing",
  checking: "Checking frames",
  ready: "Ready for you",
  stopped: "Stopped",
};
/** Editing, checking frames, or holding review notes it has not answered yet. */
export const isWorking = (r: AgentRow) =>
  r.state === "editing" || r.state === "checking" || (r.state !== "stopped" && !!r.task?.noteIds.length);
const shows = (r: AgentRow) => r.state !== "stopped" && (r.state !== "idle" || isWorking(r));
/** The agent shown on a project: working first, then finished work waiting for the user. */
export function agentOn(rows: AgentRow[] | undefined, projectId: string | undefined) {
  const on = (rows || []).filter((r) => r.projectId === projectId && shows(r));
  return on.find(isWorking) || on[0];
}

export function ago(time: number | string) {
  const ms = Date.now() - (typeof time === "string" ? Date.parse(time) : time);
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s ago`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min ago`;
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)} h ago`;
  return new Date(time).toLocaleDateString();
}

/** The agent app's own logo; anything unknown gets a neutral agent mark. */
export function AgentLogo({ name, native, size = "small" }: { name?: string; native?: string; size?: "small" | "large" }) {
  const logo = name && Object.hasOwn(LOGOS, name) ? LOGOS[name] : undefined;
  return (
    <span className={`agent-logo ${size}`} aria-hidden="true">
      {native ? <img className="native-icon" src={native} alt="" /> : logo ? (
        <img src={`./agents/${logo}.svg`} alt="" />
      ) : name === "You" ? (
        <b>You</b>
      ) : (
        <svg viewBox="0 0 20 20">
          <rect x="4" y="6" width="12" height="10" rx="3" />
          <path d="M10 3v3M8 10h.01M12 10h.01M8 13h4" />
        </svg>
      )}
    </span>
  );
}

/** What the agent is doing, short enough for one line: "Editing · 4 s ago". What it changed is listed below. */
function stateLine(r: AgentRow) {
  const n = r.task?.noteIds.length || 0;
  if (r.state === "idle" && n) return `On ${n} review note${n === 1 ? "" : "s"} · ${ago(r.lastContact)}`;
  if (r.state === "ready" && r.activity) return `${r.activity} · ${ago(r.lastContact)}`;
  return `${STATE_TEXT[r.state]} · ${ago(r.lastContact)}`;
}
const tone = (r: AgentRow) => (isWorking(r) ? "editing" : r.state);

/** One row shape for every list: logo, a bold line, one grey line, and an optional button. */
function Item({ logo, title, sub, dot, action, stacked, note, className = "" }: { logo?: string; title: React.ReactNode; sub: React.ReactNode; dot?: string; action?: React.ReactNode; stacked?: boolean; note?: React.ReactNode; className?: string }) {
  return (
    <div className={`agent-item ${stacked ? "stacked" : ""} ${className}`}>
      <AgentLogo name={logo} />
      <div className="agent-item-text">
        <strong>{title}</strong>
        <small>
          {dot && <span className={`agents-dot ${dot}`} />}
          <span>{sub}</span>
        </small>
      </div>
      {action}
      {note}
    </div>
  );
}
/** "Can't undo "X": Codex changed the caption after (2 min ago: "…", c_…). …" → short line for a row. */
export const shortReason = (reason: string) =>
  reason.replace(/^(Error: )?Can't undo "[^"]*": /, "Can't undo: ").replace(/ \((\d+ (?:s|min|h) ago): "[^"]*", c_[a-f0-9]+\)/g, " ($1)");

/** Agents tab: this video, other videos, and the connection line. */
export function AgentsPanel({
  enabled,
  agents,
  projectId,
  changes,
  send,
  onView,
  onManage,
  onJump,
  besideSession = "",
}: {
  enabled: boolean;
  agents: AgentRow[];
  projectId?: string;
  changes: ChangeEntry[];
  /** Older props: each row now has its own Undo/Redo (by receipt), so these are unused. */
  canUndo?: boolean;
  send: Send;
  onView: (projectId: string) => void;
  onUndo?: () => void;
  onManage: () => void;
  onJump?: (focus: NonNullable<ChangeEntry["focus"]>) => void;
  /** The session NamiCut is sitting beside, if any. */
  besideSession?: string;
}) {
  const pull = (r: AgentRow) =>
    !shortcuts.mac ? null : besideSession === r.id ? (
      <button className="agents-beside on" disabled title={`NamiCut is beside ${r.host || r.client}`}>⧉ Beside</button>
    ) : (
      <button className="agents-beside" disabled={r.state === "stopped"} title={`Put NamiCut beside ${r.client}${r.host ? " in " + r.host : ""} and show this video`} onClick={() => void send("besidePull", { sessionId: r.id })}>⧉ Pull beside</button>
    );
  const where = (r: AgentRow) => (r.host ? `in ${r.host} · ` : "");
  const { apps } = useConnections(enabled);
  const [allChanges, setAllChanges] = useState(false);
  /** Why an Undo/Redo the user just pressed was refused, by change id (one line under that row). */
  const [reasons, setReasons] = useState<Record<string, string>>({});
  async function undoRow(c: ChangeEntry, action: "undo" | "redo") {
    if (!c.id || !projectId) return;
    const r = await send("changeUndo", { projectId, changeId: c.id, action }).catch((e: any) => ({ ok: false, reason: String(e?.message || e) }));
    setReasons((x) => {
      const next = { ...x };
      if (r?.ok) delete next[c.id!];
      else if (r) next[c.id!] = shortReason(String(r.reason || "Can't undo this change."));
      return next;
    });
  }
  if (!enabled)
    return (
      <div className="agents-panel">
        <div className="agents-empty">
          <AgentLogo size="large" />
          <strong>Let AI agents edit your videos</strong>
          <p>Connect an agent that supports local MCP.</p>
          <button className="primary" onClick={onManage}>Set up agents</button>
        </div>
      </div>
    );
  const here = agents.filter((r) => r.projectId === projectId && !(r.state === "idle" && r.closed));
  // Keep a lead and its helpers together as activity timestamps change.
  const grouped = new Map<string, AgentRow[]>();
  for (const row of here) {
    const key = row.team?.paired ? row.team.code : row.id;
    const group = grouped.get(key) ?? [];
    group.push(row);
    grouped.set(key, group);
  }
  const ordered = [...grouped.values()].flatMap(group => group.sort((a, b) =>
    Number(!!b.team?.lead) - Number(!!a.team?.lead) || (a.area?.start ?? 0) - (b.area?.start ?? 0)));
  // Connected chats on other videos are listed too (not only working ones), so Pull beside can reach them.
  const elsewhere = agents.filter((r) => r.projectId && r.projectId !== projectId && (shows(r) || (r.state === "idle" && !r.closed)));
  // Only what agents did (and takeovers): the user's own edits would bury them. Newest first. Undone rows stay,
  // greyed, with Redo; the "Undo: …" rows themselves are bookkeeping and stay out of the list.
  const byAgents = changes.filter((c) => (c.author.kind === "agent" || c.kind === "takeover") && c.kind !== "undo" && c.kind !== "redo").reverse();
  const listed = allChanges ? byAgents : byAgents.slice(0, 5);
  return (
    <div className="agents-panel">
      <div className="agents-section">This video</div>
      {!projectId ? (
        <p className="agents-note">Open a video to see who is working on it.</p>
      ) : (
        <div className="agents-card">
          {here.length ? (
            ordered.map((r) => (
              <Item
                key={r.id}
                logo={r.client}
                title={r.team?.paired ? (r.team.lead ? r.team.name + " · Lead" : r.helperName || r.label || r.client)
                  : `${r.label || r.client}${r.team?.lead ? " · lead" : ""}`}
                dot={tone(r)}
                sub={r.team?.paired
                  ? (r.area ? mmss(r.area.start) + "–" + mmss(r.area.end) : r.label || r.client) + " · " + STATE_TEXT[r.state]
                  : areaText(r) + where(r) + stateLine(r)}
                stacked
                action={
                  <div className="agent-actions">
                    {!r.team?.paired && pull(r)}
                    {r.state === "stopped" ? (
                      <button onClick={() => send("agentClear", { id: r.id })}>Clear</button>
                    ) : r.team?.paired && r.team.lead ? (
                      <button className="agents-stop" onClick={() => send("agentStop", { id: r.id, team: true })}>Stop team</button>
                    ) : (
                      <button className="agents-stop" onClick={() => send("agentStop", { id: r.id })}>Stop</button>
                    )}
                  </div>
                }
              />
            ))
          ) : (
            <p className="agents-note">No agent on this video.</p>
          )}
        </div>
      )}
      {projectId && (
        <>
          <div className="agents-section">
            Agent changes
            {byAgents.length > 5 && (
              <button className="agents-link" onClick={() => setAllChanges(!allChanges)}>
                {allChanges ? "Show fewer" : `Show all (${byAgents.length})`}
              </button>
            )}
          </div>
          {/* The full list scrolls inside its own box, so the rest of the tab stays in place. */}
          <div className={`agents-card ${allChanges ? "agents-scroll" : ""}`}>
            {listed.length ? (
              listed.map((c) =>
                c.kind === "takeover" ? (
                  <Item
                    key={c.id || `${c.revision}-${c.at}`}
                    logo={c.author.client || "Agent"}
                    className={`agent-change takeover ${c.undone ? "undone" : ""}`}
                    title={c.summary}
                    sub={c.undone ? `Takeover undone · ${ago(c.at)}` : `You said: “${c.takeover?.userSaid || ""}” · ${ago(c.at)}`}
                    stacked={!c.undone}
                    action={!c.undone && c.takeover ? (
                      <div className="agent-actions">
                        <button onClick={() => void send("takeoverUndo", { projectId, takeoverId: c.takeover!.id })} title="Give these changes back to the earlier agent">Undo takeover</button>
                      </div>
                    ) : undefined}
                  />
                ) : (
                  <Item
                    key={c.id || `${c.revision}-${c.at}`}
                    logo={c.author.client || "Agent"}
                    className={`agent-change ${c.undone ? "undone" : ""}`}
                    title={c.summary}
                    sub={`${c.madeBy || c.author.client || "Agent"}${c.ownedBy ? ` → ${c.ownedBy}` : ""} · ${ago(c.at)}`}
                    stacked={!!(c.id || c.focus)}
                    action={c.id || c.focus ? (
                      <div className="agent-actions">
                        {c.focus && onJump && !c.undone && (
                          <button onClick={() => onJump(c.focus!)} title="Go to this change on the timeline">Jump</button>
                        )}
                        {c.id && !c.undone && <button onClick={() => void undoRow(c, "undo")} title="Undo just this change">Undo</button>}
                        {c.id && c.undone && c.undoneBy && <button onClick={() => void undoRow(c, "redo")} title="Put this change back">Redo</button>}
                      </div>
                    ) : undefined}
                    note={c.id && reasons[c.id] ? <p className="agent-change-reason">{reasons[c.id]}</p> : undefined}
                  />
                ),
              )
            ) : (
              <p className="agents-note">No agent has changed this video yet.</p>
            )}
          </div>
        </>
      )}
      {projectId && <PreviewsSection projectId={projectId} send={send} />}
      <div className="agents-section">Other videos</div>
      {elsewhere.length ? (
        <div className="agents-card">
          {elsewhere.map((r) => (
            <Item
              key={r.id}
              logo={r.client}
              title={r.projectName || "A video"}
              dot={tone(r)}
              sub={`${r.client} ${r.host ? "in " + r.host : ""} · ${stateLine(r)}`}
              stacked
              action={
                <div className="agent-actions">
                  {pull(r)}
                  <button onClick={() => onView(r.projectId)}>View</button>
                </div>
              }
            />
          ))}
        </div>
      ) : (
        <p className="agents-note">None right now.</p>
      )}
      <div className="agents-footer">
        <span className="agents-dot editing" />
        <span>Access on</span>
        <span className="agents-logos">
          {apps.filter(a => a.live).map(a => <AgentLogo key={a.id} name={a.name} />)}
        </span>
        <span className="agents-space" />
        <button onClick={onManage}>Manage</button>
      </div>
    </div>
  );
}

/** Bar above the video when an agent is on it. */
export function AgentBar({
  row,
  lastChange,
  onSeeChanges,
  onReview,
  onStop,
  onPull,
  beside = false,
}: {
  row: AgentRow;
  lastChange?: string;
  onSeeChanges: () => void;
  onReview: () => void;
  onStop: () => void;
  onPull?: () => void;
  /** NamiCut is already beside this agent's chat. */
  beside?: boolean;
}) {
  const ready = row.state === "ready";
  const long = ready ? "finished work on this video" : row.state === "checking" ? "is checking this video" : row.state === "idle" ? "is working on your review notes" : "is editing this video";
  const short = ready ? "done" : row.state === "checking" ? "checking" : row.state === "idle" ? "on your notes" : "editing";
  // One line at any width: the sentence shortens ("Claude · editing"), "Last: …" drops first, and
  // the buttons keep their size (layout follows the video box's width, see agents.css).
  return (
    <div className={`agent-bar ${row.state}`} role="status" title={`${row.client} ${long}`}>
      <span className="agent-bar-dot" aria-hidden="true" />
      <AgentLogo name={row.client} />
      <span className="agent-bar-text">
        <strong>{row.client}</strong>
        <span className="agent-bar-long"> {long}</span>
        <span className="agent-bar-short"> · {short}</span>
      </span>
      {lastChange && <span className="agent-bar-last">Last: “{lastChange}”</span>}
      <span className="agents-space" />
      {onPull && !beside && row.state !== "stopped" && (
        <button onClick={onPull} title={`Put NamiCut beside ${row.client}${row.host ? " in " + row.host : ""}`}>⧉<span className="agent-bar-label"> Beside</span></button>
      )}
      <button onClick={ready ? onReview : onSeeChanges}>{ready ? "Check" : "Changes"}</button>
      {!ready && <button className="agents-stop" onClick={onStop}>Stop</button>}
    </div>
  );
}

const connectionIcons = {
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5M12 7v.5",
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  viewer: "M2 12Q12 -4 22 12Q12 28 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  editor: "M4 16 17 3 Q18 2 20 4 T21 7 L8 20 3 21Z M15 5 19 9",
  full: "M7 3h10q4 0 4 4v10q0 4-4 4H7q-4 0-4-4V7q0-4 4-4z M10 8l6 4-6 4z",
  folder: "M3 7V5a1 1 0 0 1 1-1h5l2 3h9q1 0 1 1v10q0 2-2 2H5q-2 0-2-2Z",
  lock: "M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3",
  shield: "M12 2.4 20 5.5v6.1c0 4.7-3.4 8-8 10-4.6-2-8-5.3-8-10V5.5z M12 10v4",
  copy: "M9 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 1",
  link: "M10 14l4-4M8 11l-2 2a4 4 0 0 0 6 6l2-2M16 13l2-2a4 4 0 0 0-6-6l-2 2",
  plus: "M5 12h14M12 5v14",
  next: "M9 5l7 7-7 7",
  close: "M6 6l12 12M18 6L6 18",
  pair: "M3 6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 4v16",
  settings: "M3 7h5m4 0h9M10 5a2 2 0 110 4 2 2 0 010-4M3 17h10m4 0h4M15 15a2 2 0 110 4 2 2 0 010-4",
};
function mark(icon: keyof typeof connectionIcons) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={connectionIcons[icon]} /></svg>;
}

export function useConnections(listen: boolean, workspace = "") {
  const [apps, setApps] = useState<Connection[]>([]);
  const [permissions, setPermissions] = useState<Permission[] | null>();
  const [handoffs, setHandoffs] = useState<SetupHint[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!listen) return;
    let disposed = false, request = 0;
    const refresh = async () => {
      const id = ++request;
      const rows = await window.nami.call("agentApps", { progress: true }).catch(() => null);
      if (disposed || id !== request) return;
      setLoadError(!rows);
      if (rows) {
        setApps([...rows.managed, ...rows.manual]);
        setHandoffs(rows.handoffs);
        setPermissions(rows.restricted ? [...rows.pending, ...rows.approvals] : null);
      }
    };
    void refresh();
    let update: ReturnType<typeof setTimeout> | undefined;
    const off = onApp(e => {
      if (e.type === "agentConnection" && !update)
        update = setTimeout(() => { update = undefined; void refresh(); }, 150);
    });
    window.addEventListener("focus", refresh);
    const timer = setInterval(refresh, 30000);
    return () => { disposed = true; clearTimeout(update); off(); window.removeEventListener("focus", refresh); clearInterval(timer); };
  }, [listen, reload, workspace]);
  return { apps, handoffs, permissions, loadError, refresh: () => setReload(x => x + 1) };
}

function AgentOptions({name, children}: {name:string; children:React.ReactNode}) {
  const popup = useRef<HTMLDivElement>(null);
  const id = React.useId();
  return <>
    <button className="connect-more" aria-label={"Options for " + name} popoverTarget={id}
      onClick={e => {
        const menu = popup.current!;
        const rect = e.currentTarget.getBoundingClientRect();
        const below = innerHeight - rect.bottom >= 228;
        menu.style.right = Math.max(8, innerWidth - rect.right) + "px";
        menu.style.top = below ? rect.bottom + 4 + "px" : "auto";
        menu.style.bottom = below ? "auto" : innerHeight - rect.top + 4 + "px";
      }}>•••</button>
    <div className="agent-options" popover="auto" id={id} ref={popup}
      onClick={e => { if ((e.target as Element).closest("button")) popup.current?.hidePopover(); }}
      onKeyDown={e => e.stopPropagation()}>{children}</div>
  </>;
}

type Sheet =
  | { action:"Active sessions" | "Connection details"; key:string; name:string }
  | { action: "Limit agent access" }
  | { action: "Permissions" | "Revoke access"; permission: Permission }
  | { action: "Add agent" | "Find an agent" | "Advanced" | "Side by side" | "Enable access" | "Connect via MCP" }
  | { action: "Connect" | "Reconnect" | "Track activity" | "Remove setup"; app: AgentApp }
  | { action: "Open installer" | "Manual setup" | "Practice profile"; host: AgentHost }
  | { action: "MCP setup"; text: string; file: string; config: Connector; host?: AgentHost };

function approvalStatus(p: Permission, project?: string) {
  if (!p.role || !p.projects) return "Waiting for approval";
  const access = { ...p, role:p.role, projects:p.projects };
  const role = project ? projectRole(access, project) : p.role;
  const state = p.live ? "Connected" : "Ready";
  if (!role) return state + " · Video not shared";
  if (p.projects !== "workspace" && !p.rules?.some(r => r.role !== "none") &&
      !p.projects.some(id => projectRole(access, id))) {
    return state + (canCreate(access) ? " · New projects only" : " · No projects");
  }
  return state + " · " + roleLabels[role];
}

function ConnectionLabel({ name, status, reference, children }: { children?:React.ReactNode; name:string; status:string; reference?:string }) {
  const signal = status.split(" · ")[0];
  return <div className="connection-label">
    <strong title={name}>{name}{children}{reference && <span className="permission-id">{reference}</span>}</strong>
    <small role="status" data-status={signal} title={status}>{status}</small>
  </div>;
}

export function ConnectAgents({ agents, enabled, workspace, send, chooseWorkspace, initialProject }: {
  agents:AgentRow[];
  initialProject?: string;
  enabled: boolean;
  workspace: string;
  send: Send;
  chooseWorkspace: () => void;
}) {
  const { apps, handoffs, permissions, loadError, refresh } = useConnections(true, workspace);
  const [projects, setProjects] = useState<{id:string; name:string}[]>([]);
  const [search, setSearch] = useState("");
  const [allowCreate, setAllowCreate] = useState(false);
  const anchor = useRef("");
  const matches = projects.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const [selected, setSelected] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [newName, setNewName] = useState("");
  const [role, setRole] = useState<AgentRole>("viewer");
  const [options, setOptions] = useState<AccessOptions>({});
  const [expanded, setExpanded] = useState(false);
  const restricted = permissions !== null;
  const assigned = (a: Connection) => permissions?.find(p => a.manual ? a.id.startsWith("manual:" + p.slot + ":") : a.pairSlot === p.slot);
  const [hosts, setHosts] = useState<AgentHost[]>([]);
  const [retry, setRetry] = useState<{value: string; label: string}>();
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  function notify(message: string) {
    window.clearTimeout(toastTimer.current);
    setToast(message);
    if (message) toastTimer.current = window.setTimeout(() => setToast(""), message.length>65 ? 8000 : 3000);
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const [sheet, setSheet] = useState<Sheet>();
  const [details, setDetails] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const label = workspace?.split(/[/\\]/).pop() || workspace;
  const managed = apps.filter((a): a is AgentApp => !a.manual);
  const unavailable = working || loadError || permissions === undefined;
  const installed = managed.filter(a => a.installed && !a.connected && !a.problem && a.available);
  const visible = apps.filter(a => a.manual ? !restricted : a.connected || a.problem || (a.installed && a.available));
  const nativeIcon = (name: string) => hosts.find(h => h.name === name)?.icon;
  const pending = handoffs.filter(h => !hosts.some(host => host.name === h.name && host.installedExtension));
  const availableHosts = hosts.filter(h => !h.installedExtension && !pending.some(p => p.name === h.name) &&
    ![...visible, ...installed].some(a => a.name === h.name));
  const installedDesktop = hosts.find(h => h.installedExtension && !visible.some(a => a.name === h.name));
  const upgrade = restricted && installedDesktop?.needsExtensionUpdate ? installedDesktop : undefined;
  const updateButton = upgrade && <button className="permission-role" disabled={working || !enabled || loadError}
    onClick={() => open({action:"Open installer", host:upgrade})}>Update extension</button>;
  const host = sheet && "host" in sheet ? sheet.host : undefined;
  const target = sheet && "app" in sheet ? sheet.app : undefined;
  const configured = managed.filter(a => a.connected && a.id !== target?.id).map(a => a.name);
  const action = sheet?.action;
  const reference = (slot: string) => setupReference(slot, permissions ?? []);
  const otherSetup = (p: Permission) => managed.some(a => !!a.pairSlot && a.name === p.name && a.pairSlot !== p.slot);
  const identify = (p: Permission) => otherSetup(p) || (!p.role && !p.managed) || permissions?.some(other => other.id !== p.id && other.name === p.name);
  const permission = sheet && "permission" in sheet ? sheet.permission : undefined;
  const prepare = async (row: Permission) => {
    const available = await window.nami.call("agentPermissions", { action: "projects", workspace });
    setProjects(available);
    const verified = !!row.managed;
    setRole(row.role || (verified ? "full" : "viewer"));
    setAllowCreate(row.role && row.projects ? canCreate({ ...row, role: row.role, projects: row.projects }) : verified && !initialProject);
    setSearch(""); anchor.current = "";
    setOptions({ library: row.library, posting: row.posting, folder: row.folder });
    setNewName("");
    setExpanded(true);
    setAll(row.projects === "workspace");
    setSelected(Array.isArray(row.projects) ? row.projects.filter(id => available.some((p: any) => p.id === id))
      : !row.role && initialProject && available.some((p:any) => p.id === initialProject) ? [initialProject] : []);
    open({action:"Permissions", permission:row});
  };
  const choose = (row: Permission) => void run(() => prepare(row));
  function managedChoice(a: AgentApp): Permission {
    return { id:"", slot:a.pairSlot!, name:a.name, managed:a.id, revision:a.revision };
  }
  const requestOnly = role === "viewer" && !all && !selected.length && !permission?.rules?.length;
  const change = (action: "switch" | "approve" | "revoke") => void run(async () => {
    await window.nami.call("agentPermissions", { action, workspace, enabled, confirm: true,
      id: permission?.id, slot: permission?.slot, managed: permission?.managed, revision: permission?.revision,
      version: permission?.policyVersion, requestOnly, createProjects: role === "full" && allowCreate, projects: all ? "workspace" : selected, role, ...(role === "full" ? options : {}) });
    open();
    if (action === "approve" && permission && !permission.role) {
      notify(permission.name + " is ready. Ask it to list your NamiCut projects.");
    } else notify(action === "switch" ? "Shared access ended" : action === "approve" ? "Permissions saved" : "Access removed");
  });
  const remove = action === "Remove setup";
  const install = action === "Open installer";
  const practice = action === "Practice profile";
  const availableCount = installed.length + availableHosts.length;
  const waitingForClaude = pending.some(h => h.name === "Claude Desktop");
  useEffect(() => {
    let cancelled = false;
    const detect = async () => {
      const result = await window.nami.call("agentDirectory", {}).catch(() => []);
      if (!cancelled) setHosts(result);
    };
    void detect();
    window.addEventListener("focus", detect);
    const timer = waitingForClaude ? setInterval(detect, 3000) : undefined;
    return () => { cancelled = true; clearInterval(timer); window.removeEventListener("focus", detect); };
  }, [action === "Add agent", waitingForClaude]);
  const open = (next?: Sheet) => { notify(""); setRetry(undefined); setCheck(""); setError(""); setSheet(next); };
  const close = () => { if (!working) open(); };
  const reconnect = (p: Permission) => void run(async () => {
    await window.nami.call("agentPermissions", { action:"reconnect", workspace, enabled, confirm:true, id:p.id, slot:p.slot });
    setDetails("");
    notify("Refresh requested. If tools are missing, start a new session in " + p.name + ".");
  });
  const info = sheet && "key" in sheet ? sheet : undefined;
  const current = visible.find(a => a.id === info?.key);
  const policy = current ? assigned(current) : permissions?.find(p => p.id === info?.key);
  const sessions = policy?.sessions ?? current?.sessions ?? [];
  function controls(name:string, key:string, p?:Permission, a?:Connection) {
    const ids = p?.sessions ?? a?.sessions ?? [];
    const view = () => open({action:"Active sessions", key, name});
    return <AgentOptions name={name}>
      {!!ids.length && <button onClick={view}>{mark("pair")}View sessions</button>}
      {p?.role && !otherSetup(p) && <button disabled={unavailable || !enabled} onClick={() => reconnect(p)}>{mark("refresh")}Refresh tools</button>}
      <button onClick={() => open({action:"Connection details", key, name})}>{mark("info")}Connection details</button>
      {p?.slot === "desktop" && upgrade && <button disabled={working || !enabled} onClick={() => choose(p)}>{mark("settings")}Manage access</button>}
      {a && !a.manual && !restricted && a.connected && a.available && !a.tracked && !a.outdated &&
        <button disabled={working} onClick={() => open({action:"Track activity",app:a})}>{mark("link")}Track activity</button>}
      {p?.role && <button className="danger" disabled={working || !enabled} onClick={() => open({ action:"Revoke access", permission:p })}>{mark("lock")}Revoke access</button>}
      {a && !a.manual && a.connected && !a.problem && a.available &&
        <button className="danger" disabled={working} onClick={() => open({action:"Remove setup", app:a})}>{mark("trash")}Remove setup</button>}
    </AgentOptions>;
  }
  function badge(name:string, key:string, ids?:string[]) {
    return ids && ids.length > 1 && <button className="session-count"
      onClick={() => open({action:"Active sessions", key, name})}>{ids.length} sessions</button>;
  }
  const showing = !!sheet;
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => node.close();
  }, [showing]);
  useLayoutEffect(() => {
    if (sheet) dialog.current?.querySelector<HTMLElement>("h3")?.focus();
  }, [sheet]);

  async function run(task: () => Promise<void>) {
    setWorking(true);
    notify("");
    setError("");
    try { await task(); }
    catch (e) {
      setCheck("");
      setError(String(e).replace(/^.*?Error invoking remote method 'nami:call': Error: /, ""));
    } finally {
      setWorking(false);
      refresh();
    }
  }
  function confirm() {
    void run(async () => {
      if (target) {
        await send(remove ? "agentDisconnect" : "agentConnect",
          { id: target.id, revision: target.revision, workspace, enabled });
        setDetails("");
        if (restricted && !remove) {
          const next = await window.nami.call("agentApps", { progress:true });
          const managed = next.managed.find((a:AgentApp) => a.id === target.id);
          if (managed?.pairSlot) return prepare(managedChoice(managed));
        }
      } else if (install) {
        await send("agentInstall", { workspace, enabled, installer: host?.installer, update: host?.needsExtensionUpdate });
      } else {
        if (!enabled) await send("mcp", { enabled: true, workspace });
        if (action === "Connect via MCP" || action === "Manual setup") {
          const raw = await send("agentConfig", { client: "json", workspace });
          const config: Connector = JSON.parse(raw).mcpServers.namicut;
          const setup = manualSetup(host?.name ?? "", config);
          open({ action: "MCP setup", ...setup, config, host });
          await copy(setup.text, "Setup");
          return;
        }
      }
      open();
      setDetails("");
      add.current?.focus();
    });
  }
  async function copy(value: string, label: string) {
    try {
      await window.nami.call("agentCopy", { text: value, workspace });
      setRetry(undefined);
      notify(label + " copied");
    } catch {
      setRetry({ value, label });
      setError(label === "CLI command" ? "Couldn’t copy the command. Try again." :
        "Couldn’t copy. Try again or select the text in Setup details.");
    }
  }
  const notice = error ? <p className="connect-error" role="alert">{error}</p> :
    check && <p className="connect-foot" role="status">{check}</p>;
  const field = (key: string, value: string) => <div className="connect-field" key={key}>
    <label>{key}<input readOnly value={value} onFocus={e => e.currentTarget.select()} /></label>
    <button disabled={working} onClick={() => void run(() => copy(value, key))}>Copy</button>
  </div>;
  const config = sheet?.action === "MCP setup" ? sheet.config : undefined;
  const title = permission ? (action === "Revoke access" ? "Revoke access for " + permission.name + "?" : permission.name) : target ? (remove ? "Remove setup for " : action === "Track activity" ? "Track activity for " : action + " ") + target.name + "?"
    : install && host?.needsExtensionUpdate ? "Update the NamiCut extension?"
    : install ? "Connect " + host?.name + "?"
    : practice ? "Claude Desktop"
    : action === "Manual setup" ? "Set up " + host?.name
    : action === "MCP setup" ? (host?.name ?? "Connect via MCP") : action;
  const installRow = (h: AgentHost) => <div key={h.name} data-host={h.name} className="agents-row">
    <AgentLogo name={h.name} native={h.icon}/><strong>{h.name}</strong>
    <button onClick={() => open({action: h.installer ? "Open installer" :
      h.name === "Claude Desktop" ? "Practice profile" : "Manual setup", host:h})}>
      {h.installer ? "Connect" : h.name === "Claude Desktop" ? "How to" : "Set up"}
    </button>
  </div>;
  const manual = <button className="connect-universal" onClick={() => open({action:"Connect via MCP"})}>
    <img alt="" src="./agents/mcp.svg" width="22" height="22" />Connect via MCP{mark("next")}
  </button>;
  return (
    <div className="connect-agents">
      <div className="connect-access">
        {mark("shield")}
        <div><strong>Agent access</strong><small title={workspace}>{workspace ? restricted ? label : label + " · All projects" : "Choose a workspace first"}</small></div>
        <button className={`connect-toggle ${enabled ? "on" : ""}`} role="switch" aria-checked={enabled}
          aria-label="Agent access" disabled={!workspace || working}
          onClick={() => enabled ? void run(async () => { await send("mcp", { enabled: false, workspace }); }) : open({ action: "Enable access" })} />
      </div>
      {workspace && permissions === null && <button className="permission-switch" disabled={working} onClick={() => open({ action:"Limit agent access" })}>
        Limit access by app {mark("next")}</button>}
      {loadError && <div className="connect-details" role="alert">Couldn’t load access.<button onClick={refresh}>Retry</button></div>}
      {permissions?.filter(p => !visible.some(a => assigned(a)?.id === p.id)).map(p =>
        <div className="connect-tile" key={p.id}><div className="agents-row">
          <AgentLogo name={p.name} native={nativeIcon(p.name)}/>
          <ConnectionLabel name={p.name} reference={identify(p) ? reference(p.slot) : undefined}
            status={!enabled ? "Paused" : p.slot === "desktop" && upgrade ? "Update required" : otherSetup(p) && !p.live ? "Different setup" : approvalStatus(p, initialProject)}>{badge(p.name,p.id,p.sessions)}</ConnectionLabel>
          {p.slot === "desktop" && upgrade ? updateButton :
            <button className="permission-role" disabled={unavailable || !enabled} onClick={() => choose(p)}>
              {p.role ? "Manage access" : "Review access"}</button>}
          {controls(p.name,p.id,p)}
        </div>
        </div>)}
      {pending.filter(h => !permissions?.some(p => p.name === h.name)).map(h => {
        const app = hosts.find(row => row.name === h.name);
        const status = !enabled ? "Paused" : h.step === "ready" ? "Awaiting first call" : "Awaiting approval";
        return <div className="connect-tile" key={h.id} data-handoff={h.name}>
          <div className="agents-row">
            <AgentLogo name={h.name} native={app?.icon} />
            <ConnectionLabel name={h.name} status={status}/>
            <button className="permission-role" aria-expanded={details === h.id} onClick={() => setDetails(details === h.id ? "" : h.id)}>Finish setup</button>
          </div>
          {details === h.id && <div className="connect-details">
            {enabled && <span>{h.step === "ready" ? "Ask " + h.name + " to list your NamiCut projects." :
              "Approve NamiCut in " + h.name + ". If installed, ask it to list your projects."}</span>}
            {app?.installer && h.step === "approval" && <button disabled={working}
              onClick={() => open({ action: "Open installer", host: app })}>Reopen installer</button>}
            <button disabled={working} onClick={() => void run(async () => {
              await send("agentDismiss", { id: h.id, workspace });
              setDetails("");
            })}>Dismiss</button>
          </div>}
        </div>;
      })}
      {installedDesktop && !permissions?.some(p => p.slot === "desktop") && <div className="connect-tile"><div className="agents-row">
        <AgentLogo name={installedDesktop.name} native={installedDesktop.icon}/>
        <ConnectionLabel name={installedDesktop.name} status={!enabled ? "Paused" : upgrade ? "Update required" : "Extension installed"}/>
        {updateButton || <button className="permission-role" disabled={!enabled} aria-expanded={details === "desktop"}
          onClick={() => setDetails(details === "desktop" ? "" : "desktop")}>Finish setup</button>}
      </div>{!upgrade && details === "desktop" && <div className="connect-details">
        <span>Enable NamiCut in Claude Desktop, then ask it to list your projects. Review access here when it appears.</span>
        <button onClick={refresh}>Check again</button>
      </div>}</div>}
      {visible.map(a => {
        const grant = assigned(a);
        const needsSetup = !a.manual && !a.connected && !a.problem;
        const needsHelp = !a.manual && (!!a.problem || (!a.available && !grant));
        const repair = !a.manual && !needsHelp && a.connected && (a.outdated || (restricted && !a.tracked));
        const status = !enabled ? "Paused" : needsHelp || repair ? "Needs attention" : needsSetup ? "Not connected"
          : grant ? approvalStatus(grant, initialProject)
          : restricted ? "Not approved" : a.live ? "Connected" : a.lastUsed ? "Last used " + ago(a.lastUsed) : "Configured";
        const namesakes = visible.filter(row => row.name === a.name && !!row.manual === !!a.manual);
        const name = namesakes.length > 1 ? a.name + " " + (namesakes.indexOf(a) + 1) : a.name;
        return <div className="connect-tile" key={a.id} data-agent={a.manual ? "manual" : a.id}>
          <div className="agents-row">
            <AgentLogo name={a.name} native={nativeIcon(a.name)} />
            <ConnectionLabel name={name} status={status} reference={grant && identify(grant) ? reference(grant.slot) : undefined}>{badge(name,a.id,grant?.sessions ?? a.sessions)}</ConnectionLabel>
            {needsHelp ? <button className="permission-role" disabled={working} onClick={() => open({action:"Connection details",key:a.id,name})}>Resolve</button>
            : needsSetup || repair ? <button className="permission-role" disabled={unavailable || !workspace}
                onClick={() => open({action:repair ? "Reconnect" : "Connect", app:a})}>{repair ? "Reconnect" : "Connect"}</button>
            : grant ? <button className="permission-role" disabled={unavailable || !enabled}
                onClick={() => choose(!grant.role && !a.manual && a.pairSlot && a.available
                  ? { ...managedChoice(a), id:grant.id } : grant)}>
                {grant.role ? "Manage access" : "Review access"}</button>
            : !a.manual && restricted && a.pairSlot && <button className="permission-role" disabled={unavailable || !enabled}
                onClick={() => choose(managedChoice(a))}>Give access</button>}
            {controls(name,a.id,grant,a)}
          </div>
        </div>;
      })}
      <button className="connect-add" ref={add} disabled={working} onClick={() => workspace ? open({action:"Add agent"}) : chooseWorkspace()}>
        {mark("plus")}{workspace ? "Add agent" : "Choose workspace"}
      </button>
      {!sheet && notice}
      {!sheet && toast && <div className="connect-foot" role="status">{toast}</div>}
      <div className="connect-footer">
        {/Mac/.test(navigator.platform) && <button onClick={() => open({action:"Side by side"})}>{mark("pair")}Side by side</button>}
        <button onClick={() => open({action:"Advanced"})}>{mark("settings")}Advanced</button>
      </div>
      {sheet && <dialog ref={dialog} className="connect-sheet" aria-labelledby="connect-question"
        onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); close(); }}>
        <header><div>
          {(practice || install || config || action === "Connect via MCP" || action === "Manual setup") &&
            <div className="connect-pair" aria-hidden="true">
              <img src="./brand-mark.svg" alt="" />
              <span>{mark("link")}</span>
              {host ? <AgentLogo name={host.name} native={host.icon}/> : <img src="./agents/mcp.svg" alt="" />}
            </div>}
          <h3 tabIndex={-1} id="connect-question">{permission && <AgentLogo name={permission.name} native={nativeIcon(permission.name)}/>}{title}</h3>
          {permission && (identify(permission) || action === "Revoke access") && reference(permission.slot) && <span className="permission-id">Setup {reference(permission.slot)}</span>}
          {restricted && config?.env.NAMICUT_SETUP_ID && <span className="permission-id">Setup {reference(config.env.NAMICUT_SETUP_ID)}</span>}
        </div>
          <button className="connect-more" aria-label="Close" disabled={working} onClick={close}>{mark("close")}</button></header>
        {info ? <>
          <strong>{info.name}</strong>
          {info.action === "Active sessions" ? <>
            {!sessions.length && <p>No active sessions</p>}
            {sessions.map((id,i) => {
              const row = agents.find(r => r.id === id);
              return <div className="agents-row" key={id}>{mark("pair")}
                <div className="session-description"><strong>{row?.label || info.name + " " + (i+1)}</strong>
                  <small>{row ? [row.host,row.projectName,stateLine(row)].filter(Boolean).join(" · ") : "Connected"}</small></div>
                <button disabled={working} onClick={() => void run(async () => { await send("agentStop",{id}); })}>Stop</button>
              </div>;
            })}
          </> : <>
            {policy && reference(policy.slot) && <small className="permission-id">Setup {reference(policy.slot)}</small>}
            <p>{(current && !current.manual && current.problem) || (current && !current.manual && !current.available ? "Command unavailable. Check the app’s MCP settings." :
              policy?.role && !policy.live ? "Ask " + info.name + " to list your NamiCut projects. If tools are missing, start a new session there." :
              current && !current.manual && !current.connected ? "Connect to choose access in " + label + "." :
              "Workspace · " + label)}</p>
            {(current && !current.manual && current.problem) && <div className="connect-actions">
              <button onClick={() => open({action:"Manual setup",host:{name:current.name}})}>Advanced setup</button>
              <button onClick={() => { refresh(); close(); }}>Check again</button>
            </div>}
          </>}
        </> : action === "Limit agent access" ? <>
          <p>This ends shared access to <strong>{label}</strong>. Each app will need your approval to reconnect. Older connectors may need a new setup.</p>
          {visible.map(a => <div className="agents-row" key={a.id}><AgentLogo name={a.name}/><strong>{a.name}</strong><small>Reconnect</small></div>)}
          <p>This mode supports viewing, editing and agent teams. You can’t switch back to shared access.</p>
          <div className="connect-actions"><button disabled={working} onClick={close}>Cancel</button>
            <button className="primary" disabled={working} onClick={() => change("switch")}>Switch permissions</button></div>
        </> : action === "Revoke access" ? <>
          <p>This ends current sessions and blocks future access until you approve this app again.</p>
          <div className="connect-actions"><button disabled={working} onClick={close}>Cancel</button>
            <button className="primary" disabled={working} onClick={() => change("revoke")}>Revoke access</button></div>
        </> : permission ? <>
          <div className="permission-picker">
            <strong title={workspace}>Projects · {label}</strong>
            {!all && <button className="permission-scope" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {mark("folder")}<span>{projectScopeLabel(all, selected, permission.rules ?? [], role === "full" && allowCreate, projects)}</span>{mark("next")}
            </button>}
            {expanded && !all && <>{projects.length > 0 && <div className="permission-new">
              <input type="search" placeholder="Search projects" aria-label="Search projects" value={search} onChange={e=>{setSearch(e.target.value);anchor.current=""}}/>
              <button disabled={!matches.length} onClick={()=>setSelected([...new Set([...selected,...matches.map(p=>p.id)])])}>Select {matches.length}</button>
              <button disabled={!selected.length} onClick={()=>setSelected([])}>Clear</button>
            </div>}
            <div className="permission-projects">
              {matches.map((p,i) => <label key={p.id}><input type="checkbox" disabled={all} checked={all || selected.includes(p.id)}
                onChange={e => {
                  const j=(e.nativeEvent as MouseEvent).shiftKey ? matches.findIndex(m=>m.id===anchor.current) : -1;
                  const ids=matches.slice(j<0?i:Math.min(i,j),Math.max(i,j)+1).map(m=>m.id);
                  anchor.current=p.id;
                  setSelected(e.target.checked ? [...new Set([...selected,...ids])] : selected.filter(x=>!ids.includes(x)));
                }}/>
                <span title={p.name}>{p.name}</span></label>)}
              {!projects.length && <small>No projects yet</small>}
            </div>
            <div className="permission-new">
              <input aria-label="New project name" placeholder="New project name" maxLength={100}
                value={newName} onChange={e => setNewName(e.target.value)}/>
              <button disabled={!newName.trim() || working} onClick={() => void run(async () => {
                const created = await window.nami.call("agentPermissions", { action: "newProject", workspace, name: newName });
                setProjects([...projects, created]);
                setNewName("");
                setSelected([created.id]);
                setExpanded(false);
              })}>Create project</button>
            </div>
            </>}
            <label><input type="checkbox" checked={all} onChange={e => { setAll(e.target.checked); setExpanded(true); }}/>
              {all ? projectScopeLabel(true, [], permission.rules ?? [], false, projects) : "All current and future projects"}</label>
            {!!permission.rules?.length && <details className="permission-more"><summary>Project exceptions ({permission.rules.length}){mark("next")}</summary>
              {permission.rules.map(r=><small key={r.id} style={{display:"block"}}>{projects.find(p=>p.id===r.id)?.name ?? "Unavailable video"} · {r.role === "none" ? "No access" : roleLabels[r.role]}</small>)}</details>}
            <strong>Role</strong>
            <div className="permission-roles">{roles.map(r =>
              <button key={r} aria-pressed={role === r} onClick={() => setRole(r)}>
                {mark(r)}<span><strong>{roleLabels[r]}</strong><small>{roleHelp[r]}</small></span><i/>
              </button>)}</div>
            {requestOnly && <small>No projects shared. This setup can request access by link.</small>}
            {!!permission.rules?.length && permission.role && ((permission.role === "full" && role !== "full") || (permission.role === "editor" && role === "viewer")) &&
              <small>This also limits higher project roles to {roleLabels[role]}.</small>}
            {role === "full" && <label><input type="checkbox" checked={allowCreate} onChange={e => setAllowCreate(e.target.checked)}/>Allow new projects</label>}
            {role === "full" && <details className="permission-more">
              <summary>{mark("settings")}Additional permissions{mark("next")}</summary>
              <button title={options.folder} onClick={() => void run(async () => {
                const folder = await window.nami.call("agentPermissions", { action: "folder", workspace });
                if (folder) setOptions(v => ({ ...v, folder }));
              })}>{options.folder?.split(/[\\/]/).pop() || "Share source folder"}</button>
              {options.folder && <button onClick={() => setOptions({ ...options, folder: undefined })}>Remove</button>}
              <label><input type="checkbox" checked={!!options.library} onChange={e=>setOptions({...options,library:e.target.checked})}/>Use connected styles and instructions</label>
              <label><input type="checkbox" checked={!!options.posting} onChange={e=>setOptions({...options,posting:e.target.checked})}/>Request publishing with approval</label>
            </details>}
            <small className="permission-lock">{mark("lock")}{role === "full" && options.posting
              ? "Posting needs approval. Paid tools are off." : "Publishing and paid actions are off"}</small>
          </div>
          <p>{permission.slot === "cli" && "All local NamiCut CLI calls share this permission. "}Helpers share this access. Project content may reach the app’s AI provider.</p>
          <div className="connect-actions">
            {(!permission.managed || permission.id) && <button className="permission-revoke" disabled={working} onClick={() => permission.role ? open({action:"Revoke access",permission}) : change("revoke")}>{permission.role ? "Revoke" : "Decline"}</button>}
            <button disabled={working} onClick={close}>Cancel</button>
            <button className="primary" disabled={working || (!requestOnly && !all && !selected.length && !permission.rules?.length && !(role === "full" && allowCreate))} onClick={() => change("approve")}>{permission.role ? "Save" : requestOnly ? "Connect only" : "Allow access"}</button>
          </div>
        </> : action === "Add agent" ? <>
          {availableCount > 0 ? <p>Found on this {words.computer}</p> :
            <p>No new agents found. Install your agent, then return here.</p>}
          {availableHosts.filter(h => h.installer || h.name === "Claude Desktop").map(installRow)}
          {installed.map(a => <div key={a.id} data-agent={a.id} className="agents-row">
            <AgentLogo name={a.name} native={nativeIcon(a.name)}/><strong>{a.name}</strong>
            <button onClick={() => open({action:"Connect", app:a})}>Connect</button>
          </div>)}
          {availableHosts.filter(h => !h.installer && h.name !== "Claude Desktop").map(installRow)}
          <div className="connect-help">
            <button onClick={() => open({action:"Find an agent"})}>Can’t find your app?</button>
            <button onClick={() => open({action:"Advanced"})}>Advanced{mark("next")}</button>
          </div>
        </> : action === "Find an agent" ? <>
          <p>Install and open your app once. For Claude Code, Codex, Grok or Antigravity, install its command-line tool too.</p>
          <p>Already set up? Check your connections first.</p>
          <div className="connect-actions">
            <button onClick={() => open({action:"Advanced"})}>Advanced setup</button>
            <button className="primary" onClick={() => { refresh(); open({action:"Add agent"}); }}>Scan again</button>
          </div>
        </> : practice ? <>
          <p>The extension connects to your regular NamiCut workspace. Open Agent connections in your regular profile to install it.</p>
          <div className="connect-actions"><button onClick={() => open({action:"Add agent"})}>Back</button></div>
        </> : action === "Side by side" ? <BesideSettings send={send}/> : action === "Advanced" ? <>
          {manual}
          <div className="connect-actions">
            {!restricted && <button disabled={working || !enabled} onClick={() => void run(async () => {
              setCheck("Testing…");
              setCheck(await send("agentCheck") ? "Editor reachable" : "Test failed. Restart NamiCut and try again.");
            })}>Test connector</button>}
            <button disabled={working || !enabled} onClick={() => void run(async () => {
              const cli = await send("agentConfig", { client: "cli", workspace });
              await copy(cli, "CLI command");
            })}>Copy CLI command</button>
          </div>
          {!enabled && <p>Turn on agent access to use these tools.</p>}
        </> : sheet.action === "MCP setup" && config ? <>
          <p>{host?.name === "OpenCode" ? "Add the NamiCut entry to your active OpenCode configuration. Keep your other settings." : sheet.file ? <>Add the NamiCut entry to <strong>{sheet.file}</strong>. Keep your other settings.</> :
            "Paste the setup into your agent’s local MCP settings."}</p>
          {retry && <div className="connect-retry">{notice}
            <button disabled={working} onClick={() => void run(() => copy(retry.value, retry.label))}>Retry copy</button>
          </div>}
          <details open={!!retry}><summary>Setup details</summary>
            {field("Command", config.command)}
            {config.args.map((v,i) => field("Argument " + (i+1),v))}
            <p>Environment variables</p>
            {Object.entries(config.env).map(([k,v]) => field(k,v))}
            <pre>{sheet.text}</pre>
          </details>
          <div className="connect-actions"><button disabled={working} onClick={() => void run(() => copy(sheet.text,"Setup"))}>{mark("copy")}Copy again</button>
            <button className="primary" onClick={close}>Done</button></div>
        </> : <>
          {install && host?.needsExtensionUpdate && <p>This extension can’t request access. Approve the update in Claude Desktop, then start a new chat and ask for your NamiCut projects.</p>}
          {install && !host?.needsExtensionUpdate && <p>Review and approve {host?.installer === "claude" ? "the NamiCut extension" : "NamiCut"} in {host?.name}.</p>}

          {action === "Manual setup" && <p>Copy the local MCP configuration for {host?.name}.</p>}
          {action === "Track activity" && <p>Add a non-secret label to the NamiCut entry in {target?.name}. Your existing setup works without it.</p>}
          {target && !enabled && restricted && !remove && <p>Turn on agent access for {label}.</p>}
          {target && action !== "Track activity" && <p>{remove ? "Remove NamiCut from " : (action === "Reconnect" ? "Replace the NamiCut entry in " : "Add NamiCut to ")}{target.name}’s settings.</p>}
          {action === "Connect via MCP" && <p>For agents that support a local MCP server (stdio). Paste the setup in your agent’s MCP settings.</p>}
          {restricted ? <p>{remove ? "This revokes access for this setup." : "Choose access after setup."}</p> : remove ? <p>Running sessions can still use NamiCut. Turn off agent access to stop all sessions.</p> :
            <p>{!enabled && "Enable shared access. "}Agents can read and edit all videos in <strong>{label}</strong> and may send text or images to their AI provider.
            {!enabled && (configured.length ? " " + configured.join(", ") + " and other configured agents can reconnect." : " Other configured agents can reconnect.")}</p>}
          {target && <details><summary>Setup details</summary><p>{target.file}</p><p>Entry · namicut</p></details>}
          <div className="connect-actions">
            {install && error && host && <button onClick={() => open({action:"Manual setup", host})}>Advanced setup</button>}
            <button disabled={working} onClick={close}>Cancel</button>
            <button className="primary" disabled={working} onClick={confirm}>{working ? "Working…" : install ? "Open " + (host?.installer === "claude" ? "Claude" : host?.name) : action === "Connect via MCP" || action === "Manual setup" ? "Copy setup" : action}</button>
          </div>
        </>}
        {!(retry && config) && notice}
        <div role="status" aria-live="polite" className="connect-toast">{toast && <span>{mark("copy")}{toast}</span>}</div>
      </dialog>}
    </div>
  );
}

/** Connect window: how NamiCut sits beside an agent's chat. Nothing here moves windows by itself. */
function BesideSettings({ send }: { send: Send }) {
  const [b, setB] = useState<BesideState | null>(null);
  const refresh = () => send("besideStatus").then((v) => v && setB(v));
  useEffect(() => {
    void refresh();
    // macOS answers in System Settings; check again when the user comes back.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  if (!b) return null;
  const set = (v: Record<string, unknown>) => send("besideSet", v).then((x) => x && setB(x));
  return (
    <div className="beside-settings">
      <div className="agents-row">
        {b.trusted ? (
          <span className="connect-ok">macOS lets NamiCut move your agent's window</span>
        ) : (
          <span className="beside-muted">macOS hasn't allowed NamiCut to move other apps' windows yet. It asks the first time you need it.</span>
        )}
        <span className="agents-space" />
        <button onClick={() => send("accessibilitySettings")}>Open System Settings</button>
      </div>
      <label className="beside-check">
        <input type="checkbox" checked={!b.onlyNami} onChange={(e) => set({ onlyNami: !e.target.checked })} />
        Move the agent's window too (otherwise NamiCut only moves itself)
      </label>
      <div className="beside-muted">Size when NamiCut sits beside a chat (NamiCut / agent)</div>
      <div className="beside-sizes">
        {[0.5, 0.6, 0.7].map((r) => (
          <button key={r} className={Math.abs(b.ratio - r) < 0.01 ? "on" : ""} onClick={() => set({ ratio: r })}>
            {Math.round(r * 100)} / {Math.round((1 - r) * 100)}{r === 0.6 ? " (default)" : ""}
          </button>
        ))}
      </div>
      <p className="beside-muted">
        In your agent, say <strong>“show me in NamiCut”</strong>. NamiCut opens that chat's video next to it. Or press Pull beside in the Agents tab.
      </p>
    </div>
  );
}

/** Top bar while NamiCut sits beside a chat: sizes, mini player, swap, show the agent, detach. */
export function BesideMenu({ beside, send }: { beside: BesideState; send: Send }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(".beside-menu")) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const pick = (v: Record<string, unknown>) => { setOpen(false); void send("besideSet", v); };
  const mini = beside.mode === "mini";
  // Opening the menu re-checks the chat's window; if it's gone the whole button hides.
  const toggle = () => { if (!open) void send("besideStatus"); setOpen(!open); };
  return (
    <div className="beside-menu">
      <button className="beside-button" aria-expanded={open} onClick={toggle} title={`NamiCut is beside ${beside.host}`}>
        <span className="beside-dot" />
        <span className="beside-host">{beside.host}</span>
        <span className="beside-caret">▾</span>
      </button>
      {open && (
        <div className="beside-dropdown" role="menu">
          <div className="beside-sizes" role="group" aria-label="Size">
            {[0.5, 0.6, 0.7].map((r) => {
              const on = !mini && Math.abs(beside.ratio - r) < 0.01;
              const blocked = beside.blocked?.some((b) => Math.abs(b - r) < 0.01);
              return (
                <button key={r} role="menuitemradio" aria-checked={on} className={on ? "on" : ""} disabled={blocked}
                  title={blocked ? `${beside.host} can't get narrower than ${beside.minAgentW} px` : `NamiCut ${Math.round(r * 100)}% · chat ${Math.round((1 - r) * 100)}%`}
                  onClick={() => pick({ ratio: r, mode: "tiled" })}>
                  {Math.round(r * 100)}
                </button>
              );
            })}
          </div>
          <button role="menuitemradio" aria-checked={mini} onClick={() => pick({ mode: mini ? "tiled" : "mini" })}>
            <span>Mini player</span>
            {mini && <span className="beside-tick">✓</span>}
          </button>
          <button role="menuitem" onClick={() => pick({ swap: true })}><span>Swap sides</span></button>
          <hr />
          <button role="menuitem" onClick={() => pick({ detach: true })}><span>Done</span></button>
        </div>
      )}
    </div>
  );
}

/** First time an agent asks: may NamiCut move the chat's window? (macOS then asks too.) */
export function BesideAsk({ beside, send }: { beside: BesideState; send: Send }) {
  const [waiting, setWaiting] = useState(false);
  const ask = beside.ask;
  if (!ask) return null;
  return (
    <div className="modal-backdrop beside-ask" role="dialog" aria-modal="true" aria-label={`Put NamiCut beside ${ask.host}?`}>
      <div className="connect-sheet-box">
        <div className="agents-row">
          <AgentLogo name={ask.client} size="large" />
          <strong>Put NamiCut beside {ask.host}?</strong>
        </div>
        <p>
          {ask.client} asked to show you <strong>{ask.video}</strong>. NamiCut will sit on one side and move the {ask.host} window to the other.
          To move another app's window, macOS asks once for <strong>Accessibility</strong>. NamiCut only uses it to move and resize the window your chat is in. It never reads your screen.
        </p>
        {waiting && <p className="beside-wait">Waiting for you to allow NamiCut in System Settings → Privacy &amp; Security → Accessibility…</p>}
        <div className="connect-actions">
          <button onClick={() => send("besideAnswer", { choice: "cancel" })}>Not now</button>
          <button onClick={() => send("besideAnswer", { choice: "only" })}>Only move NamiCut</button>
          <button className="primary" disabled={waiting} onClick={() => { setWaiting(true); void send("besideAnswer", { choice: "continue" }); }}>Continue</button>
        </div>
      </div>
    </div>
  );
}

/** "Moved beside Codex · now showing Video B", with Undo and Back. Fades after a few seconds. */
export function BesideNotice({ notice, send, onClose }: { notice: BesideNoticeEvent; send: Send; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 7000);
    return () => clearTimeout(t);
  }, [notice]);
  return (
    <div className="beside-notice" role="status">
      <span>{notice.text}</span>
      {notice.backSessionId && (
        <button onClick={() => { void send("besidePull", { sessionId: notice.backSessionId }); onClose(); }}>Back to {notice.backLabel}</button>
      )}
      {notice.undo && <button onClick={() => { void send("besideSet", { undo: true }); onClose(); }}>Undo</button>}
      <button className="beside-x" aria-label="Close" onClick={onClose}>✕</button>
    </div>
  );
}

/** A small preview an agent made with editor_preview (video), as listed by the app. */
type PreviewRow = { id: string; start: number; end: number; createdAt: string; client: string; label?: string; url: string; thumb: string; mode?: "quick" | "quality"; fps?: number };
/** "0:06", or "0:06.5" between whole seconds. */
function clock(us: number) {
  const tenths = Math.round(us / 100_000), s = Math.floor(tenths / 10), rest = tenths % 10;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}${rest ? "." + rest : ""}`;
}
const rangeText = (r: { start: number; end: number }) => `${clock(r.start)}–${clock(r.end)}`;
const previewQuality = (row: PreviewRow) =>
  row.mode && row.fps ? `${row.mode === "quick" ? "Quick" : "Project rate"} · ${row.fps} fps` : "";

/** Agents tab: small videos agents made for you to watch (newest first), each with Play. */
function PreviewsSection({ projectId, send }: { projectId: string; send: Send }) {
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [all, setAll] = useState(false);
  const [playing, setPlaying] = useState<PreviewRow | null>(null);
  const [rendering, setRendering] = useState(false);
  const renderAtProjectRate = async (row: PreviewRow) => {
    setRendering(true);
    try {
      const result = await send("agentPreview", { projectId, start: row.start, end: row.end, label: row.label, mode: "quality", show: ["video"] });
      if (result?.video?.previewId) {
        const previews: PreviewRow[] = await send("agentPreviews", { projectId });
        const next = previews.find(p => p.id === result.video.previewId);
        if (next) setPlaying(current => current?.id === row.id ? next : current);
      }
    } finally {
      setRendering(false);
    }
  };
  useEffect(() => {
    let live = true;
    const read = () => void send("agentPreviews", { projectId }).then((v) => live && setRows(Array.isArray(v) ? v : []));
    read();
    const off = onApp((e: any) => { if (e?.type === "agentPreviews" && e.projectId === projectId) read(); });
    return () => { live = false; off(); };
  }, [projectId]);
  useEffect(() => setPlaying(null), [projectId]);
  if (!rows.length) return null;
  const listed = all ? rows : rows.slice(0, 3);
  return (
    <>
      <div className="agents-section">
        Previews
        {rows.length > 3 && (
          <button className="agents-link" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all (${rows.length})`}</button>
        )}
      </div>
      <div className="agents-card">
        {listed.map((r) => (
          <div className="agent-item agent-preview-item" key={r.id}>
            <img className="agent-preview-thumb" src={r.thumb} alt="" />
            <div className="agent-item-text">
              <strong title={r.label ? `${rangeText(r)} · ${r.label}` : rangeText(r)}>{rangeText(r)}{r.label ? ` · ${r.label}` : ""}</strong>
              <small><span>{[r.client, ago(r.createdAt), previewQuality(r)].filter(Boolean).join(" · ")}</span></small>
            </div>
            <button onClick={() => setPlaying(r)} title="Play this preview over the video">Play</button>
          </div>
        ))}
      </div>
      {playing && <PreviewPlayer key={playing.id} row={playing} onClose={() => setPlaying(null)}
        renderAtProjectRate={playing.mode === "quick" ? () => void renderAtProjectRate(playing) : undefined} rendering={rendering} />}
    </>
  );
}

/**
 * Where an element sits on screen without its CSS transform: the preview stage keeps its fitted place in the layout
 * while pinch zoom scales and pans it, and the pop-up belongs over the fitted picture, not the zoomed one.
 */
export function unzoomedBox(el: HTMLElement) {
  const parent = el.offsetParent as HTMLElement | null;
  if (!parent) return el.getBoundingClientRect();
  const p = parent.getBoundingClientRect();
  return {
    left: p.left + parent.clientLeft + el.offsetLeft - parent.scrollLeft,
    top: p.top + parent.clientTop + el.offsetTop - parent.scrollTop,
    width: el.offsetWidth,
    height: el.offsetHeight,
  };
}

/** A small player over the video (Esc closes). Times are timeline times, like the editor's. */
function PreviewPlayer({ row, onClose, renderAtProjectRate, rendering }: {
  row: PreviewRow; onClose: () => void; renderAtProjectRate?: () => void; rendering: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  const [t, setT] = useState(0);
  const [paused, setPaused] = useState(true);
  const length = (row.end - row.start) / 1e6;
  // Sits over the editor's video picture and follows it when the window or panels resize.
  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>(".viewer .stage") || document.querySelector<HTMLElement>(".viewer");
    const place = () => {
      const r = target ? unzoomedBox(target) : undefined;
      if (!r) return setBox({ left: window.innerWidth / 2 - 280, top: 80, width: 560 });
      // 16:9 picture plus its 40 px title row and 44 px controls (and borders), kept inside the video area and
      // above the zoom pill's place at the bottom of the preview (12 px from the bottom, 26 px tall, 12 px gap).
      const well = target?.closest(".preview-well")?.getBoundingClientRect();
      const room = Math.min(r.top + r.height, well ? well.bottom - 50 : Infinity) - r.top;
      const chrome = 86, width = Math.max(300, Math.min(720, r.width - 32, ((room - 16 - chrome) * 16) / 9));
      const height = (width * 9) / 16 + chrome;
      setBox({ left: r.left + (r.width - width) / 2, top: Math.max(8, r.top + (room - height) / 2), width });
    };
    place();
    const ro = new ResizeObserver(place);
    if (target) ro.observe(target);
    window.addEventListener("resize", place);
    return () => { ro.disconnect(); window.removeEventListener("resize", place); };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
      else if (e.key === " " && !(e.target instanceof HTMLInputElement && e.target.type !== "range")) {
        e.preventDefault(); e.stopPropagation();
        const v = video.current;
        if (v) v.paused ? void v.play() : v.pause();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  if (!box) return null;
  const precise = (s: number) => {
    const us = row.start + s * 1e6, tenths = Math.round(us / 100_000), whole = Math.floor(tenths / 10);
    return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}.${tenths % 10}`;
  };
  return createPortal(
    <div className="agent-preview-player" style={{ left: box.left, top: box.top, width: box.width }} role="dialog" aria-label={`Preview ${rangeText(row)}`}>
      <div className="agent-preview-head">
        <AgentLogo name={row.client} />
        <strong>Preview {rangeText(row)}</strong>
        <span>· {row.client}</span>
        <span className="agents-space" />
        {renderAtProjectRate && <button disabled={rendering} onClick={renderAtProjectRate}
          title="Render this range from the current edit at the project frame rate">
          {rendering ? "Rendering…" : "Render at project rate"}
        </button>}
        <button className="agent-preview-close" onClick={onClose} title="Close (Esc)" aria-label="Close preview">
          <svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
      <video
        ref={video}
        src={row.url}
        autoPlay
        playsInline
        onClick={() => { const v = video.current; if (v) v.paused ? void v.play() : v.pause(); }}
        onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
      />
      <div className="agent-preview-controls">
        <button className="agent-preview-play" onClick={() => { const v = video.current; if (v) v.paused ? void v.play() : v.pause(); }} aria-label={paused ? "Play" : "Pause"}>
          {paused ? <svg viewBox="0 0 16 16"><path d="M5 3.5v9l7.5-4.5z" /></svg> : <svg viewBox="0 0 16 16"><path d="M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z" /></svg>}
        </button>
        <span className="agent-preview-time">{precise(t)}</span>
        <input
          type="range" min={0} max={length} step={0.04} value={Math.min(t, length)}
          style={{ ["--fill" as string]: `${(Math.min(t, length) / length) * 100}%` }}
          onChange={(e) => { const v = video.current; if (v) v.currentTime = Number(e.target.value); setT(Number(e.target.value)); }}
          aria-label="Position in preview"
        />
        <span className="agent-preview-time">{precise(length)}</span>
        <span className="agent-preview-quality">{previewQuality(row) || "480p"}</span>
      </div>
    </div>,
    document.body,
  );
}

/** "Codex took over Claude Code's 12 changes. You said: '…'" with Undo takeover. Stays 20 s; the list keeps the row. */
export type TakeoverNoticeEvent = { projectId: string; takeoverId: string; text: string };
export function TakeoverNotice({ notice, send, onClose }: { notice: TakeoverNoticeEvent; send: Send; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, 20_000);
    return () => clearTimeout(t);
  }, [notice]);
  return (
    <div className="takeover-notice" role="status">
      <span>{notice.text}</span>
      <button onClick={() => { void send("takeoverUndo", { projectId: notice.projectId, takeoverId: notice.takeoverId }); onClose(); }}>Undo takeover</button>
      <button className="takeover-close" aria-label="Close" onClick={onClose}>✕</button>
    </div>
  );
}
