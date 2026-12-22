import type { Connector } from "./agent-access";

// Use the same Codex entry for a manual paste and an approved repair.
export function manualSetup(name: string, c: Connector) {
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  switch (name) {
    case "VS Code":
      return { file: "mcp.json", text: json({ servers: { namicut: { type: "stdio", ...c } } }) };
    case "OpenCode":
      return { file: "opencode.json", text: json({ mcp: { namicut: {
        type: "local", command: [c.command, ...c.args], environment: c.env,
      } } }) };
    case "Codex":
      return { file: "config.toml", text: ["[mcp_servers.namicut]", "command = " + JSON.stringify(c.command),
        "args = " + JSON.stringify(c.args), "[mcp_servers.namicut.env]",
        ...Object.entries(c.env).map(([k, v]) => k + " = " + JSON.stringify(v))].join("\n") };
    default:
      return { file: name === "Cursor" ? "mcp.json" : name === "Antigravity" ? "mcp_config.json" :
        name === "Muse Code" ? "settings.json" : "", text: json({ mcpServers: { namicut: c } }) };
  }
}
