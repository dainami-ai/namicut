import { words } from "../../../packages/project-core/platform-words";
import { canCreate, projectRole, roles, type AgentRole, type AccessOptions } from "../../../packages/mcp/roles";
import React, { useEffect, useRef, useState } from "react";
import type { AgentHost } from "../agent-directory";
import type { Connector } from "../agent-access";
import { toast as showToast } from "./toast";
import { samplePrompt } from "../agent-sample";
import { agentSetupAction, manualSetup, projectScopeLabel, setupReference } from "../agent-formats";
import { Pop, useMenu } from "./layer";
import { SettingsIcon } from "./settings-icons";
import { setAgentLight, useAgentLightOn } from "./agent-light";
import type { SettingsSubHeader } from "./settings-ui";
import {
  AgentLogo, ago, roleLabels, stateLine, useConnections,
  type AgentApp, type AgentRow, type Connection, type Permission, type Send,
} from "./agents-ui";

const roleHelp = { viewer: "Inspect timelines, transcripts and previews", editor: "Edit the timeline and work with helpers",
  full: "Edit, import media, create graphics and export" };

function AgentOptions({ name, children }: { name: string; children: (close: () => void) => React.ReactNode }) {
  const menu = useMenu();
  return (
    <span ref={menu.anchor}>
      <button
        className="sx-ghost"
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={"Options for " + name}
        title="Options"
        onClick={menu.toggle}
      >
        <SettingsIcon name="dots" size={18} strokeWidth={2.4} />
      </button>
      <Pop m={menu} right className="sx-pop-menu" label={`Options for ${name}`}>
        {children(menu.close)}
      </Pop>
    </span>
  );
}

function canTryEdit(p?: Permission) {
  return p?.slot !== "cli" && p?.role && p.projects && canCreate({ ...p, role: p.role, projects: p.projects });
}

function SampleEdit({ agent, workspace, onClose }: { agent: Permission; workspace: string; onClose: () => void }) {
  const [status, setStatus] = useState<"idle" | "copying" | "failed">("idle");
  const [expanded, setExpanded] = useState(false);
  const prompt = samplePrompt(!!agent.library);
  const copy = async () => {
    setStatus("copying");
    try {
      await window.nami.call("agentCopy", { text: prompt, workspace });
      // editor_show waits for dialogs to close before revealing the agent's timeline.
      onClose();
      showToast("Prompt copied. Paste it into " + agent.name + ".");
    } catch {
      setExpanded(true);
      setStatus("failed");
    }
  };
  return (
    <section className="sx-sample" data-sample-agent={agent.id}>
      <video controls muted playsInline preload="metadata" aria-label="Hush One sample ad"
        poster="start/hush-one.jpg" src="start/hush-one.mp4" />
      <div className="sx-row is-top-clean">
        <div className="sx-session-copy">
          <b>Make a headphone ad</b>
          <span>3 sample photos · 15 seconds</span>
        </div>
        <button className="sx-btn is-main" disabled={status === "copying"} onClick={copy}>
          <SettingsIcon name="copy" size={15} strokeWidth={2} />
          Copy prompt
        </button>
      </div>
      <p className="sx-sub-copy" role="status">
        {status === "failed" ? "Couldn’t copy. Select the prompt below and copy it manually." :
          agent.live ? (
            <><strong>{agent.name} is connected.</strong> Paste the prompt there to start the edit.</>
          ) : (
            <>Setup saved. Paste the prompt into a new chat in <strong>{agent.name}</strong>. If NamiCut is missing, restart {agent.name}.</>
          )}
      </p>
      <details className="sx-details" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary>View prompt</summary>
        <p>{prompt}</p>
      </details>
    </section>
  );
}

type Sheet =
  | { action: "Try an edit"; slot: string }
  | { action: "Active sessions" | "Connection details"; key: string; name: string; rechecked?: boolean }
  | { action: "Limit agent access" }
  | { action: "Permissions" | "Revoke access"; permission: Permission }
  | { action: "Add agent" | "Find an agent" | "Advanced" | "Enable access" | "Connect via MCP" }
  | { action: "Connect" | "Reconnect" | "Track activity" | "Remove setup"; app: AgentApp }
  | { action: "Open installer" | "Manual setup" | "Practice profile"; host: AgentHost }
  | { action: "Finish setup"; name: string; handoffId?: string; step?: string; host?: AgentHost }
  | { action: "MCP setup"; text: string; file: string; config: Connector; host?: AgentHost };

function statusTone(signal: string): "ok" | "info" | "warn" | "idle" {
  if (signal === "Connected") return "ok";
  if (signal === "Ready" || signal === "Configured" || signal.startsWith("Last used")) return "info";
  if (
    signal === "Waiting for approval" ||
    signal === "Needs attention" ||
    signal === "Update required" ||
    signal === "Different setup" ||
    signal === "Awaiting approval" ||
    signal === "Awaiting first call" ||
    signal === "Extension installed" ||
    signal === "Not approved"
  ) {
    return "warn";
  }
  return "idle";
}

function approvalStatus(p: Permission, project?: string) {
  if (!p.role || !p.projects) return "Waiting for approval";
  const access = { ...p, role: p.role, projects: p.projects };
  const role = project ? projectRole(access, project) : p.role;
  const state = p.live ? "Connected" : "Ready";
  if (!role) return state + " · Video not shared";
  if (
    p.projects !== "workspace" &&
    !p.rules?.some((r) => r.role !== "none") &&
    !p.projects.some((id) => projectRole(access, id))
  ) {
    return state + (canCreate(access) ? " · New projects only" : " · No projects");
  }
  return state + " · " + roleLabels[role];
}

