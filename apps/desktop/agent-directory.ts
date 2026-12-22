import path from "node:path";
import { promises as fs } from "node:fs";
import type { AppDeps } from "./agent-apps";

export type AgentHost = {
  name: string;
  icon?: string;
  extension?: boolean;
  installedExtension?: boolean;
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
    if (name !== "Claude Desktop" || !standardProfile) return { name, icon };
    // A manually installed bundle is managed in Claude, outside our preset files.
    const installedExtension = !!appData && await exists(path.join(appData, "Claude", "Claude Extensions",
      "local.mcpb.namicut.namicut", "manifest.json"));
    return { name, icon, extension: true, installedExtension };
  }));
  return results.filter((row): row is AgentHost => !!row);
}
