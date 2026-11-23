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
export function setupText(client: string, c: Connector) {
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
