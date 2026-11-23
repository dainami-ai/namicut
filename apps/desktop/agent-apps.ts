import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "../../packages/project-core/store";
import type { Connector } from "./agent-access";

/**
 * Agent apps NamiCut can connect to. Only an explicit Connect (after the user confirms the exact
 * change) adds NamiCut to an app's tool list, using that app's own `mcp add` command where it has
 * one. Nothing else in the app's settings is touched.
 */
export type AgentAppId = "claude" | "codex" | "antigravity" | "grok" | "kimi";
export type AgentApp = {
  id: AgentAppId;
  name: string;
  installed: boolean;
  connected: boolean;
  /** Connected, but to an older NamiCut location; Connect again refreshes it. */
  outdated: boolean;
  /** Plain-English description of the change Connect makes, shown before confirming. */
  change: string;
};

export type AppDeps = {
  home: string;
  /** Absolute path of a command, or "" when not installed. */
  which: (command: string) => Promise<string>;
  run: (command: string, args: string[]) => Promise<void>;
};

const NAME = "namicut";
const exists = (file: string) => fs.access(file).then(() => true, () => false);
async function readJson(file: string) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
}
/** The `[mcp_servers.namicut]` block of a TOML file, including its sub-tables. */
async function tomlEntry(file: string) {
  let text = "";
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return "";
  }
  const lines = text.split("\n"), out: string[] = [];
  let inside = false;
  for (const line of lines) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1]?.trim();
    if (header) inside = header === `mcp_servers.${NAME}` || header.startsWith(`mcp_servers.${NAME}.`);
    if (inside) out.push(line);
  }
  return out.join("\n");
}

type Spec = {
  name: string;
  command: string;
  marker: (home: string) => string;
  /** The existing NamiCut entry as text, or "" when absent. */
  entry: (home: string) => Promise<string>;
  where: string;
  add?: (c: Connector) => string[];
  remove?: string[];
};

const SPECS: Record<AgentAppId, Spec> = {
  claude: {
    name: "Claude Code",
    command: "claude",
    marker: (h) => path.join(h, ".claude.json"),
    entry: async (h) => {
      const v = (await readJson(path.join(h, ".claude.json")))?.mcpServers?.[NAME];
      return v ? JSON.stringify(v) : "";
    },
    where: "Claude Code's user tool list (~/.claude.json)",
    add: (c) => ["mcp", "add-json", "--scope", "user", NAME, JSON.stringify({ type: "stdio", ...c })],
    remove: ["mcp", "remove", "--scope", "user", NAME],
  },
  codex: {
    name: "Codex",
    command: "codex",
    marker: (h) => path.join(h, ".codex"),
    entry: (h) => tomlEntry(path.join(h, ".codex", "config.toml")),
    where: "Codex's tool list (~/.codex/config.toml)",
    add: (c) => ["mcp", "add", NAME, ...Object.entries(c.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--", c.command, ...c.args],
    remove: ["mcp", "remove", NAME],
  },
  antigravity: {
    name: "Antigravity",
    command: "agy",
    marker: (h) => path.join(h, ".gemini", "antigravity"),
    entry: async (h) => {
      const v = (await readJson(path.join(h, ".gemini", "config", "mcp_config.json")))?.mcpServers?.[NAME];
      return v ? JSON.stringify(v) : "";
    },
    where: "Antigravity's tool list (~/.gemini/config/mcp_config.json)",
    add: (c) => ["mcp", "add", ...Object.entries(c.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), NAME, "--", c.command, ...c.args],
    remove: ["mcp", "remove", NAME],
  },
  grok: {
    name: "Grok",
    command: "grok",
    marker: (h) => path.join(h, ".grok"),
    entry: (h) => tomlEntry(path.join(h, ".grok", "config.toml")),
    where: "Grok's user tool list (~/.grok/config.toml)",
    add: (c) => ["mcp", "add", "--scope", "user", ...Object.entries(c.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), NAME, "--", c.command, ...c.args],
    remove: ["mcp", "remove", "--scope", "user", NAME],
  },
  kimi: {
    name: "Kimi",
    command: "kimi",
    marker: (h) => path.join(h, ".kimi-code"),
    entry: async (h) => {
      const v = (await readJson(path.join(h, ".kimi-code", "mcp.json")))?.mcpServers?.[NAME];
      return v ? JSON.stringify(v) : "";
    },
    where: "Kimi's tool list (~/.kimi-code/mcp.json)",
  },
};
export const AGENT_APP_IDS = Object.keys(SPECS) as AgentAppId[];

export async function listApps(deps: AppDeps, c: Connector): Promise<AgentApp[]> {
  return Promise.all(
    AGENT_APP_IDS.map(async (id) => {
      const spec = SPECS[id];
      const [binary, marker, entry] = await Promise.all([
        deps.which(spec.command),
        exists(spec.marker(deps.home)),
        spec.entry(deps.home),
      ]);
      return {
        id,
        name: spec.name,
        installed: !!binary || marker,
        connected: !!entry,
        outdated: !!entry && !(entry.includes(c.command) && c.args.every((a) => entry.includes(a))),
        change: `Add NamiCut to ${spec.where}. Nothing else changes. You can remove it any time.`,
      };
    }),
  );
}

/** Kimi has no `mcp add` command; merge one entry into its MCP file and keep a one-time backup. */
async function kimiFile(home: string, value: Connector | null) {
  const file = path.join(home, ".kimi-code", "mcp.json");
  const current = (await exists(file)) ? JSON.parse(await fs.readFile(file, "utf8")) : {};
  if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("Kimi's mcp.json is not a settings object; NamiCut left it unchanged.");
  const backup = file + ".before-namicut";
  if ((await exists(file)) && !(await exists(backup))) await fs.copyFile(file, backup);
  const servers = { ...(current.mcpServers || {}) };
  if (value) servers[NAME] = value;
  else delete servers[NAME];
  await atomic(file, { ...current, mcpServers: servers });
}

export async function connectApp(id: AgentAppId, deps: AppDeps, c: Connector) {
  const spec = SPECS[id];
  if (!spec) throw new Error("Unknown agent app");
  if (id === "kimi") return kimiFile(deps.home, c);
  const binary = await deps.which(spec.command);
  if (!binary) throw new Error(`${spec.name} is not installed on this Mac. Use "Any other agent" instead.`);
  // Re-adding replaces an older NamiCut entry (for example after NamiCut moved).
  if ((await spec.entry(deps.home)) && spec.remove) await deps.run(binary, spec.remove).catch(() => {});
  await deps.run(binary, spec.add!(c));
  if (!(await spec.entry(deps.home))) throw new Error(`${spec.name} did not save NamiCut. Try "Any other agent" instead.`);
}

export async function disconnectApp(id: AgentAppId, deps: AppDeps) {
  const spec = SPECS[id];
  if (!spec) throw new Error("Unknown agent app");
  if (id === "kimi") return kimiFile(deps.home, null);
  const binary = await deps.which(spec.command);
  if (!binary) throw new Error(`${spec.name} is not installed on this Mac.`);
  await deps.run(binary, spec.remove!);
  if (await spec.entry(deps.home)) throw new Error(`${spec.name} still lists NamiCut. Remove it in ${spec.name}'s settings.`);
}
