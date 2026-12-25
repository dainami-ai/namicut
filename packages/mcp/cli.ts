import { createHash } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { savePictures } from "./cli-pictures";
import os from "node:os";
import path from "node:path";
import { callEditor } from "./client";
import { guide } from "./topics";
import { describeTool } from "./contract";
import { failure, ToolFailure } from "./failures";
import { pairedOnly, TOOLS } from "./tools";
declare const __NAMI_VERSION__: string | undefined;

/**
 * `namicut` for agents that can run commands but do not speak MCP. Same tools and rules as the
 * MCP connector. Each call is short; set NAMICUT_SESSION to keep one session (and its pinned
 * project) across calls, otherwise pass projectId on every project call.
 */
const HELP = `namicut — let an agent edit videos in NamiCut (NamiCut must be open with agent access on).

  namicut discover [tool]       Live project, access and tools or a live tool contract.
  namicut guide [topic]         Full guide or one topic, e.g. guide first-cut.
  namicut tools <tool>          Schema, example, side effects and retry guidance.
  namicut tools                 List tools available to this connection.
  namicut call <tool> [json]    Run one tool, e.g. namicut call editor_projects
                                namicut call editor_state '{"projectId":"…"}'
                                namicut call editor_library_list '{"kind":"style"}'
                                namicut call editor_first_cut '{"action":"plan","projectId":"…"}'

Pictures are saved as PNG files and their paths printed. Set NAMICUT_SESSION=<any name> to keep
one session (pinned project, name in NamiCut) across calls; otherwise pass projectId every time.
Set NAMICUT_CLIENT=<app name> (e.g. Codex) to show that name in NamiCut instead of "Command-line agent".`;

function connectionFile() {
  const i = process.argv.indexOf("--connection");
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  const profile = process.env.NAMI_USER_DATA || path.join(os.homedir(), "Library", "Application Support", "Nami Editor");
  return path.join(profile, "mcp-connection.json");
}

async function main(args: string[]) {
  let [command, tool, json] = args.filter((a, i, all) => a !== "--connection" && all[i - 1] !== "--connection");
  if (!command || command === "help" || command === "--help") return console.log(HELP);
  if (command === "tools" || command === "guide") {
    let restricted = false;
    try { restricted = !!JSON.parse(await readFile(connectionFile(), "utf8")).enrollment; } catch {}
    if (restricted) {
      if (command === "tools" && !tool) {
        const list = await callEditor(connectionFile(), "agent_tools", {}, {
          "x-namicut-setup": process.env.NAMICUT_SETUP_ID || "cli", "x-namicut-client": "namicut-cli",
        });
        for (const t of list) console.log(t.name + " " + t.description);
        return;
      }
      json = JSON.stringify(command === "guide" ? { topic: tool } : { tool });
      tool = command === "guide" ? "editor_guide" : "editor_discover";
      command = "call";
    }
  }
  if (command === "guide") return console.log(guide(tool));
  if (command === "discover") {
    json = tool ? JSON.stringify({ tool }) : "{}";
    tool = "editor_discover";
    command = "call";
  }
  if (command === "tools") {
    if (pairedOnly.has(tool)) throw new ToolFailure("denied","Use a paired connection.");
    if (tool) return console.log(JSON.stringify(describeTool(tool), null, 2));
    for (const t of TOOLS) {
      if (pairedOnly.has(t.name)) continue;
      const props = (t.inputSchema as any).properties || {};
      console.log(`${t.name} ${JSON.stringify(Object.keys(props))}\n  ${t.description}\n`);
    }
    return;
  }
  if (command !== "call" || !tool) throw new Error("Unknown command. Run: namicut help");
  if (!TOOLS.some((t) => t.name === tool)) throw new ToolFailure("unsupported", "Unknown tool. Run namicut tools.");
  let input: unknown = {};
  try {
    input = json ? JSON.parse(json) : {};
  } catch {
    throw new ToolFailure("invalid_input", "The tool input must be JSON, for example '{\"projectId\":\"…\"}'");
  }
  const session = process.env.NAMICUT_SESSION;
  // Preserve short display names. The digest form is longer than any literal
  // name we send and fits the desktop's 80-character header limit.
  const sessionId = !session ? `${process.pid}-${Date.now()}`
    : session.trim() === session && /^[ -~]{1,60}$/.test(session) ? session
    : createHash("sha256").update(session).digest("hex");
  const headers = {
    "x-namicut-setup": process.env.NAMICUT_SETUP_ID || "cli",
    "x-namicut-version": typeof __NAMI_VERSION__ === "string" ? __NAMI_VERSION__ : "dev",
    "x-namicut-session": `cli-${sessionId}`,
    "x-namicut-client": encodeURIComponent(process.env.NAMICUT_CLIENT?.trim().slice(0, 40) || "namicut-cli"),
  };
  const file = connectionFile();
  try {
    const value = await callEditor(file, tool, input, headers);
    if (value?.image?.data || Array.isArray(value?.images)) await savePictures(value, await mkdtemp(path.join(os.tmpdir(), "namicut-")));
    console.log(JSON.stringify(value, null, 2));
  } finally {
    // A one-off call ends its session at once so it never holds a project or clutters the list.
    if (!session) await callEditor(file, "agent_release", {}, headers).catch(() => {});
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(JSON.stringify(failure(e)));
  process.exit(1);
});
