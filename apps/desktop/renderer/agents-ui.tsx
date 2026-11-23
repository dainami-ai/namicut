import React, { useEffect, useState } from "react";
import "./agents.css";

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
};
export type ChangeEntry = {
  revision: number;
  at: string;
  author: { kind: "user" | "agent"; client?: string };
  summary: string;
  undone?: boolean;
};
type AgentApp = {
  id: string;
  name: string;
  installed: boolean;
  connected: boolean;
  outdated: boolean;
  change: string;
  lastUsed: number;
};
type Send = (method: string, args?: any) => Promise<any>;

const LOGOS: Record<string, string> = {
  "Claude Code": "claude",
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
export function AgentLogo({ name, size = "small" }: { name?: string; size?: "small" | "large" }) {
  const logo = name ? LOGOS[name] : undefined;
  return (
    <span className={`agent-logo ${size}`} aria-hidden="true">
      {logo ? (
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

function stateLine(r: AgentRow) {
  if (r.state === "idle" && r.task?.noteIds.length)
    return `Working on ${r.task.noteIds.length} review note${r.task.noteIds.length === 1 ? "" : "s"} · ${ago(r.lastContact)}`;
  const text = r.state === "editing" && r.activity && r.activity !== "Editing" ? `Editing · ${r.activity}` : r.activity && r.state !== "editing" && r.state !== "checking" ? r.activity : STATE_TEXT[r.state];
  return `${text} · ${ago(r.lastContact)}`;
}

/** Agents tab: this video, other videos, and the connection line. */
export function AgentsPanel({
  enabled,
  agents,
  projectId,
  changes,
  canUndo,
  send,
  onView,
  onUndo,
  onManage,
}: {
  enabled: boolean;
  agents: AgentRow[];
  projectId?: string;
  changes: ChangeEntry[];
  canUndo: boolean;
  send: Send;
  onView: (projectId: string) => void;
  onUndo: () => void;
  onManage: () => void;
}) {
  const [apps, setApps] = useState<AgentApp[]>([]);
  useEffect(() => {
    if (enabled) void send("agentApps").then((v) => v && setApps(v));
  }, [enabled]);
  if (!enabled)
    return (
      <div className="agents-panel">
        <div className="agents-empty">
          <AgentLogo size="large" />
          <strong>Let AI agents edit your videos</strong>
          <p>Claude Code, Codex, Antigravity, Grok, Kimi and more. Set it up once; it stays on.</p>
          <button className="primary" onClick={onManage}>Set up agents</button>
        </div>
      </div>
    );
  const here = agents.filter((r) => r.projectId === projectId && !(r.state === "idle" && r.closed));
  const elsewhere = agents.filter((r) => r.projectId && r.projectId !== projectId && shows(r));
  const visible = changes.filter((c) => !c.undone).reverse();
  return (
    <div className="agents-panel">
      <div className="agents-section">This video</div>
      {!projectId ? (
        <div className="agents-card agents-note">Open a video to see who is working on it.</div>
      ) : here.length ? (
        here.map((r) => (
          <div className="agents-card" key={r.id}>
            <div className="agents-row">
              <AgentLogo name={r.client} />
              <strong>{r.client}</strong>
              <span className={`agents-dot ${r.state}`} />
              <span className="agents-space" />
              {r.state === "stopped" ? (
                <button onClick={() => send("agentClear", { id: r.id })}>Clear</button>
              ) : (
                <button className="agents-stop" onClick={() => send("agentStop", { id: r.id })}>Stop</button>
              )}
            </div>
            <div className={`agents-state ${r.state}`}>{stateLine(r)}</div>
          </div>
        ))
      ) : (
        <div className="agents-card agents-note">No agent on this video. Ask any connected agent to edit it.</div>
      )}
      {projectId && (
        <div className="agents-card agents-changes">
          {visible.length ? (
            visible.slice(0, 30).map((c, i) => {
              const who = c.author.kind === "agent" ? c.author.client || "Agent" : "You";
              return (
                <div className="agents-change" key={`${c.revision}-${c.at}`}>
                  <AgentLogo name={who} />
                  <div className="agents-change-text">
                    <span>{c.summary}</span>
                    <small>{who} · {ago(c.at)}</small>
                  </div>
                  {i === 0 && <button onClick={onUndo} disabled={!canUndo}>Undo</button>}
                </div>
              );
            })
          ) : (
            <div className="agents-note">No changes yet.</div>
          )}
        </div>
      )}
      {projectId && <p className="agents-hint">Undo takes back the newest change first, yours or an agent's.</p>}
      <div className="agents-section">Other videos</div>
      {elsewhere.length ? (
        elsewhere.map((r) => (
          <div className="agents-other" key={r.id}>
            <AgentLogo name={r.client} />
            <div className="agents-change-text">
              <span>{r.projectName || "A video"} · <em>{r.client}</em></span>
              <small className={`agents-state ${r.state}`}>{stateLine(r)}</small>
            </div>
            <button onClick={() => onView(r.projectId)}>View</button>
          </div>
        ))
      ) : (
        <div className="agents-note">None right now.</div>
      )}
      <div className="agents-footer">
        <span className="agents-dot editing" />
        <span>Access on</span>
        <span className="agents-logos">
          {apps.filter((a) => a.connected).map((a) => <AgentLogo key={a.id} name={a.name} />)}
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
}: {
  row: AgentRow;
  lastChange?: string;
  onSeeChanges: () => void;
  onReview: () => void;
  onStop: () => void;
}) {
  const ready = row.state === "ready";
  return (
    <div className={`agent-bar ${row.state}`} role="status">
      <AgentLogo name={row.client} />
      <strong>
        {row.client} {ready ? "finished work on this video" : row.state === "checking" ? "is checking this video" : row.state === "idle" ? "is working on your review notes" : "is editing this video"}
      </strong>
      {lastChange && <span className="agent-bar-last">Last: “{lastChange}”</span>}
      <span className="agents-space" />
      <button onClick={ready ? onReview : onSeeChanges}>{ready ? "Check results" : "See changes"}</button>
      {!ready && <button className="agents-stop" onClick={onStop}>Stop</button>}
    </div>
  );
}

/** Connect window: the access switch and one tile per agent app. */
export function ConnectAgents({
  enabled,
  workspace,
  send,
}: {
  enabled: boolean;
  workspace: string;
  send: Send;
}) {
  const [apps, setApps] = useState<AgentApp[]>([]);
  const [confirm, setConfirm] = useState<AgentApp | null>(null);
  const [menu, setMenu] = useState("");
  const [restart, setRestart] = useState<Record<string, boolean>>({});
  const [other, setOther] = useState("");
  const [cli, setCli] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState("");
  const refresh = () => send("agentApps").then((v) => v && setApps(v));
  useEffect(() => {
    void refresh();
  }, [enabled]);
  async function change(id: string, method: "agentConnect" | "agentDisconnect") {
    setWorking(id);
    setError("");
    try {
      const next = await send(method, { id });
      if (next) setApps(next);
      setRestart((r) => ({ ...r, [id]: method === "agentConnect" }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking("");
      setConfirm(null);
      setMenu("");
    }
  }
  return (
    <div className="connect-agents">
      <p className="connect-lead">NamiCut found these agent apps on your Mac. Click Connect, and they can edit your videos.</p>
      <div className="connect-access">
        <div>
          <strong>Agent access is {enabled ? "on" : "off"}</strong>
          <small>{enabled ? "It stays on when you quit and reopen NamiCut." : workspace ? "No agent can reach your videos." : "Choose a workspace first."}</small>
        </div>
        <button
          className={`connect-toggle ${enabled ? "on" : ""}`}
          role="switch"
          aria-checked={enabled}
          aria-label="Agent access"
          disabled={!workspace}
          onClick={() => send("mcp", { enabled: !enabled })}
        />
      </div>
      <div className={`connect-tiles ${enabled ? "" : "disabled"}`}>
        {apps.map((a) => (
          <div className={`connect-tile ${a.installed ? "" : "missing"}`} key={a.id}>
            <div className="agents-row">
              <AgentLogo name={a.name} size="large" />
              <strong>{a.name}</strong>
            </div>
            {a.connected && !a.outdated ? (
              <>
                <div className="agents-row">
                  <span className="connect-ok">✓ Connected</span>
                  {!restart[a.id] && a.lastUsed > 0 && <small>Used {ago(a.lastUsed)}</small>}
                  <span className="agents-space" />
                  <button className="connect-more" aria-label={`Options for ${a.name}`} onClick={() => setMenu(menu === a.id ? "" : a.id)}>⋯</button>
                </div>
                {restart[a.id] && <div className="connect-restart">Restart {a.name} once to start using NamiCut.</div>}
                {menu === a.id && (
                  <div className="connect-menu">
                    <button disabled={!!working} onClick={() => change(a.id, "agentDisconnect")}>Disconnect</button>
                  </div>
                )}
              </>
            ) : a.installed ? (
              <button className="primary" disabled={!enabled || !!working} onClick={() => setConfirm(a)}>
                {working === a.id ? "Connecting…" : a.outdated ? "Reconnect" : "Connect"}
              </button>
            ) : (
              <small className="connect-missing">Not on this Mac</small>
            )}
          </div>
        ))}
        <div className="connect-tile other">
          <div className="agents-row">
            <AgentLogo size="large" />
            <strong>Any other agent</strong>
          </div>
          <button
            disabled={!enabled}
            onClick={async () => {
              setCli((await send("agentConfig", { client: "cli" })) || "");
              setOther(await send("agentConfig", { client: "json" }));
            }}
          >
            Copy setup
          </button>
        </div>
      </div>
      {error && <p className="connect-error" role="alert">{error}</p>}
      <p className="connect-foot">
        Agents can only reach videos in <strong>{workspace ? workspace.split("/").at(-1) : "your workspace"}</strong>. NamiCut must be open while they work.
      </p>
      {confirm && (
        <div className="connect-sheet" role="dialog" aria-modal="true" aria-label={`Connect ${confirm.name}?`}>
          <div>
            <div className="agents-row">
              <AgentLogo name={confirm.name} size="large" />
              <strong>Connect {confirm.name}?</strong>
            </div>
            <p>{confirm.change}</p>
            <div className="connect-actions">
              <button onClick={() => setConfirm(null)}>Cancel</button>
              <button className="primary" disabled={!!working} onClick={() => change(confirm.id, "agentConnect")}>
                {working ? "Connecting…" : "Connect"}
              </button>
            </div>
          </div>
        </div>
      )}
      {other && (
        <div className="connect-sheet" role="dialog" aria-modal="true" aria-label="Connect any other agent">
          <div>
            <strong>Connect any other agent</strong>
            <p>Paste this into your agent's MCP settings. Then restart the agent.</p>
            <pre>{other}</pre>
            {cli && (
              <p>
                No MCP in your agent? Tell it to run <code>{cli} guide</code> and follow it.
              </p>
            )}
            <div className="connect-actions">
              <button onClick={() => setOther("")}>Close</button>
              <button
                className="primary"
                onClick={async () => {
                  await send("agentConfig", { client: "json", copy: true });
                  setOther("");
                }}
              >
                Copy and close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
