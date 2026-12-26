import path from "node:path";
import { promises as fs } from "node:fs";
import type { Connector } from "./agent-access";
import type { AppDeps } from "./agent-apps";

export type AgentHost = {
  name: string;
  icon?: string;
  installer?: "claude" | "cursor" | "vscode";
  installedExtension?: boolean;
  needsExtensionUpdate?: boolean;
};

const hosts = [
  ["Claude Desktop", "Claude", "Claude", ""],
  ["Cursor", "Cursor", "Cursor/Cursor", "cursor"],
  ["VS Code", "Visual Studio Code", "Microsoft VS Code/Code", "code"],
  ["OpenCode", "OpenCode", "OpenCode/OpenCode", "opencode"],
  ["Muse Code", "", "", "muse"],
  ["Antigravity", "Antigravity", "Antigravity/Antigravity", ""],
  ["Codex", "Codex", "Codex/Codex", ""],
] as const;

const exists = (file: string) => fs.access(file).then(() => true, () => false);

// Only inspect known installations. Never use client-supplied strings as paths.
export async function agentDirectory(
  deps: Pick<AppDeps, "home" | "which">,
  getIcon: (file: string) => Promise<string>,
  { platform = process.platform, local = process.env.LOCALAPPDATA, programs = process.env.ProgramFiles,
    appData = "", standardProfile = false, systemApps = "/Applications" } = {},
) {
  const results = await Promise.all(hosts.map(async ([name, mac, win, command]): Promise<AgentHost | undefined> => {
    const candidates: string[] = [];
    if (platform === "darwin" && mac) {
      candidates.push(path.join(deps.home, "Applications", mac + ".app"), path.join(systemApps, mac + ".app"));
    } else if (platform === "win32" && win) {
      if (local) candidates.push(path.join(local, "Programs", win + ".exe"));
      if (programs) candidates.push(path.join(programs, win + ".exe"));
      if (local && name === "Claude Desktop")
        candidates.push(path.join(local, "AnthropicClaude", "claude.exe"));
    }
    let found: string | undefined;
    for (const file of candidates) {
      if (await exists(file)) { found = file; break; }
    }
    if (!found && !(command && await deps.which(command))) return;
    const icon = found ? await getIcon(found).catch(() => "") : "";
    if (name === "Cursor" || name === "VS Code")
      return { name, icon, installer: name === "Cursor" ? "cursor" : "vscode" };
    if (name !== "Claude Desktop") return { name, icon };
    // A manually installed bundle is managed in Claude, outside our preset files.
    const manifest = path.join(appData, "Claude", "Claude Extensions", "local.mcpb.namicut.namicut", "manifest.json");
    const installedExtension = standardProfile && !!appData && await exists(manifest);
    let needsExtensionUpdate = false;
    if (installedExtension) {
      // Pre-0.10 connectors can list tools but cannot initiate per-app pairing.
      try {
        const info = await fs.lstat(manifest);
        if (info.isFile() && info.size < 128 * 1024) {
          const {name, version} = JSON.parse(await fs.readFile(manifest, "utf8"));
          needsExtensionUpdate = name === "namicut" && typeof version === "string" && /^0\.[0-9]\.\d+$/.test(version);
        }
      } catch { /* Never infer a version or grant from an unreadable manifest. */ }
    }
    return { name, icon, installer: standardProfile ? "claude" : undefined, installedExtension, needsExtensionUpdate };
  }));
  return results.filter((row): row is AgentHost => !!row);
}

// Only local OS protocol handlers. Never send a setup or a machine path to a web redirect.
export function installLink(installer: string, connector: Connector) {
  if (installer === "vscode")
    return "vscode:mcp/install?" + encodeURIComponent(JSON.stringify({ name: "namicut", type: "stdio", ...connector }));
  if (installer === "cursor") {
    const config = Buffer.from(JSON.stringify(connector), "utf8").toString("base64");
    return "cursor://anysphere.cursor-deeplink/mcp/install?name=namicut&config=" + encodeURIComponent(config);
  }
  throw new Error("Unknown agent installer.");
}
