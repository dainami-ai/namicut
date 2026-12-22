import type { Connector } from "./agent-access";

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
