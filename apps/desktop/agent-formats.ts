import type { ProjectRule } from "../../packages/mcp/roles";
import type { Connector } from "./agent-access";

// Use the same recovery decision on the card and after a settings rescan.
export function agentSetupAction(
  app: Pick<import("./agent-apps").AgentApp, "connected" | "available" | "problem" | "outdated"> & { tracked: boolean },
  restricted: boolean, hasGrant: boolean,
) {
  if (app.problem) return "Fix";
  if (!app.available) return hasGrant ? undefined : "Fix";
  if (!app.connected) return "Connect";
  if (app.outdated || (restricted && !app.tracked)) return "Reconnect";
}

export function localServer(name: string, c: Connector) {
  if (name === "OpenCode") return { type: "local", command: [c.command, ...c.args], environment: c.env };
  return name === "Muse Code" ? { type: "stdio", ...c } : c;
}

// Use the same Codex entry for a manual paste and an approved repair.
export function manualSetup(name: string, c: Connector) {
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  switch (name) {
    case "VS Code":
      return { file: "mcp.json", text: json({ servers: { namicut: { type: "stdio", ...c } } }) };
    case "OpenCode":
      return { file: "opencode.json", text: json({ mcp: { namicut: localServer(name, c) } }) };
    case "Grok":
    case "Codex":
      return { file: "config.toml", text: ["[mcp_servers.namicut]", "command = " + JSON.stringify(c.command),
        "args = " + JSON.stringify(c.args), "[mcp_servers.namicut.env]",
        ...Object.entries(c.env).map(([k, v]) => k + " = " + JSON.stringify(v))].join("\n") };
    default:
      return { file: name === "Cursor" ? "mcp.json" : name === "Antigravity" ? "mcp_config.json" :
        name === "Muse Code" ? "settings.json" : "", text: json({ mcpServers: { namicut: localServer(name, c) } }) };
  }
}

// The same non-secret manual setup reference appears when copying, reviewing
// and revoking. If short references collide show the complete installation ID.
export function setupReference(slot: string, rows: readonly {slot:string}[] = []) {
  if (!slot || slot === "cli" || slot === "desktop") return "";
  const suffix = slot.slice(-8);
  return (rows.some(r => r.slot !== slot && r.slot.endsWith(suffix)) ? slot : suffix).toUpperCase();
}

// The picker changes the default scope. Existing project rules still take precedence.
export function projectScopeLabel(all: boolean, selected: readonly string[], rules: readonly ProjectRule[],
    allowCreate: boolean, projects: readonly { id: string; name: string }[]) {
  if (all) {
    const excluded = rules.filter(r => r.role === "none").length;
    return excluded ? `All projects except ${excluded}` : "All current and future projects";
  }
  const ids = new Set(selected);
  for (const rule of rules) {
    if (rule.role === "none") ids.delete(rule.id);
    else ids.add(rule.id);
  }
  if (!ids.size) {
    if (allowCreate) return "Only projects this app creates";
    return rules.length ? "No project access" : "Choose projects";
  }
  if (!rules.length && ids.size === 1) return projects.find(p => ids.has(p.id))?.name ?? "1 project";
  return `${ids.size} project${ids.size === 1 ? "" : "s"}${allowCreate ? " + projects this app creates" : ""}`;
}
