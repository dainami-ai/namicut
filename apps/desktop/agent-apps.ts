import { moveFile } from "../../packages/project-core/files";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { localServer, manualSetup } from "./agent-formats";
import { validSetup, type Connector } from "./agent-access";

/**
 * Agent apps NamiCut can connect to. Only an explicit Connect (after the user confirms the exact
 * change) adds NamiCut to an app's tool list, using that app's own `mcp add` command where it has
 * one. Nothing else in the app's settings is touched.
 */
export type AgentAppId = "claude" | "codex" | "antigravity" | "grok" | "kimi" | "opencode" | "muse";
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
  configHome?: string;
  openCodeDesktop?: () => Promise<boolean>;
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
  opencode: {
    name: "OpenCode", command: "opencode", file: "opencode/opencode.json", marker: "opencode",
  },
  muse: {
    name: "Muse Code", command: "muse", file: "muse/settings.json", marker: "muse",
  },
};
export const AGENT_APP_IDS = Object.keys(SPECS) as AgentAppId[];

async function location(id: AgentAppId, deps: AppDeps) {
  const spec = SPECS[id];
  if (id === "opencode" || id === "muse") {
    const dir = deps.configHome && path.isAbsolute(deps.configHome) ? deps.configHome : path.join(deps.home, ".config");
    const json = path.join(dir, spec.file);
    const file = id === "opencode" && await exists(json + "c") ? json + "c" : json;
    return { file, marker: path.join(dir, spec.marker) };
  }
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

/** TOML may write a string between single quotes, where \\ is just a \\ (Codex does for Windows paths). */
const plainStrings = (value: string) =>
  value.replace(/"(?:[^"\\]|\\.)*"|'([^'\n]*)'/g, (all, literal) => literal === undefined ? all : JSON.stringify(literal));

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
      // Other servers may embed a script as the last argument. Skip the
      // whole literal, including any example NamiCut tables inside it.
      const start = line.match(/^([\w-]+)\s*=\s*(\[\s*(?:"(?:[^"\\]|\\.)*"\s*,\s*)?)?("""|'{3})$/);
      if (table || !start || /^(mcp_servers|namicut)$/.test(start[1])) throw new Error(custom);
      const delimiter = start[3];
      const end = delimiter + (start[2] ? "]" : "");
      while (++i < lines.length && !lines[i].includes(delimiter)) { /* literal */ }
      if (lines[i]?.trim() !== end) throw new Error(custom);
      continue;
    }
    const header = line.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (header || line.startsWith("[")) {
      const key = header?.[1].trim();
      table = key === "mcp_servers.namicut" ? "base" : key === "mcp_servers.namicut.env" ? "env" : "";
      if (!table && /mcp_servers.*namicut/.test(line)) throw new Error(custom);
      // Quoted keys can spell a reserved name with Unicode escapes.
      if (!table && key && (key.startsWith('"') || key.includes("mcp_servers")) && /\\[uU]/.test(key))
        throw new Error(custom);
      if (!table) continue;
      if (table === "base" && found) throw new Error(custom);
      found = true;
      managed.push(i);
      continue;
    }
    if (!table) {
      // Inline tables and dotted keys are not the CLI's editable form. Never
      // pass an occupied server name to an add command, even in a parent table.
      const key = line.split("=", 1)[0].trim();
      if (/^["']?(?:mcp_servers|namicut)["']?(?:\s*\.|$)/.test(key)
          || (key.startsWith('"') && /\\[uU]/.test(key))) throw new Error(custom);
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
    dest[name] = JSON.parse(plainStrings(value).replace(/,\s*\]$/, "]"));
  }
  return {
    entry: found ? entry : undefined,
    replace(c: Connector | null) {
      if (!c) throw new Error(custom);
      const block = manualSetup("Codex", c).text;
      return lines.map((line, i) => i === managed[0] ? block : managed.includes(i) ? null : line)
        .filter(line => line !== null).join("\n");
    },
  };
}

