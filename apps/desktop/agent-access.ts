import { promises as fs } from "node:fs";
import { atomic } from "../../packages/project-core/store";

/** The user's explicit choice to let agents reach one workspace. Absent means off. */
export type AgentAccess = {
  schemaVersion: 1;
  enabled: boolean;
  workspace: string;
  changedAt: string;
};

export async function readAccess(file: string): Promise<AgentAccess | null> {
  try {
    const value = JSON.parse(await fs.readFile(file, "utf8"));
    if (
      value?.schemaVersion !== 1 ||
      typeof value.enabled !== "boolean" ||
      typeof value.workspace !== "string"
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

export function writeAccess(file: string, enabled: boolean, workspace: string) {
  const value: AgentAccess = {
    schemaVersion: 1,
    enabled,
    workspace,
    changedAt: new Date().toISOString(),
  };
  return atomic(file, value);
}

/** Access never follows the app into a different workspace on its own. */
export function shouldRestore(access: AgentAccess | null, workspace: string) {
  return !!access?.enabled && !!workspace && access.workspace === workspace;
}

export type Connector = {
  command: string;
  args: string[];
  env: Record<string, string>;
};

/** The NamiCut binary runs the connector as plain Node, so agents need no separate Node install. */
export function connector(
  executable: string,
  script: string,
  connectionFile: string,
): Connector {
  return {
    command: executable,
    args: [script, "--connection", connectionFile],
    env: { ELECTRON_RUN_AS_NODE: "1" },
  };
}

const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";

/** Text the user runs or pastes themselves. */
export function setupText(client: string, c: Connector, windows = process.platform === "win32") {
  if (windows && (client === "claude" || client === "codex")) {
    // Double quotes work in Command Prompt and PowerShell alike. A Windows path can't hold one. JSON arguments lose theirs.
    const env = Object.entries(c.env).map(([k, v]) => `--env ${k}=${v}`).join(" ");
    return `${client} mcp add ${client === "claude" ? "--scope user " : ""}namicut ${env} -- ${[c.command, ...c.args].map(v => `"${v}"`).join(" ")}`;
  }
  if (client === "claude")
    return `claude mcp add-json --scope user namicut ${quote(
      JSON.stringify({ type: "stdio", ...c }),
    )}`;
  if (client === "codex")
    return `codex mcp add namicut ${Object.entries(c.env)
      .map(([k, v]) => `--env ${k}=${v}`)
      .join(" ")} -- ${[c.command, ...c.args].map(quote).join(" ")}`;
  return JSON.stringify({ mcpServers: { namicut: c } }, null, 2);
}

// Labels correlate activity, never authorize it. Older clients only have a session.
export function validSetup(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
}

export function clientLabel(value: string) {
  const name = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().replace(/\s+/gu, " ");
  return Array.from(name).slice(0, 40).join("") || "Agent";
}

/** Display names for the agent apps NamiCut knows; anything else keeps its own name. */
export function agentName(raw: string) {
  raw = clientLabel(raw);
  const v = raw.toLowerCase();
  // The Claude desktop app names its connections "local-agent-mode-<server>" (or "claude-ai").
  if (v.startsWith("local-agent-mode") || v === "claude-ai" || v === "claude-desktop" || v === "claude desktop") return "Claude Desktop";
  if (["cursor", "cursor-vscode", "cursor-mcp"].includes(v)) return "Cursor";
  if (["code", "vscode", "vs code", "visual studio code", "visual studio code - insiders"].includes(v)) return "VS Code";
  if (["muse", "muse-code", "muse code"].includes(v)) return "Muse Code";
  if (v === "opencode") return "OpenCode";
  if (/^claude(?:$|[-_ ])/.test(v)) return "Claude Code";
  if (/^codex(?:$|[-_ ])/.test(v)) return "Codex";
  if (/^antigravity(?:$|[-_ ])/.test(v) || v === "agy") return "Antigravity";
  if (/^grok(?:$|[-_ ])/.test(v)) return "Grok";
  if (/^kimi(?:$|[-_ ])/.test(v)) return "Kimi";
  if (v === "namicut-cli") return "Command-line agent";
  return raw;
}

type Usage = { name: string; setup: string; lastUsed: number; sessions: Set<string> };
type Active = (session: string) => boolean;
export type ConnectionStatus = { live: boolean; lastUsed: number; sessions: string[] };
export type ManualConnection = ConnectionStatus & { id: string; name: string; manual: true };

export class ConnectionActivity {
  private usage = new Map<string, Usage>();
  private sessions = new Map<string, string>();

  record(setup: string, session: string, name: string) {
    if (!session || session === "legacy") return false;
    const label = validSetup(setup) ? setup : "";
    const key = label ? label + ":" + name : "session:" + session;
    if (this.sessions.get(session) !== key) this.release(session);
    const entry = this.usage.get(key) ?? { name, setup: label, lastUsed: 0, sessions: new Set<string>() };
    entry.lastUsed = Date.now();
    entry.sessions.add(session);
    this.usage.set(key, entry);
    this.sessions.set(session, key);
    return true;
  }

  release(session: string) {
    const key = this.sessions.get(session);
    if (!key) return false;
    const entry = this.usage.get(key);
    entry?.sessions.delete(session);
    if (!entry?.setup && !entry?.sessions.size) this.usage.delete(key);
    return this.sessions.delete(session);
  }

  // Removing setup does not revoke a running process. Retain only its live sessions.
  removeSetup(setup: string | undefined, name: string) {
    if (!setup) return;
    const key = setup + ":" + name;
    const entry = this.usage.get(key);
    if (!entry?.sessions.size) this.usage.delete(key);
    else entry.setup = "";
  }

  clear() { this.usage.clear(); this.sessions.clear(); }

  private read(entry: Usage | undefined, active: Active): ConnectionStatus {
    const sessions = entry ? [...entry.sessions].filter(active) : [];
    return { lastUsed: entry?.lastUsed ?? 0, live: sessions.length > 0, sessions };
  }

  status(setup: string | undefined, name: string, active: Active) {
    return this.read(setup ? this.usage.get(setup + ":" + name) : undefined, active);
  }

  manual(managed: { setupId?: string; name: string }[], active: Active) {
    const rows: ManualConnection[] = [];
    for (const [key, entry] of this.usage) {
      if (entry.setup && managed.some(a => a.setupId === entry.setup && a.name === entry.name)) continue;
      const status = this.read(entry, active);
      if (entry.setup || status.live)
        rows.push({ id: "manual:" + key, manual: true, name: entry.name, ...status });
    }
    return rows;
  }
}
