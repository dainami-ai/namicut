import { describeTool } from "./contract";
import { pairedExample, scopedTools } from "./paired";
import { methodRoles } from "./roles";
import { TOOL_METHODS } from "./tools";

const label = {
  viewer: "Viewer", editor: "Editor", full: "Full access", workspace: "Full access + all projects",
  library: "Full access + connected styles and instructions", posting: "Full access + publishing requests",
};

export function reference() {
  const tools = scopedTools({ role: "full", projects: "workspace", library: true, posting: true });
  const entries = tools.map(tool => {
    const method = TOOL_METHODS[tool.name];
    const policy = methodRoles[method as keyof typeof methodRoles];
    const { group } = describeTool(tool.name);
    return [
      "### `" + tool.name + "`", "",
      "**" + label[policy] + "** · " + group, "", tool.description, "",
      "```json", JSON.stringify(pairedExample(tool.name), null, 2), "```",
    ].join("\n");
  });
  return [
    "# Local MCP tools", "",
    "Generated with `npm run docs:mcp`. See [access and usage](README.md) before using these examples.",
    "The " + tools.length + " entries show the minimum role for each tool. Arguments can require more permission.",
    "Use `editor_discover` for the current schema and replace sample IDs, files and revisions with live values.", "",
    entries.join("\n\n"), "",
  ].join("\n");
}