// After JSON validation, locate top-level members without reserializing unrelated values
// (e.g. large numeric IDs). Reject ambiguous keys instead of guessing which one to edit.
function members(text: string) {
  const fields = new Map<string, {start: number; end: number; colon: number}>();
  let depth = 0, start = 0, colon = 0;
  for (const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],:]/g)) {
    const token = match[0], pos = match.index;
    if (token === "{" || token === "[") {
      if (++depth === 1) start = pos + 1;
    } else if (depth === 1 && token === ":") colon = pos;
    else if (depth === 1 && (token === "," || token === "}")) {
      if (colon > start) {
        const key = JSON.parse(text.slice(start, colon));
        if (fields.has(key)) throw new Error(custom);
        fields.set(key, { start, end: pos, colon });
      }
      start = pos + 1;
    } else if (token === "}" || token === "]") depth--;
  }
  return fields;
}

function editField(text: string, key: string, value: string | null) {
  const field = members(text).get(key);
  if (field) {
    if (value !== null) return text.slice(0, field.colon + 1) + " " + value + text.slice(field.end);
    const next = text[field.end] === ",";
    return text.slice(0, field.start - (!next && text[field.start - 1] === "," ? 1 : 0)) +
      text.slice(field.end + (next ? 1 : 0));
  }
  if (value === null) return text;
  const pos = text.indexOf("{") + 1;
  return text.slice(0, pos) + JSON.stringify(key) + ": " + value +
    (text.slice(pos).trimStart().startsWith("}") ? "" : ",") + text.slice(pos);
}

function parse(id: AgentAppId, file: string, text: string | null) {
  try {
    if (file.endsWith(".toml")) return toml(text ?? "");
    const source = text ?? (id === "muse" ? '{"schema_version": 1}' : "{}");
    const root = JSON.parse(source);
    const key = id === "opencode" ? "mcp" : "mcpServers";
    const servers = root[key] === undefined ? {} : root[key];
    if (![root, servers].every(v => v && typeof v === "object" && !Array.isArray(v))) throw new Error(custom);
    if (id === "muse" && root.schema_version !== undefined && root.schema_version !== 1) throw new Error(custom);
    const group = members(source).get(key);
    const map = group ? source.slice(group.colon + 1, group.end) : "{}";
    members(map);
    let entry = servers[NAME];
    if (id === "opencode" && entry !== undefined) {
      if (entry?.type !== "local" || !Array.isArray(entry.command) ||
          Object.keys(entry).some(k => !["type", "command", "environment"].includes(k))) throw new Error(custom);
      entry = { command: entry.command[0], args: entry.command.slice(1), env: entry.environment };
    }
    return {
      entry,
      replace(c: Connector | null) {
        const value = c ? JSON.stringify(localServer(SPECS[id].name, c), null, 2) : null;
        return editField(source, key, editField(map, NAME, value).trim());
      },
    };
  } catch { throw new Error(custom); }
}

async function checkSettingsFile(file: string) {
  // A lone .jsonc often contains strict JSON. Never guess precedence,
  // strip comments or create a second file beside an existing profile.
  if (/^opencode\.jsonc?$/i.test(path.basename(file))) {
    const sibling = file.endsWith(".jsonc") ? file.slice(0, -1) : file + "c";
    const other = await fs.lstat(sibling).catch(e => { if (e.code !== "ENOENT") throw new Error(custom); });
    if (other) throw new Error("OpenCode uses a custom configuration. Your settings are unchanged.");
  }
  const prior = await fs.lstat(file).catch(e => { if (e.code !== "ENOENT") throw new Error(custom); });
  if (prior && !prior.isFile()) throw new Error(custom);
}

async function readSettings(id: AgentAppId, file: string) {
  if (id === "opencode" || id === "muse") await checkSettingsFile(file);
  return read(file);
}

