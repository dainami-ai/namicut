import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { promises as fs } from "node:fs";
export async function verifyMcp(
  script: string,
  connection: string,
  output: string,
) {
  const client = new Client({ name: "nami-acceptance", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.env.NAMI_NODE || "/opt/homebrew/bin/node",
    args: [script, "--connection", connection],
    stderr: "pipe",
  });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    if (tools.tools.length < 9) throw new Error("Missing MCP tools");
    const state: any = await client.callTool({
      name: "editor_state",
      arguments: {},
    });
    const before = JSON.parse(state.content[0].text);
    const result: any = await client.callTool({
      name: "editor_edit",
      arguments: {
        revision: before.project.revision,
        command: { type: "canvas", value: { width: 800, height: 800 } },
      },
    });
    if (result.isError) throw new Error(result.content[0].text);
    const stale: any = await client.callTool({
      name: "editor_edit",
      arguments: {
        revision: before.project.revision,
        command: { type: "rename", name: "Must not apply" },
      },
    });
    if (!stale.isError) throw new Error("Stale agent mutation was accepted");
    const changed = JSON.parse(result.content[0].text);
    const undo: any = await client.callTool({
      name: "editor_history",
      arguments: { revision: changed.project.revision, direction: "undo" },
    });
    const after = JSON.parse(undo.content[0].text);
    if (after.project.canvas.width !== before.project.canvas.width)
      throw new Error("Agent undo failed");
    await fs.writeFile(
      output,
      JSON.stringify(
        {
          passed: true,
          tools: tools.tools.map((t) => t.name),
          staleEditRejected: true,
          sharedUndo: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await client.close();
  }
}
