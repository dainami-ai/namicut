import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, type StdioServerParameters } from "@modelcontextprotocol/sdk/client/stdio.js";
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
    const size = before.project.canvas.width === 800 ? 960 : 800;
    const result: any = await client.callTool({
      name: "editor_edit",
      arguments: {
        revision: before.project.revision,
        command: { type: "canvas", value: { width: size, height: size } },
      },
    });
    if (result.isError) throw new Error(result.content[0].text);
    // A rename can safely rebase over a resize. Exercise a conflicting canvas edit.
    const stale: any = await client.callTool({
      name: "editor_edit",
      arguments: {
        revision: before.project.revision,
        command: { type: "canvas", value: { width: 640, height: 640 } },
      },
    });
    if (!stale.isError || !/changed since revision/.test(stale.content[0].text))
      throw new Error("Expected a revision conflict for the second resize");
    const changed = JSON.parse(result.content[0].text);
    const undo: any = await client.callTool({
      name: "editor_history",
      arguments: { revision: changed.project.revision, direction: "undo" },
    });
    if (undo.isError) throw new Error(undo.content[0].text);
    const after = JSON.parse(((await client.callTool({ name: "editor_state", arguments: {} })) as any).content[0].text);
    if (after.project.canvas.width !== before.project.canvas.width)
      throw new Error("Agent undo failed");
    // layoutStyle.padding: works, is reported in capabilities, out of range is rejected, padded still works; one undo step each.
    const caps = JSON.parse((await client.callTool({ name: "editor_state", arguments: {} }) as any).content[0].text);
    const range = caps.capabilities?.layoutStyle?.padding;
    if (range?.min !== 0 || range?.max !== 0.25 || range?.default !== 0.065) throw new Error("capabilities.layoutStyle.padding missing");
    const edit = async (revision: number, value: object) => (await client.callTool({ name: "editor_edit", arguments: { revision, command: { type: "layoutStyle", value } } })) as any;
    const padded = await edit(after.project.revision, { padding: 0.12 });
    if (padded.isError) throw new Error(padded.content[0].text);
    const p1 = JSON.parse(padded.content[0].text).project;
    if (p1.layoutStyle.padding !== 0.12 || p1.layoutStyle.padded !== true || p1.revision !== after.project.revision + 1) throw new Error("padding edit failed");
    const wrong = await edit(p1.revision, { padding: 0.3 });
    if (!wrong.isError) throw new Error("Out-of-range padding was accepted");
    const old = await edit(p1.revision, { padded: false });
    if (old.isError) throw new Error(old.content[0].text);
    const p2 = JSON.parse(old.content[0].text).project;
    if (p2.layoutStyle.padded !== false || p2.layoutStyle.padding !== undefined) throw new Error("padded:false did not apply");
    const restored: any = await client.callTool({ name: "editor_history", arguments: { revision: p2.revision, direction: "undo" } });
    if (restored.isError) throw new Error(restored.content[0].text);
    const back = JSON.parse(((await client.callTool({ name: "editor_state", arguments: {} })) as any).content[0].text).project;
    if (back.layoutStyle.padding !== 0.12) throw new Error("padding undo is not one step");
    await fs.writeFile(
      output,
      JSON.stringify(
        {
          passed: true,
          tools: tools.tools.map((t) => t.name),
          staleEditRejected: true,
          sharedUndo: true,
          padding: { capabilities: range, set: 0.12, outOfRangeRejected: true, paddedStillWorks: true, oneUndoStep: true },
        },
        null,
        2,
      ),
    );
  } finally {
    await client.close();
  }
}

/** Settings diagnostic. Exercise the installed stdio path without opening a project. */
export async function checkConnector(connector: StdioServerParameters) {
  const client = new Client({ name: "namicut-self-check", version: "1" });
  const transport = new StdioClientTransport({ ...connector, stderr: "ignore" });
  const timeout = 8000;
  try {
    await client.connect(transport, { timeout });
    const response = await client.callTool({ name: "editor_guide", arguments: {} }, undefined, { timeout });
    const part = Array.isArray(response.content) && response.content[0];
    return !response.isError && part?.type === "text" && !!JSON.parse(part.text).guide;
  } catch { return false; }
  finally { await client.close(); }
}