// An exact match also covers development builds. A moved installation must
// still pair the NamiCut binary and its own resource in the same app bundle.
function knownConnector(entry: any, c: Connector) {
  const { command, args } = entry;
  if (typeof command !== "string" || !Array.isArray(args) || args.length !== 3 ||
      args[1] !== "--connection" || args[2] !== c.args[2]) return false;
  if (command === c.command && args[0] === c.args[0]) return true;
  if (/^\/(?:.*\/)?NamiCut\.app\/Contents\/MacOS\/NamiCut$/.test(command))
    return args[0] === path.posix.join(path.posix.dirname(command), "../Resources/mcp.cjs");
  if (/^[A-Za-z]:\\.*\\NamiCut\.exe$/i.test(command))
    return args[0] === path.win32.join(path.win32.dirname(command), "resources", "mcp.cjs");
  return false;
}

function standard(id: AgentAppId, entry: any, c: Connector) {
  return entry && knownConnector(entry, c)
    // These CLIs add an explicit active flag. A disabled or customized server stays user-managed.
    && Object.keys(entry).every(key => ["type", "command", "args", "env"].includes(key)
      || (id === "antigravity" && key === "disabled" && entry.disabled === false)
      || (id === "grok" && key === "enabled" && entry.enabled === true))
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
    const { file, marker } = await location(id, deps);
    const [binary, seen] = await Promise.all([deps.which(spec.command), exists(marker)]);
    let entry, problem;
    try { entry = parse(id, file, await readSettings(id, file)).entry; }
    catch (e) { problem = (e as Error).message; }
    const available = !!binary || (!spec.add && (seen || (id === "opencode" && !!await deps.openCodeDesktop?.())));
    const connected = entry !== undefined;
    const outdated = connected && !matches(entry, c);
    if (connected && !standard(id, entry, c)) problem = custom;
    const setupId = entry?.env?.NAMICUT_SETUP_ID;
    const revision = entryRevision(file, entry, binary);
    return {
      id, name: spec.name, installed: available || seen || connected || !!problem,
      connected, available, outdated, revision, problem,
      setupId: !problem && !outdated && validSetup(setupId) ? setupId : undefined,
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
    await checkSettingsFile(file);
    if ((await read(file)) !== original || (original !== null && !(await fs.lstat(file)).isFile()))
      throw new Error(changed);
    await moveFile(tmp, file);
  } finally { await fs.rm(tmp, { force: true }); }
}

export async function connectApp(id: AgentAppId, deps: AppDeps, c: Connector, expected?: string) {
  const spec = SPECS[id];
  const { file } = await location(id, deps);
  const text = await readSettings(id, file);
  const config = parse(id, file, text);
  const binary = await deps.which(spec.command);
  if (expected && entryRevision(file, config.entry, binary) !== expected) throw new Error(changed);
  if (config.entry !== undefined && !standard(id, config.entry, c)) throw new Error(custom);
  if (!spec.add || config.entry !== undefined) {
    const candidate = config.replace(c);
    if (!matches(parse(id, file, candidate).entry, c)) throw new Error(custom);
    await replace(file, text, candidate);
    return;
  }
  if (!binary) throw new Error(`${spec.name} is not installed. Use “Connect via MCP” instead.`);
  if ((await read(file)) !== text) throw new Error(changed);
  await deps.run(binary, spec.add!(c));
  if (!matches(parse(id, file, await readSettings(id, file)).entry, c))
    throw new Error(`${spec.name} did not save NamiCut. Check its active profile.`);
}

export async function disconnectApp(id: AgentAppId, deps: AppDeps, c: Connector, expected?: string) {
  const spec = SPECS[id];
  const { file } = await location(id, deps);
  const text = await readSettings(id, file);
  const config = parse(id, file, text);
  const binary = await deps.which(spec.command);
  if (expected && entryRevision(file, config.entry, binary) !== expected) throw new Error(changed);
  if (!standard(id, config.entry, c)) throw new Error(custom);
  if (!spec.remove) {
    const candidate = config.replace(null);
    if (parse(id, file, candidate).entry !== undefined) throw new Error(custom);
    return replace(file, text, candidate);
  }
  if (!binary) throw new Error(`Remove namicut in ${spec.name}’s settings.`);
  if ((await read(file)) !== text) throw new Error(changed);
  await deps.run(binary, spec.remove!);
  if (parse(id, file, await readSettings(id, file)).entry !== undefined) throw new Error(`${spec.name} still lists NamiCut. Remove it in its settings.`);
}