export function ConnectAgents({
  agents,
  enabled,
  workspace,
  send,
  chooseWorkspace,
  onClose,
  initialProject,
  onHeader,
}: {
  agents: AgentRow[];
  initialProject?: string;
  enabled: boolean;
  workspace: string;
  send: Send;
  chooseWorkspace: () => void;
  onClose: () => void;
  onHeader?: (h: SettingsSubHeader) => void;
}) {
  const { apps, handoffs, permissions, loadError, refreshing, refresh } = useConnections(true, workspace);
  const agentLight = useAgentLightOn();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [search, setSearch] = useState("");
  const [allowCreate, setAllowCreate] = useState(false);
  const anchor = useRef("");
  const matches = projects.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  const [selected, setSelected] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [newName, setNewName] = useState("");
  const [role, setRole] = useState<AgentRole>("viewer");
  const [options, setOptions] = useState<AccessOptions>({});
  const [expanded, setExpanded] = useState(false);
  const restricted = permissions !== null;
  const assigned = (a: Connection) =>
    permissions?.find((p) => (a.manual ? a.id.startsWith("manual:" + p.slot + ":") : a.pairSlot === p.slot));
  const [hosts, setHosts] = useState<AgentHost[]>([]);
  const [retry, setRetry] = useState<{ value: string; label: string }>();
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | undefined>(undefined);
  function notify(message: string) {
    window.clearTimeout(toastTimer.current);
    setToast(message);
    if (message) toastTimer.current = window.setTimeout(() => setToast(""), message.length > 65 ? 8000 : 3000);
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const [sheet, setSheet] = useState<Sheet>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState("");
  const label = workspace?.split(/[/\\]/).pop() || workspace;
  const managed = apps.filter((a): a is AgentApp => !a.manual);
  const unavailable = working || loadError || permissions === undefined;
  const installed = managed.filter((a) => a.installed && !a.connected && !a.problem && a.available);
  const visible = apps.filter((a) => (a.manual ? !restricted : a.connected || a.problem || (a.installed && a.available)));
  const nativeIcon = (name: string) => hosts.find((h) => h.name === name)?.icon;
  const pending = handoffs.filter((h) => !hosts.some((host) => host.name === h.name && host.installedExtension));
  const availableHosts = hosts.filter(
    (h) =>
      !h.installedExtension &&
      !pending.some((p) => p.name === h.name) &&
      ![...visible, ...installed].some((a) => a.name === h.name),
  );
  const installedDesktop = hosts.find((h) => h.installedExtension && !visible.some((a) => a.name === h.name));
  const upgrade = restricted && installedDesktop?.needsExtensionUpdate ? installedDesktop : undefined;
  const host = sheet && "host" in sheet ? sheet.host : undefined;
  const target = sheet && "app" in sheet ? sheet.app : undefined;
  const configured = managed.filter((a) => a.connected && a.id !== target?.id).map((a) => a.name);
  const action = sheet?.action;
  const reference = (slot: string) => setupReference(slot, permissions ?? []);
  const otherSetup = (p: Permission) => managed.some((a) => !!a.pairSlot && a.name === p.name && a.pairSlot !== p.slot);
  const identify = (p: Permission) =>
    otherSetup(p) || (!p.role && !p.managed) || permissions?.some((other) => other.id !== p.id && other.name === p.name);
  const permission = sheet && "permission" in sheet ? sheet.permission : undefined;

  const open = (next?: Sheet) => {
    notify("");
    setRetry(undefined);
    setCheck("");
    setError("");
    setSheet(next);
  };
  const close = () => {
    if (!working) open();
  };

  const prepare = async (row: Permission) => {
    const available = await window.nami.call("agentPermissions", { action: "projects", workspace });
    setProjects(available);
    const verified = !!row.managed;
    setRole(row.role || (verified ? "full" : "viewer"));
    setAllowCreate(
      row.role && row.projects ? canCreate({ ...row, role: row.role, projects: row.projects }) : verified && !initialProject,
    );
    setSearch("");
    anchor.current = "";
    setOptions({ library: row.library, posting: row.posting, folder: row.folder });
    setNewName("");
    setExpanded(false);
    setAll(row.projects === "workspace");
    setSelected(
      Array.isArray(row.projects)
        ? row.projects.filter((id) => available.some((p: any) => p.id === id))
        : !row.role && initialProject && available.some((p: any) => p.id === initialProject)
          ? [initialProject]
          : [],
    );
    open({ action: "Permissions", permission: row });
  };
  const choose = (row: Permission) => void run(() => prepare(row));
  function managedChoice(a: AgentApp): Permission {
    return { id: "", slot: a.pairSlot!, name: a.name, managed: a.id, revision: a.revision };
  }
  const noVideosSelected = !all && !selected.length && !permission?.rules?.length;
  const requestOnly = noVideosSelected && role === "viewer";
  const createOnly = noVideosSelected && role === "full" && allowCreate;
  const needsVideo = noVideosSelected && !requestOnly && !createOnly;
  const change = (act: "switch" | "approve" | "revoke") =>
    void run(async () => {
      await window.nami.call("agentPermissions", {
        action: act,
        workspace,
        enabled,
        confirm: true,
        id: permission?.id,
        slot: permission?.slot,
        managed: permission?.managed,
        revision: permission?.revision,
        version: permission?.policyVersion,
        requestOnly,
        createProjects: role === "full" && allowCreate,
        projects: all ? "workspace" : selected,
        role,
        ...(role === "full" ? options : {}),
      });
      open();
      if (act === "approve" && permission && !permission.role) {
        if (requestOnly) notify("Setup saved. Share a video link so the agent can request access.");
        else if (permission.slot === "cli") notify("Access granted. Run your NamiCut command again.");
        else if (role === "full" && allowCreate && !initialProject) open({ action: "Try an edit", slot: permission.slot });
        else if (createOnly) notify("Start a new chat in " + permission.name + " and ask it to create a NamiCut project.");
        else notify("Start a new chat in " + permission.name + " and ask it to list your NamiCut projects.");
      } else notify(act === "switch" ? "Shared access ended" : act === "approve" ? "Permissions saved" : "Access removed");
    });

  const remove = action === "Remove setup";
  const install = action === "Open installer";
  const practice = action === "Practice profile";
  const availableCount = installed.length + availableHosts.length;
  const waitingForClaude = pending.some((h) => h.name === "Claude Desktop");

  useEffect(() => {
    let cancelled = false;
    const detect = async () => {
      const result = await window.nami.call("agentDirectory", {}).catch(() => []);
      if (!cancelled) setHosts(result);
    };
    void detect();
    window.addEventListener("focus", detect);
    const timer = waitingForClaude ? setInterval(detect, 3000) : undefined;
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", detect);
    };
  }, [action === "Add agent", waitingForClaude]);

  const reconnect = (p: Permission) =>
    void run(async () => {
      await window.nami.call("agentPermissions", {
        action: "reconnect",
        workspace,
        enabled,
        confirm: true,
        id: p.id,
        slot: p.slot,
      });
      notify("Refresh requested. If tools are missing, start a new session in " + p.name + ".");
    });

  const info = sheet && "key" in sheet ? sheet : undefined;
  const current = apps.find((a) => a.id === info?.key);
  const policy = current ? assigned(current) : permissions?.find((p) => p.id === info?.key);
  const app = current && !current.manual ? current : undefined;
  const setupAction = app && agentSetupAction(app, restricted, !!policy);
  const sessions = policy?.sessions ?? current?.sessions ?? [];
  const config = sheet?.action === "MCP setup" ? sheet.config : undefined;

  const title = permission
    ? action === "Revoke access"
      ? "Revoke access"
      : permission.name
    : target
      ? (remove ? "Remove " : action === "Track activity" ? "Track activity · " : action + " ") + target.name
      : install && host?.needsExtensionUpdate
        ? "Update extension"
        : install
          ? "Connect " + (host?.name ?? "")
          : practice
            ? "Claude Desktop"
            : action === "Manual setup"
              ? "Set up " + (host?.name ?? "")
              : action === "MCP setup"
                ? host?.name ?? "Connect via MCP"
                : sheet?.action === "Finish setup"
                  ? sheet.name
                  : info?.action === "Connection details" && setupAction === "Fix"
                    ? "Fix " + info.name
                    : action ?? "";

  useEffect(() => {
    if (!onHeader) return;
    if (!sheet) {
      onHeader(null);
      return;
    }
    onHeader({ title, onBack: close });
    return () => onHeader(null);
  }, [sheet, title, working, onHeader]);

  async function run(task: () => Promise<void>) {
    setWorking(true);
    notify("");
    setError("");
    try {
      await task();
    } catch (e) {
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
        await send(remove ? "agentDisconnect" : "agentConnect", {
          id: target.id,
          revision: target.revision,
          workspace,
          enabled,
        });
        if (restricted && !remove) {
          const next = await window.nami.call("agentApps", { progress: true });
          const managedApp = next.managed.find((a: AgentApp) => a.id === target.id);
          if (managedApp?.pairSlot) return prepare(managedChoice(managedApp));
        }
      } else if (install) {
        await send("agentInstall", {
          workspace,
          enabled,
          installer: host?.installer,
          update: host?.needsExtensionUpdate,
        });
      } else {
        if (!enabled) await send("mcp", { enabled: true, workspace });
        if (action === "Connect via MCP" || action === "Manual setup") {
          const raw = await send("agentConfig", { client: "json", workspace });
          const nextConfig: Connector = JSON.parse(raw).mcpServers.namicut;
          const setup = manualSetup(host?.name ?? "", nextConfig);
          open({ action: "MCP setup", ...setup, config: nextConfig, host });
          await copy(setup.text, "Setup");
          return;
        }
      }
      open();
    });
  }

  async function copy(value: string, copyLabel: string) {
    try {
      await window.nami.call("agentCopy", { text: value, workspace });
      setRetry(undefined);
      notify(copyLabel + " copied");
    } catch {
      setRetry({ value, label: copyLabel });
      setError(
        copyLabel === "CLI command"
          ? "Couldn’t copy the command. Try again."
          : "Couldn’t copy. Try again or select the text in Setup details.",
      );
    }
  }

  function controls(name: string, key: string, p?: Permission, a?: Connection) {
    const ids = p?.sessions ?? a?.sessions ?? [];
    return (
      <AgentOptions name={name}>
        {(closeMenu) => (
          <>
            {p?.role && (
              <button
                role="menuitem"
                disabled={unavailable || !enabled}
                onClick={() => {
                  closeMenu();
                  choose(p);
                }}
              >
                <SettingsIcon name="shield" size={15} />
                Permissions
              </button>
            )}
            {!!ids.length && (
              <button
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  open({ action: "Active sessions", key, name });
                }}
              >
                <SettingsIcon name="pair" size={15} />
                View sessions ({ids.length})
              </button>
            )}
            {p?.role && !otherSetup(p) && (
              <button
                role="menuitem"
                disabled={unavailable || !enabled}
                onClick={() => {
                  closeMenu();
                  reconnect(p);
                }}
              >
                <SettingsIcon name="refresh" size={15} />
                Refresh tools
              </button>
            )}
            <button
              role="menuitem"
              onClick={() => {
                closeMenu();
                open({ action: "Connection details", key, name });
              }}
            >
              <SettingsIcon name="info" size={15} />
              Connection details
            </button>
            {a && !a.manual && !restricted && a.connected && a.available && !a.tracked && !a.outdated && (
              <button
                role="menuitem"
                disabled={working}
                onClick={() => {
                  closeMenu();
                  open({ action: "Track activity", app: a });
                }}
              >
                <SettingsIcon name="link" size={15} />
                Track activity
              </button>
            )}
            {(p?.role || (a && !a.manual && a.connected && !a.problem && a.available)) && <hr />}
            {p?.role && (
              <button
                role="menuitem"
                className="danger"
                disabled={working || !enabled}
                onClick={() => {
                  closeMenu();
                  open({ action: "Revoke access", permission: p });
                }}
              >
                <SettingsIcon name="lock" size={15} />
                Revoke access
              </button>
            )}
            {a && !a.manual && a.connected && !a.problem && a.available && (
              <button
                role="menuitem"
                className="danger"
                disabled={working}
                onClick={() => {
                  closeMenu();
                  open({ action: "Remove setup", app: a });
                }}
              >
                <SettingsIcon name="trash" size={15} />
                Remove setup
              </button>
            )}
          </>
        )}
      </AgentOptions>
    );
  }

  const notice = error ? (
    <p className="nami-settings-error" role="alert">
      {error}
    </p>
  ) : (
    check && (
      <p className="sx-note-line" role="status">
        {check}
      </p>
    )
  );

  const field = (key: string, value: string) => (
    <div className="sx-keyline sx-inline-fields" key={key}>
      <label className="sx-field">
        <b>{key}</b>
        <input readOnly className="mono" value={value} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <button className="sx-btn" disabled={working} onClick={() => void run(() => copy(value, key))}>
        Copy
      </button>
    </div>
  );

  const installRow = (h: AgentHost) => (
    <div key={h.name} data-host={h.name} className="sx-row sx-pickagent">
      <span className="sx-logo">
        <AgentLogo name={h.name} native={h.icon} />
      </span>
      <b>{h.name}</b>
      <div className="sx-right">
        <button
          className="sx-btn"
          onClick={() =>
            open({
              action: h.installer ? "Open installer" : h.name === "Claude Desktop" ? "Practice profile" : "Manual setup",
              host: h,
            })
          }
        >
          {h.installer ? "Connect" : h.name === "Claude Desktop" ? "How to" : "Set up"}
        </button>
      </div>
    </div>
  );

  const sampleAction = (p: Permission, signal: string) => {
    if (p.slot === "cli" || (signal !== "Ready" && signal !== "Connected")) return null;
    if (!canTryEdit(p)) {
      return (
        <button className="sx-btn" disabled={unavailable} onClick={() => choose(p)}
          title="To try an edit, choose Editor and enable Make new projects">
          Permissions
        </button>
      );
    }
    return (
      <button className="sx-btn" disabled={unavailable} onClick={() => open({ action: "Try an edit", slot: p.slot })}>
        Try an edit
      </button>
    );
  };

  /* ---------- Inline Sub-views ---------- */
  if (sheet?.action === "Try an edit") {
    const agent = permissions?.find(p => p.slot === sheet.slot);
    return (
      <div className="sx-subform sx-agent-sub">
        {enabled && !loadError && agent && canTryEdit(agent) ? (
          <SampleEdit key={agent.id} agent={agent} workspace={workspace} onClose={onClose} />
        ) : (
          <p className="sx-sub-copy" role="status">
            {refreshing ? "Checking access…" : "Check agent access. This example needs Editor and Make new projects."}
          </p>
        )}
      </div>
    );
  }
  if (sheet) {
    return (
      <div className="sx-subform sx-agent-sub">
        {info ? (
          info.action === "Active sessions" ? (
            <section className="sx-sec">
              {!sessions.length && <p className="sx-note-line">No active sessions right now.</p>}
              {sessions.map((id, i) => {
                const row = agents.find((r) => r.id === id);
                return (
                  <div className="sx-row" key={id}>
                    <div className="sx-session-copy">
                      <b>{row?.label || info.name + " " + (i + 1)}</b>
                      <span>{row ? [row.projectName, stateLine(row)].filter(Boolean).join(" · ") : "Connected"}</span>
                    </div>
                    <div className="sx-right">
                      <button
                        className="sx-btn is-danger"
                        disabled={working}
                        onClick={() =>
                          void run(async () => {
                            await send("agentStop", { id });
                          })
                        }
                      >
                        Stop
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          ) : (
            <>
              {policy && reference(policy.slot) && (
                <p className="sx-note-line">Setup {reference(policy.slot)}</p>
              )}
              {app && setupAction === "Fix" ? (
                <>
                  <p className="sx-sub-copy">
                    {app.problem || `Install the ${app.name} command-line tool or set up MCP manually.`}
                  </p>
                  <p className="sx-sub-copy"><strong>{app.file}</strong></p>
                  <div className="sx-foot">
                    <span className="sx-spacer" />
                    <button
                      className="sx-btn"
                      disabled={unavailable || refreshing || !workspace}
                      onClick={() => open({ action: "Manual setup", host: { name: app.name } })}
                    >
                      Manual setup
                    </button>
                    <button
                      className="sx-btn is-main"
                      disabled={refreshing}
                      onClick={() => {
                        setSheet({ ...info, rechecked: true });
                        refresh();
                      }}
                    >
                      {refreshing ? "Checking…" : "Check again"}
                    </button>
                  </div>
                  {info.rechecked && !refreshing && (
                    <p className="sx-note-line" role="status">
                      {loadError ? "Couldn’t check settings. Try again." : "Still needs attention."}
                    </p>
                  )}
                </>
              ) : app && (setupAction === "Connect" || setupAction === "Reconnect") ? (
                <div className="sx-row">
                  <b>{app.name}</b>
                  <div className="sx-right">
                    <button className="sx-btn is-main" disabled={unavailable || refreshing || !workspace}
                      onClick={() => open({ action: setupAction, app })}>
                      {setupAction}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="sx-sub-copy">
                  {app && !app.available
                    ? "Command unavailable. Check the app’s MCP settings."
                    : policy?.role && !policy.live
                      ? "Ask " + info.name + " to list your NamiCut projects. If tools are missing, start a new session there."
                      : "Workspace · " + label}
                </p>
              )}
            </>
          )
        ) : sheet.action === "Finish setup" ? (
          <>
            <p className="sx-sub-copy">
              {sheet.handoffId
                ? sheet.step === "ready"
                  ? `Ask ${sheet.name} to list your NamiCut projects.`
                  : `Approve NamiCut in ${sheet.name}. If installed, ask it to list your projects.`
                : `Enable NamiCut in ${sheet.name}, then ask it to list your projects. Review access here when it appears.`}
            </p>
            <div className="sx-foot">
              {sheet.handoffId && (
                <button
                  className="sx-btn is-danger"
                  disabled={working}
                  onClick={() =>
                    void run(async () => {
                      await send("agentDismiss", { id: sheet.handoffId, workspace });
                      open();
                    })
                  }
                >
                  Dismiss
                </button>
              )}
              <span className="sx-spacer" />
              {sheet.host?.installer && sheet.step === "approval" && (
                <button
                  className="sx-btn"
                  disabled={working}
                  onClick={() => open({ action: "Open installer", host: sheet.host! })}
                >
                  Reopen installer
                </button>
              )}
              <button
                className="sx-btn is-main"
                onClick={() => {
                  refresh();
                  close();
                }}
              >
                Check again
              </button>
            </div>
          </>
        ) : action === "Limit agent access" ? (
          <>
            <p className="sx-sub-copy">
              This ends shared access to <strong>{label}</strong>. Each app will need your approval to reconnect. Older connectors may need a new setup.
            </p>
            {visible.length > 0 && (
              <section className="sx-sec is-compact">
                {visible.map((a) => (
                  <div className="sx-row sx-pickagent" key={a.id}>
                    <span className="sx-logo">
                      <AgentLogo name={a.name} native={nativeIcon(a.name)} />
                    </span>
                    <b>{a.name}</b>
                    <div className="sx-right">
                      <span className="sx-state">Reconnect</span>
                    </div>
                  </div>
                ))}
              </section>
            )}
            <p className="sx-note-line">This mode supports viewing, editing and agent teams. You can’t switch back to shared access.</p>
            <div className="sx-foot">
              <span className="sx-spacer" />
              <button className="sx-btn is-plain" disabled={working} onClick={close}>
                Cancel
              </button>
              <button className="sx-btn is-main" disabled={working} onClick={() => change("switch")}>
                Switch permissions
              </button>
            </div>
          </>
        ) : action === "Revoke access" ? (
          <>
            <p className="sx-sub-copy">
              This ends current sessions for <strong>{permission?.name}</strong> and blocks future access until you approve this app again.
            </p>
            <div className="sx-foot">
              <span className="sx-spacer" />
              <button className="sx-btn is-plain" disabled={working} onClick={close}>
                Cancel
              </button>
              <button className="sx-btn is-danger" disabled={working} onClick={() => change("revoke")}>
                Revoke access
              </button>
            </div>
          </>
        ) : permission ? (
          <>
            {identify(permission) && reference(permission.slot) && (
              <p className="sx-note-line">Setup {reference(permission.slot)}</p>
            )}
            <section className="sx-sec">
              <div className="sx-row is-top-clean">
                <b>Role</b>
                <div className="sx-right">
                  <div className="sx-seg" role="radiogroup" aria-label="Agent role">
                    {roles.map((r) => (
                      <button
                        key={r}
                        role="radio"
                        aria-checked={role === r}
                        className={role === r ? "on" : ""}
                        title={roleHelp[r]}
                        onClick={() => setRole(r)}
                      >
                        <SettingsIcon name={r === "viewer" ? "eye" : r === "editor" ? "general" : "pencil"} size={14} />
                        {roleLabels[r]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="sx-row">
                <b>All current and future videos</b>
                <div className="sx-right">
                  <button
                    className={`nami-settings-switch ${all ? "on" : ""}`}
                    role="switch"
                    aria-checked={all}
                    aria-label="All current and future videos"
                    onClick={() => {
                      setAll((v) => !v);
                      setExpanded(true);
                    }}
                  />
                </div>
              </div>
              {!all && (
                <>
                  <button
                    className="sx-row"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((v) => !v)}
                  >
                    <b>Selected videos</b>
                    <span className="sx-right">
                      <span className="sx-state">
                        {projectScopeLabel(all, selected, permission.rules ?? [], role === "full" && allowCreate, projects)}
                      </span>
                      <SettingsIcon name={expanded ? "up" : "down"} size={14} strokeWidth={2} />
                    </span>
                  </button>
                  {expanded && (
                    <div className="sx-proj-box">
                      {projects.length > 0 && (
                        <div className="sx-proj-bar">
                          <input
                            type="search"
                            placeholder="Search videos"
                            aria-label="Search videos"
                            value={search}
                            onChange={(e) => {
                              setSearch(e.target.value);
                              anchor.current = "";
                            }}
                          />
                          <button
                            className="sx-btn"
                            disabled={!matches.length}
                            onClick={() => setSelected([...new Set([...selected, ...matches.map((p) => p.id)])])}
                          >
                            All ({matches.length})
                          </button>
                          <button className="sx-btn is-plain" disabled={!selected.length} onClick={() => setSelected([])}>
                            Clear
                          </button>
                        </div>
                      )}
                      <div className="sx-proj-list">
                        {matches.map((p, i) => (
                          <label key={p.id}>
                            <input
                              type="checkbox"
                              checked={selected.includes(p.id)}
                              onChange={(e) => {
                                const j = (e.nativeEvent as MouseEvent).shiftKey
                                  ? matches.findIndex((m) => m.id === anchor.current)
                                  : -1;
                                const ids = matches.slice(j < 0 ? i : Math.min(i, j), Math.max(i, j) + 1).map((m) => m.id);
                                anchor.current = p.id;
                                setSelected(
                                  e.target.checked
                                    ? [...new Set([...selected, ...ids])]
                                    : selected.filter((x) => !ids.includes(x)),
                                );
                              }}
                            />
                            <span title={p.name}>{p.name}</span>
                          </label>
                        ))}
                        {!projects.length && <span className="sx-note-line">No videos yet</span>}
                      </div>
                      <div className="sx-proj-bar">
                        <input
                          aria-label="New project name"
                          placeholder="New video name"
                          maxLength={100}
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                        />
                        <button
                          className="sx-btn"
                          disabled={!newName.trim() || working}
                          onClick={() =>
                            void run(async () => {
                              const created = await window.nami.call("agentPermissions", {
                                action: "newProject",
                                workspace,
                                name: newName,
                              });
                              setProjects([...projects, created]);
                              setNewName("");
                              setSelected([created.id]);
                              setExpanded(false);
                            })
                          }
                        >
                          Create
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
              {role === "full" && (
                <>
                  <div className="sx-row">
                    <b>Make new projects</b>
                    <div className="sx-right">
                      <button
                        className={`nami-settings-switch ${allowCreate ? "on" : ""}`}
                        role="switch"
                        aria-checked={allowCreate}
                        aria-label="Make new projects"
                        onClick={() => setAllowCreate((v) => !v)}
                      />
                    </div>
                  </div>
                  <div className="sx-row">
                    <b>Use and edit my Library</b>
                    <div className="sx-right">
                      <button
                        className={`nami-settings-switch ${options.library ? "on" : ""}`}
                        role="switch"
                        aria-checked={!!options.library}
                        aria-label="Use and edit my Library"
                        onClick={() => setOptions({ ...options, library: !options.library })}
                      />
                    </div>
                  </div>
                  <div className="sx-row">
                    <b>Ask to post</b>
                    <div className="sx-right">
                      <button
                        className={`nami-settings-switch ${options.posting ? "on" : ""}`}
                        role="switch"
                        aria-checked={!!options.posting}
                        aria-label="Ask to post"
                        onClick={() => setOptions({ ...options, posting: !options.posting })}
                      />
                    </div>
                  </div>
                  <div className="sx-row">
                    <b>Source folder</b>
                    <div className="sx-right">
                      {options.folder && (
                        <button
                          className="sx-btn is-plain"
                          onClick={() => setOptions({ ...options, folder: undefined })}
                        >
                          Remove
                        </button>
                      )}
                      <button
                        className="sx-btn sx-path-btn"
                        title={options.folder || "Share source folder"}
                        onClick={() =>
                          void run(async () => {
                            const folder = await window.nami.call("agentPermissions", { action: "folder", workspace });
                            if (folder) setOptions((v) => ({ ...v, folder }));
                          })
                        }
                      >
                        <SettingsIcon name="folder" size={14} strokeWidth={1.9} />
                        <span>{options.folder?.split(/[\\/]/).pop() || "Choose folder…"}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
            {!!permission.rules?.length && (
              <details className="sx-details">
                <summary>Project exceptions ({permission.rules.length})</summary>
                {permission.rules.map((r) => (
                  <p className="sx-note-line" key={r.id}>
                    {projects.find((p) => p.id === r.id)?.name ?? "Unavailable video"} ·{" "}
                    {r.role === "none" ? "No access" : roleLabels[r.role]}
                  </p>
                ))}
              </details>
            )}
            <div className="sx-lock-note" id="agent-access-note">
              <SettingsIcon name="lock" size={14} strokeWidth={1.8} />
              <div>
                {createOnly && <strong>To edit an existing video, choose it under Selected videos.</strong>}
                {needsVideo && <strong>Choose a video under Selected videos to continue.</strong>}
                {requestOnly && <strong>No videos shared. The agent can request access by link.</strong>}
                {permission.slot === "cli" && <strong>All NamiCut CLI commands on this computer share this access.</strong>}
                <div>Helper agents get the same access. The agent may send project content to its AI provider.</div>
                <div>{role === "full" && options.posting
                  ? "Posting needs your approval. Paid tools stay off."
                  : "Publishing and paid tools stay off."}</div>
              </div>
            </div>
            <div className="sx-foot">
              {(!permission.managed || permission.id) && (
                <button
                  className="sx-btn is-danger"
                  disabled={working}
                  onClick={() =>
                    permission.role ? open({ action: "Revoke access", permission }) : change("revoke")
                  }
                >
                  {permission.role ? "Disconnect" : "Decline"}
                </button>
              )}
              <span className="sx-spacer" />
              <button className="sx-btn is-plain" disabled={working} onClick={close}>
                Cancel
              </button>
              <button
                className="sx-btn is-main"
                aria-describedby="agent-access-note"
                disabled={working || needsVideo}
                onClick={() => change("approve")}
              >
                {permission.role ? "Save" : requestOnly ? "Connect only" : "Allow access"}
              </button>
            </div>
          </>
        ) : action === "Add agent" ? (
          <>
            <section className="sx-sec">
              {availableCount === 0 && (
                <p className="sx-note-line">No new agents found on this {words.computer}. Install one, then scan again.</p>
              )}
              {availableHosts.filter((h) => h.installer || h.name === "Claude Desktop").map(installRow)}
              {installed.map((a) => (
                <div key={a.id} data-agent={a.id} className="sx-row sx-pickagent">
                  <span className="sx-logo">
                    <AgentLogo name={a.name} native={nativeIcon(a.name)} />
                  </span>
                  <b>{a.name}</b>
                  <div className="sx-right">
                    <button className="sx-btn" onClick={() => open({ action: "Connect", app: a })}>
                      Connect
                    </button>
                  </div>
                </div>
              ))}
              {availableHosts.filter((h) => !h.installer && h.name !== "Claude Desktop").map(installRow)}
            </section>
            <section className="sx-sec is-compact">
              <button className="sx-row" onClick={() => open({ action: "Find an agent" })}>
                <b>Can’t find your app?</b>
                <span className="sx-right">
                  <SettingsIcon name="next" size={16} strokeWidth={2} />
                </span>
              </button>
              <button className="sx-row" onClick={() => open({ action: "Connect via MCP" })}>
                <b>Another app (MCP)</b>
                <span className="sx-right">
                  <SettingsIcon name="next" size={16} strokeWidth={2} />
                </span>
              </button>
            </section>
          </>
        ) : action === "Find an agent" ? (
          <>
            <p className="sx-sub-copy">
              Install and open your app once. For Claude Code, Codex, Grok or Antigravity, install its command-line tool too.
            </p>
            <p className="sx-note-line">Already set up? Check your connections first.</p>
            <div className="sx-foot">
              <span className="sx-spacer" />
              <button className="sx-btn" onClick={() => open({ action: "Advanced" })}>
                Advanced setup
              </button>
              <button
                className="sx-btn is-main"
                onClick={() => {
                  refresh();
                  open({ action: "Add agent" });
                }}
              >
                Scan again
              </button>
            </div>
          </>
        ) : practice ? (
          <>
            <p className="sx-sub-copy">
              The extension connects to your regular NamiCut workspace. Open Agents in your regular profile to install it.
            </p>
            <div className="sx-foot">
              <span className="sx-spacer" />
              <button className="sx-btn" onClick={() => open({ action: "Add agent" })}>
                Back
              </button>
            </div>
          </>
        ) : action === "Advanced" ? (
          <>
            <section className="sx-sec">
              <div className="sx-head">
                <h3>Connection</h3>
              </div>
              {!restricted && (
                <div className="sx-row">
                  <b>Test the connection</b>
                  <div className="sx-right">
                    {check && <span className="sx-state">{check}</span>}
                    <button
                      className="sx-btn"
                      disabled={working || !enabled}
                      onClick={() =>
                        void run(async () => {
                          setCheck("Testing…");
                          setCheck((await send("agentCheck")) ? "Works" : "Test failed");
                        })
                      }
                    >
                      Test
                    </button>
                  </div>
                </div>
              )}
              <div className="sx-row">
                <b>Manual setup (MCP)</b>
                <div className="sx-right">
                  <button className="sx-btn" disabled={working} onClick={() => open({ action: "Connect via MCP" })}>
                    Set up
                  </button>
                </div>
              </div>
              <div className="sx-row">
                <b>CLI command</b>
                <div className="sx-right">
                  {toast === "CLI command copied" && (
                    <span className="sx-state">
                      <i className="sx-tick">
                        <SettingsIcon name="check" size={18} strokeWidth={2.2} />
                      </i>
                      Copied
                    </span>
                  )}
                  <button
                    className="sx-btn"
                    disabled={working || !enabled}
                    onClick={() =>
                      void run(async () => {
                        const cli = await send("agentConfig", { client: "cli", workspace });
                        await copy(cli, "CLI command");
                      })
                    }
                  >
                    <SettingsIcon name="copy" size={14} strokeWidth={2} />
                    Copy
                  </button>
                </div>
              </div>
              {!enabled && <p className="sx-note-line">Turn on Let agents edit to test or copy CLI commands.</p>}
            </section>
          </>
        ) : sheet.action === "MCP setup" && config ? (
          <>
            {restricted && config.env.NAMICUT_SETUP_ID && (
              <p className="sx-note-line">Setup {reference(config.env.NAMICUT_SETUP_ID)}</p>
            )}
            <p className="sx-sub-copy">
              {host?.name === "OpenCode" ? (
                "Add the NamiCut entry to your active OpenCode configuration. Keep your other settings."
              ) : sheet.file ? (
                <>
                  Add the NamiCut entry to <strong>{sheet.file}</strong>. Keep your other settings.
                </>
              ) : (
                "Paste the setup into your agent’s local MCP settings."
              )}
            </p>
            {retry && (
              <div className="sx-row">
                <b>Couldn’t copy automatically</b>
                <div className="sx-right">
                  <button className="sx-btn" disabled={working} onClick={() => void run(() => copy(retry.value, retry.label))}>
                    Retry copy
                  </button>
                </div>
              </div>
            )}
            <details className="sx-details" open={!!retry}>
              <summary>Setup details</summary>
              {field("Command", config.command)}
              {config.args.map((v, i) => field("Argument " + (i + 1), v))}
              {Object.entries(config.env).map(([k, v]) => field(k, v))}
              <pre className="pub-preview">{sheet.text}</pre>
            </details>
            <div className="sx-foot">
              {toast && (
                <span className="sx-state">
                  <i className="sx-tick">
                    <SettingsIcon name="check" size={18} strokeWidth={2.2} />
                  </i>
                  {toast}
                </span>
              )}
              <span className="sx-spacer" />
              <button className="sx-btn" disabled={working} onClick={() => void run(() => copy(sheet.text, "Setup"))}>
                <SettingsIcon name="copy" size={14} strokeWidth={2} />
                Copy again
              </button>
              <button className="sx-btn is-main" onClick={close}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            {install && host?.needsExtensionUpdate && (
              <p className="sx-sub-copy">
                This extension can’t request access. Approve the update in Claude Desktop, then start a new chat and ask for your NamiCut projects.
              </p>
            )}
            {install && !host?.needsExtensionUpdate && (
              <p className="sx-sub-copy">
                Review and approve {host?.installer === "claude" ? "the NamiCut extension" : "NamiCut"} in {host?.name}.
              </p>
            )}
            {action === "Manual setup" && <p className="sx-sub-copy">Copy the local MCP configuration for {host?.name}.</p>}
            {action === "Track activity" && (
              <p className="sx-sub-copy">
                Add a non-secret label to the NamiCut entry in {target?.name}. Your existing setup works without it.
              </p>
            )}
            {target && !enabled && restricted && !remove && (
              <p className="sx-sub-copy">Turn on agent access for {label}.</p>
            )}
            {target && action !== "Track activity" && (
              <p className="sx-sub-copy">
                {remove
                  ? "Remove NamiCut from "
                  : action === "Reconnect"
                    ? "Replace the NamiCut entry in "
                    : "Add NamiCut to "}
                {target.name}’s settings.
              </p>
            )}
            {action === "Connect via MCP" && (
              <p className="sx-sub-copy">
                For agents that support a local MCP server (stdio). Paste the setup into your agent’s MCP settings.
              </p>
            )}
            {restricted ? (
              <p className="sx-note-line">
                {remove ? "This revokes access for this setup."
                  : target && action !== "Track activity"
                    ? "Next, choose what this agent can do and which videos it can use."
                    : "Choose access after setup."}
              </p>
            ) : remove ? (
              <p className="sx-note-line">Running sessions can still use NamiCut. Turn off Let agents edit to stop all sessions.</p>
            ) : (
              <p className="sx-note-line">
                {!enabled && "Enable shared access. "}Agents can read and edit all videos in <strong>{label}</strong> and may send text or images to their AI provider.
                {!enabled &&
                  (configured.length
                    ? " " + configured.join(", ") + " and other configured agents can reconnect."
                    : " Other configured agents can reconnect.")}
              </p>
            )}
            {target && (
              <details className="sx-details">
                <summary>Setup details</summary>
                <p className="sx-note-line">{target.file}</p>
                <p className="sx-note-line">Entry · namicut</p>
              </details>
            )}
            <div className="sx-foot">
              {install && error && host && (
                <button className="sx-btn" onClick={() => open({ action: "Manual setup", host })}>
                  Advanced setup
                </button>
              )}
              <span className="sx-spacer" />
              <button className="sx-btn is-plain" disabled={working} onClick={close}>
                Cancel
              </button>
              <button className={`sx-btn ${remove ? "is-danger" : "is-main"}`} disabled={working} onClick={confirm}>
                {working
                  ? "Working…"
                  : install
                    ? "Open " + (host?.installer === "claude" ? "Claude" : host?.name)
                    : action === "Connect via MCP" || action === "Manual setup"
                      ? "Copy setup"
                      : action === "Enable access"
                        ? "Enable"
                        : action}
              </button>
            </div>
          </>
        )}
        {!(retry && config) && notice}
      </div>
    );
  }

  /* ---------- Main Agents View ---------- */
  const unmatchedPermissions = (permissions ?? []).filter((p) => !visible.some((a) => assigned(a)?.id === p.id));
  const pendingHandoffs = pending.filter((h) => !permissions?.some((p) => p.name === h.name));

  return (
    <div className="sx-agents-main">
      {loadError && (
        <div className="sx-row is-top-clean" role="alert">
          <b>Couldn’t load agent access.</b>
          <div className="sx-right">
            <button className="sx-btn" onClick={refresh}>
              Retry
            </button>
          </div>
        </div>
      )}

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Your agents</h3>
        </div>
        <div className="sx-grid">
          {unmatchedPermissions.map((p) => {
            const rawStatus = !enabled
              ? "Paused"
              : p.slot === "desktop" && upgrade
                ? "Update required"
                : otherSetup(p) && !p.live
                  ? "Different setup"
                  : approvalStatus(p, initialProject);
            const signal = rawStatus.split(" · ")[0];
            const sessionCount = p.sessions?.length ?? 0;
            return (
              <div className="sx-app-card" key={p.id}>
                <div className="sx-app-card-top">
                  <span className="sx-logo">
                    <AgentLogo name={p.name} native={nativeIcon(p.name)} />
                  </span>
                  <div className="sx-card-meta">
                    <span className="sx-state" title={rawStatus}>
                      <i className={`sx-dot ${statusTone(signal)}`} />
                      {signal}
                    </span>
                    {sessionCount > 1 && (
                      <button
                        className="sx-session-pill"
                        onClick={() => open({ action: "Active sessions", key: p.id, name: p.name })}
                      >
                        {sessionCount} sessions
                      </button>
                    )}
                  </div>
                </div>
                <div className="sx-app-card-foot">
                  <b title={identify(p) && reference(p.slot) ? `${p.name} · ${reference(p.slot)}` : p.name}>{p.name}</b>
                  <div className="sx-card-actions">
                    {p.slot === "desktop" && upgrade ? (
                      <button
                        className="sx-btn"
                        disabled={working || !enabled || loadError}
                        onClick={() => open({ action: "Open installer", host: upgrade })}
                      >
                        Update
                      </button>
                    ) : !p.role ? (
                      <button
                        className="sx-btn is-main"
                        disabled={unavailable || !enabled}
                        onClick={() => choose(p)}
                      >
                        Review
                      </button>
                    ) : null}
                    {sampleAction(p, signal)}
                    {controls(p.name, p.id, p)}
                  </div>
                </div>
              </div>
            );
          })}

          {pendingHandoffs.map((h) => {
            const appHost = hosts.find((row) => row.name === h.name);
            const status = !enabled ? "Paused" : h.step === "ready" ? "Awaiting first call" : "Awaiting approval";
            return (
              <div className="sx-app-card" key={h.id} data-handoff={h.name}>
                <div className="sx-app-card-top">
                  <span className="sx-logo">
                    <AgentLogo name={h.name} native={appHost?.icon} />
                  </span>
                  <span className="sx-state">
                    <i className={`sx-dot ${statusTone(status)}`} />
                    {status}
                  </span>
                </div>
                <div className="sx-app-card-foot">
                  <b>{h.name}</b>
                  <button
                    className="sx-btn"
                    onClick={() =>
                      open({ action: "Finish setup", name: h.name, handoffId: h.id, step: h.step, host: appHost })
                    }
                  >
                    Finish
                  </button>
                </div>
              </div>
            );
          })}

          {installedDesktop && !permissions?.some((p) => p.slot === "desktop") && (
            <div className="sx-app-card">
              <div className="sx-app-card-top">
                <span className="sx-logo">
                  <AgentLogo name={installedDesktop.name} native={installedDesktop.icon} />
                </span>
                <span className="sx-state">
                  <i className={`sx-dot ${statusTone(!enabled ? "Paused" : upgrade ? "Update required" : "Extension installed")}`} />
                  {!enabled ? "Paused" : upgrade ? "Update required" : "Extension installed"}
                </span>
              </div>
              <div className="sx-app-card-foot">
                <b>{installedDesktop.name}</b>
                {upgrade ? (
                  <button
                    className="sx-btn"
                    disabled={working || !enabled || loadError}
                    onClick={() => open({ action: "Open installer", host: upgrade })}
                  >
                    Update
                  </button>
                ) : (
                  <button
                    className="sx-btn"
                    disabled={!enabled}
                    onClick={() => open({ action: "Finish setup", name: installedDesktop.name, host: installedDesktop })}
                  >
                    Finish
                  </button>
                )}
              </div>
            </div>
          )}

          {visible.map((a) => {
            const grant = assigned(a);
            const setup = !a.manual && agentSetupAction(a, restricted, !!grant);
            const needsSetup = setup === "Connect";
            const needsHelp = setup === "Fix";
            const repair = setup === "Reconnect";
            const fullStatus = !enabled
              ? "Paused"
              : needsHelp || repair
                ? "Needs attention"
                : needsSetup
                  ? "Available"
                  : grant
                    ? approvalStatus(grant, initialProject)
                    : restricted
                      ? "Not approved"
                      : a.live
                        ? "Connected"
                        : a.lastUsed
                          ? "Last used " + ago(a.lastUsed)
                          : "Configured";
            const signal = fullStatus.split(" · ")[0];
            const namesakes = visible.filter((row) => row.name === a.name && !!row.manual === !!a.manual);
            const displayName = namesakes.length > 1 ? a.name + " " + (namesakes.indexOf(a) + 1) : a.name;
            const sessionCount = (grant?.sessions ?? a.sessions)?.length ?? 0;

            return (
              <div className="sx-app-card" key={a.id} data-agent={a.manual ? "manual" : a.id}>
                <div className="sx-app-card-top">
                  <span className="sx-logo">
                    <AgentLogo name={a.name} native={nativeIcon(a.name)} />
                  </span>
                  <div className="sx-card-meta">
                    {!needsSetup && (
                      <span className="sx-state" title={fullStatus}>
                        <i className={`sx-dot ${statusTone(signal)}`} />
                        {signal}
                      </span>
                    )}
                    {sessionCount > 1 && (
                      <button
                        className="sx-session-pill"
                        onClick={() => open({ action: "Active sessions", key: a.id, name: displayName })}
                      >
                        {sessionCount} sessions
                      </button>
                    )}
                  </div>
                </div>
                <div className="sx-app-card-foot">
                  <b title={displayName}>{displayName}</b>
                  <div className="sx-card-actions">
                    {needsHelp ? (
                      <button
                        className="sx-btn"
                        disabled={working}
                        onClick={() => open({ action: "Connection details", key: a.id, name: displayName })}
                      >
                        Fix
                      </button>
                    ) : !a.manual && (needsSetup || repair) ? (
                      <button
                        className="sx-btn"
                        disabled={unavailable || !workspace}
                        onClick={() => open({ action: repair ? "Reconnect" : "Connect", app: a })}
                      >
                        {repair ? "Reconnect" : "Connect"}
                      </button>
                    ) : grant && !grant.role ? (
                      <button
                        className="sx-btn is-main"
                        disabled={unavailable || !enabled}
                        onClick={() =>
                          choose(
                            !a.manual && a.pairSlot && a.available ? { ...managedChoice(a), id: grant.id } : grant,
                          )
                        }
                      >
                        Review
                      </button>
                    ) : !a.manual && restricted && a.pairSlot && !grant ? (
                      <button
                        className="sx-btn"
                        disabled={unavailable || !enabled}
                        onClick={() => choose(managedChoice(a))}
                      >
                        Allow
                      </button>
                    ) : null}
                    {grant && sampleAction(grant, signal)}
                    {controls(displayName, a.id, grant, a)}
                  </div>
                </div>
              </div>
            );
          })}

          <button
            className="sx-add"
            disabled={working}
            onClick={() => (workspace ? open({ action: "Add agent" }) : chooseWorkspace())}
          >
            <SettingsIcon name="plus" size={20} strokeWidth={1.8} />
            <b>{workspace ? "Add agent" : "Choose workspace"}</b>
          </button>
        </div>
      </section>

      {notice}
      {toast && (
        <p className="sx-note-line" role="status">
          {toast}
        </p>
      )}

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Control</h3>
        </div>
        <div className="sx-row">
          <b>Let agents edit</b>
          <div className="sx-right">
            <button
              className={`nami-settings-switch ${enabled ? "on" : ""}`}
              role="switch"
              aria-checked={enabled}
              aria-label="Let agents edit"
              disabled={!workspace || working}
              onClick={() =>
                enabled
                  ? void run(async () => {
                      await send("mcp", { enabled: false, workspace });
                    })
                  : open({ action: "Enable access" })
              }
            />
          </div>
        </div>
        <div className="sx-row">
          <b>Agent light</b>
          <div className="sx-right">
            <button
              className={`nami-settings-switch ${agentLight ? "on" : ""}`}
              role="switch"
              aria-checked={agentLight}
              aria-label="Agent light"
              onClick={() => setAgentLight(!agentLight)}
            />
          </div>
        </div>
        {workspace && permissions === null && (
          <button
            className="sx-row"
            disabled={working}
            onClick={() => open({ action: "Limit agent access" })}
          >
            <b>Limit access by app</b>
            <span className="sx-right">
              <SettingsIcon name="next" size={16} strokeWidth={2} />
            </span>
          </button>
        )}
        <button className="sx-row" onClick={() => open({ action: "Advanced" })}>
          <b>Advanced</b>
          <span className="sx-right">
            <SettingsIcon name="next" size={16} strokeWidth={2} />
          </span>
        </button>
      </section>
    </div>
  );
}
