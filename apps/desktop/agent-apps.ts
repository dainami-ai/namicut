import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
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
  available: boolean;
  setupId?: string;
  revision: string;
  problem?: string;
  /** Connected, but to an older NamiCut location; Connect again refreshes it. */
  outdated: boolean;
  file: string;
};

export type AppDeps = {
  home: string;
  codexHome?: string;
  claudeDir?: string;
  /** Absolute path of a command, or "" when not installed. */
  which: (command: string) => Promise<string>;
  run: (command: string, args: string[]) => Promise<void>;
};

const NAME = "namicut";
const exists = (file: string) => fs.access(file).then(() => true, () => false);
type Spec = {
  name: string;
  command: string;
  file: string;
  marker: string;
  add?: (c: Connector) => string[];
  remove?: string[];
};

const SPECS: Record<AgentAppId, Spec> = {
  claude: {
    name: "Claude Code",
    command: "claude",
    file: ".claude.json", marker: ".claude.json",
    add: (c) => ["mcp", "add-json", "--scope", "user", NAME, JSON.stringify({ type: "stdio", ...c })],
    remove: ["mcp", "remove", "--scope", "user", NAME],
  },
  codex: {
    name: "Codex",
    command: "codex",
    file: ".codex/config.toml", marker: ".codex",
    add: (c) => ["mcp", "add", NAME, ...Object.entries(c.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), "--", c.command, ...c.args],
    remove: ["mcp", "remove", NAME],
  },
  antigravity: {
    name: "Antigravity",
    command: "agy",
    file: ".gemini/config/mcp_config.json", marker: ".gemini/antigravity",
    add: (c) => ["mcp", "add", ...Object.entries(c.env).flatMap(([k, v]) => ["--env", `${k}=${v}`]), NAME, "--", c.command, ...c.args],
    remove: ["mcp", "remove", NAME],
  },
  grok: {
    name: "Grok",
    command: "grok",
    file: ".grok/config.toml", marker: ".grok",
    add: (c) => ["mcp", "add", "--scope", "user", ...Object.entries(c.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), NAME, "--", c.command, ...c.args],
    remove: ["mcp", "remove", "--scope", "user", NAME],
  },
  kimi: {
    name: "Kimi",
    command: "kimi",
    file: ".kimi-code/mcp.json", marker: ".kimi-code",
  },
};
export const AGENT_APP_IDS = Object.keys(SPECS) as AgentAppId[];

function location(id: AgentAppId, deps: AppDeps) {
  const spec = SPECS[id];
  const profile = id === "codex" ? deps.codexHome : id === "claude" ? deps.claudeDir : undefined;
  return profile
    ? { file: path.resolve(deps.home, profile, path.basename(spec.file)), marker: path.resolve(deps.home, profile) }
    : { file: path.join(deps.home, spec.file), marker: path.join(deps.home, spec.marker) };
}

const changed = "Agent settings changed. Refresh and try again.";
const custom = "Check the namicut entry in the agent’s settings. NamiCut left it unchanged.";
async function read(file: string): Promise<string | null> {
  try { return await fs.readFile(file, "utf8"); }
  catch (e: any) { if (e.code === "ENOENT") return null; throw new Error("Cannot read the agent’s settings."); }
}

// Only recognize the simple tables produced by the Codex and Grok CLIs. Never
// replace an unfamiliar table, inline configuration or custom command.
function toml(text: string) {
  const entry: any = { env: {} };
  const managed: number[] = [];
  const lines = text.split("\n");
  let table = "", found = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    if (line.includes('"""') || line.includes("'".repeat(3))) {
      // A table-looking line inside multi-line TOML text must never be rewritten.
      throw new Error(custom);
    }
    const header = line.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (header || line.startsWith("[")) {
      const key = header?.[1].trim();
      table = key === "mcp_servers.namicut" ? "base" : key === "mcp_servers.namicut.env" ? "env" : "";
      if (!table && /mcp_servers.*namicut/.test(line)) throw new Error(custom);
      if (!table) continue;
      if (table === "base" && found) throw new Error(custom);
      found = true;
      managed.push(i);
      continue;
    }
    if (!table) {
      if (/^mcp_servers.*namicut\s*=/.test(line)) throw new Error(custom);
      continue;
    }
    const field = line.match(/^(\w+)\s*=\s*(.*)$/);
    if (!field) throw new Error(custom);
    const [, name, raw] = field;
    managed.push(i);
    let value = raw;
    if (name === "args" && raw.startsWith("["))
      while (!value.trimEnd().endsWith("]") && i + 1 < lines.length) {
        managed.push(++i);
        value += "\n" + lines[i];
      }
    const dest = table === "env" ? entry.env : entry;
    if (name === "__proto__" || Object.hasOwn(dest, name)) throw new Error(custom);
    dest[name] = JSON.parse(value.replace(/,\s*\]$/, "]"));
  }
  return {
    entry: found ? entry : undefined,
    replace(c: Connector | null) {
      if (!c) throw new Error(custom);
      const block = ["[mcp_servers.namicut]", "command = " + JSON.stringify(c.command),
        "args = " + JSON.stringify(c.args), "[mcp_servers.namicut.env]",
        ...Object.entries(c.env).map(([key, value]) => key + " = " + JSON.stringify(value))];
      return lines.map((line, i) => i === managed[0] ? block.join("\n") : managed.includes(i) ? null : line)
        .filter(line => line !== null).join("\n");
    },
  };
}

function parse(file: string, text: string | null) {
  try {
    if (file.endsWith(".toml")) return toml(text ?? "");
    const root = JSON.parse(text ?? "{}");
    const servers = root.mcpServers === undefined ? {} : root.mcpServers;
    if (![root, servers].every(v => v && typeof v === "object" && !Array.isArray(v))) throw new Error(custom);
    return {
      entry: servers[NAME],
      replace(c: Connector | null) {
        if (c) servers[NAME] = { ...servers[NAME], ...c };
        else delete servers[NAME];
        return JSON.stringify({ ...root, mcpServers: servers }, null, 2);
      },
    };
  } catch { throw new Error(custom); }
}

function standard(entry: any) {
  return entry && typeof entry.command === "string" && Array.isArray(entry.args)
    && entry.args.length === 3 && entry.args[1] === "--connection"
    && typeof entry.args[2] === "string" && /(^|[/\\])mcp\.cjs$/.test(entry.args[0])
    && Object.keys(entry).every(key => ["type", "command", "args", "env"].includes(key))
    && (!entry.type || entry.type === "stdio")
    && Object.keys(entry.env ?? {}).every(k => k === "ELECTRON_RUN_AS_NODE" || k === "NAMICUT_SETUP_ID");
}

function matches(entry: any, c: Connector) {
  return entry?.command === c.command && JSON.stringify(entry.args) === JSON.stringify(c.args)
    && Object.entries(c.env).every(([k, v]) => entry.env?.[k] === v);
}

function entryRevision(file: string, entry: unknown, binary: string) {
  return createHash("sha256").update(JSON.stringify([file, entry, binary])).digest("hex");
}

export async function listApps(deps: AppDeps, c: Connector): Promise<AgentApp[]> {
  return Promise.all(AGENT_APP_IDS.map(async id => {
    const spec = SPECS[id];
    const { file, marker } = location(id, deps);
    const [binary, seen] = await Promise.all([deps.which(spec.command), exists(marker)]);
    let entry, problem;
    try { entry = parse(file, await read(file)).entry; }
    catch (e) { problem = (e as Error).message; }
    const available = id === "kimi" ? seen || !!binary : !!binary;
    const connected = entry !== undefined;
    const outdated = connected && !matches(entry, c);
    if (connected && !standard(entry)) problem = custom;
    const setupId = entry?.env?.NAMICUT_SETUP_ID;
    const revision = entryRevision(file, entry, binary);
    return {
      id, name: spec.name, installed: seen || !!binary || connected || !!problem,
      connected, available, outdated, revision, problem,
      setupId: !problem && !outdated && typeof setupId === "string" && /^[a-f0-9-]{36}$/.test(setupId) ? setupId : undefined,
      file: file.startsWith(deps.home + path.sep) ? "~" + file.slice(deps.home.length) : file,
    };
  }));
}

// Repair in one replacement. A failed write leaves the working entry intact.
// Check the original again after staging, including unrelated concurrent edits.
async function replace(file: string, original: string | null, text: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await fs.writeFile(tmp, text, { flag: "wx", mode: 0o600 });
    if ((await read(file)) !== original || (original !== null && !(await fs.lstat(file)).isFile()))
      throw new Error(changed);
    await fs.rename(tmp, file);
  } finally { await fs.rm(tmp, { force: true }); }
}

export async function connectApp(id: AgentAppId, deps: AppDeps, c: Connector, expected?: string) {
  const spec = SPECS[id];
  const { file } = location(id, deps);
  const text = await read(file);
  const config = parse(file, text);
  const binary = await deps.which(spec.command);
  if (expected && entryRevision(file, config.entry, binary) !== expected) throw new Error(changed);
  if (config.entry !== undefined && !standard(config.entry)) throw new Error(custom);
  if (id === "kimi" || config.entry !== undefined) {
    const candidate = config.replace(c);
    if (!matches(parse(file, candidate).entry, c)) throw new Error(custom);
    await replace(file, text, candidate);
    return;
  }
  if (!binary) throw new Error(`${spec.name} is not installed. Use “Any other agent” instead.`);
  if ((await read(file)) !== text) throw new Error(changed);
  await deps.run(binary, spec.add!(c));
  if (!matches(parse(file, await read(file)).entry, c))
    throw new Error(`${spec.name} did not save NamiCut. Check its active profile.`);
}

export async function disconnectApp(id: AgentAppId, deps: AppDeps, expected?: string) {
  const spec = SPECS[id];
  const { file } = location(id, deps);
  const text = await read(file);
  const config = parse(file, text);
  const binary = await deps.which(spec.command);
  if (expected && entryRevision(file, config.entry, binary) !== expected) throw new Error(changed);
  if (!standard(config.entry)) throw new Error(custom);
  if (id === "kimi") return replace(file, text, config.replace(null));
  if (!binary) throw new Error(`Remove namicut in ${spec.name}’s settings.`);
  if ((await read(file)) !== text) throw new Error(changed);
  await deps.run(binary, spec.remove!);
  if (parse(file, await read(file)).entry !== undefined) throw new Error(`${spec.name} still lists NamiCut. Remove it in its settings.`);
}
