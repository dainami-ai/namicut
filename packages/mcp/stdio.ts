import { watch, type FSWatcher } from "node:fs";
import { pairFile, validSlot } from "./paired";
import { readFile, stat } from "node:fs/promises";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";
import { callEditor } from "./client";
import { failure } from "./failures";
import { pairedOnly, TOOLS } from "./tools";
declare const __NAMI_VERSION__: string | undefined; // set from package.json by scripts/build.mjs
const index = process.argv.indexOf("--connection");
const desktop = process.argv[2] === "--claude-desktop";
if (!desktop && (index < 0 || !process.argv[index + 1]))
  throw new Error(
    "Pass --connection with the path shown in NamiCut > Agents.",
  );
// Resolve the installed Electron profile on the recipient’s machine, never the builder’s.
const connectionFile = desktop ? path.join(
  process.platform === "win32" ? process.env.APPDATA || path.join(homedir(), "AppData", "Roaming")
    : path.join(homedir(), "Library", "Application Support"),
  "Nami Editor", "mcp-connection.json",
) : process.argv[index + 1];
const version = typeof __NAMI_VERSION__ === "string" ? __NAMI_VERSION__ : "dev";
const server = new Server(
  { name: "namicut", version },
  { capabilities: { tools: { listChanged: true } }, instructions: "Start with editor_discover to confirm access and target. Query editor_guide by topic. Use editor_state before editing." },
);
const setup = process.env.NAMICUT_SETUP_ID;
const slot = desktop ? "desktop" : setup === "desktop" || setup === "cli" ? "" : setup;
if (validSlot(slot)) {
  const file = pairFile(connectionFile, slot);
  // Watch directories because approvals are atomically replaced. Keep a slow
  // fallback for missing session directories and hosts that drop file events.
  const watched = [file, connectionFile, file + ".tools"];
  const directories = new Map<string, FSWatcher>();
  let revision = "", closed = false, scanning = false, pending = false;
  const scan = async () => {
    if (closed) return;
    if (scanning) { pending = true; return; }
    scanning = true;
    for (const dir of new Set(watched.map(name => path.dirname(name)))) {
      if (directories.has(dir)) continue;
      try {
        const listener = watch(dir, {persistent:false}, (_, name) => {
          if (!name || watched.includes(path.join(dir, name)) || path.join(dir, name) === path.dirname(file)) void scan();
        });
        listener.on("error", () => { listener.close(); directories.delete(dir); });
        directories.set(dir, listener);
      } catch { /* The first approval may create the directory. */ }
    }
    const next = (await Promise.all(watched.map(name => stat(name, {bigint:true})
      .then(s => s.ino + ":" + s.mtimeNs, () => "-")))).join("|");
    if (revision && next !== revision && !closed) void server.sendToolListChanged().catch(() => {});
    revision = next;
    scanning = false;
    if (pending) { pending = false; void scan(); }
  };
  void scan();
  const fallback = setInterval(scan, 1500).unref();
  server.onclose = () => {
    closed = true;
    clearInterval(fallback);
    for (const listener of directories.values()) listener.close();
  };
}
server.setRequestHandler(ListToolsRequestSchema, async () => {
  let restricted = false;
  try { restricted = !!JSON.parse(await readFile(connectionFile, "utf8")).enrollment; } catch {}
  if (restricted) {
    try { return { tools: await call("agent_tools", {}) }; }
    catch { return { tools: TOOLS.filter(t => t.name === "editor_discover") }; }
  }
  // Let the editor retire its setup prompt without delaying tool discovery when offline.
  if (!desktop && process.env.NAMICUT_SETUP_ID) void call("agent_loaded", {}).catch(() => {});
  return { tools: TOOLS.filter(t=>!pairedOnly.has(t.name)) };
});
/** Each connector process is one agent session; NamiCut pins it to a project and shows it by name. */
const sessionId = randomUUID();
function call(name: string, args: unknown) {
  const client = desktop ? "claude-desktop" : server.getClientVersion()?.name || "";
  return callEditor(connectionFile, name, args, {
    "x-namicut-session": sessionId,
    "x-namicut-version": version,
    "x-namicut-setup": desktop ? "" : process.env.NAMICUT_SETUP_ID || "",
    "x-namicut-client": encodeURIComponent(Array.from(client.replace(/[\uD800-\uDFFF]/gu, "�")).slice(0, 80).join("")),
    // Lets NamiCut find the app this agent's chat is in (Terminal, the Codex app…) to sit beside it.
    "x-namicut-pid": String(process.pid),
  }, fetch, slot);
}
// When the agent app closes this connector, free its project for other agents.
let released = false;
const release = () => {
  if (released) return;
  released = true;
  void call("agent_release", {}).catch(() => {}).finally(() => process.exit(0));
};
process.stdin.once("end", release);
// One-shot runs and quitting apps often end the connector with a signal instead.
process.once("SIGTERM", release);
process.once("SIGINT", release);
process.once("SIGHUP", release);
const EXPORT_DONE = new Set(["completed", "failed", "cancelled", "interrupted"]);
/**
 * editor_export keeps its "returns after completion" contract by submitting a durable job and
 * polling its status, so an export longer than an HTTP timeout cannot be reported as a failure.
 */
async function exportAndWait(args: any) {
  const job = await call("editor_export_submit", args);
  for (;;) {
    const status = await call("editor_export_status", { jobId: job.id });
    if (EXPORT_DONE.has(status.stage)) {
      if (status.stage !== "completed" || !status.result)
        throw new Error(status.error || `Export ${status.stage}`);
      return {
        file: status.result.file,
        exportId: status.result.exportId,
        delivery: status.result.delivery,
        projectId: status.projectId,
        jobId: status.id,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
let lastTarget: string | undefined;
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    const args = request.params.arguments || {};
    const value =
      request.params.name === "editor_export"
        ? await exportAndWait(args)
        : await call(request.params.name, args);
    const target = request.params.name === "editor_open" || request.params.name === "editor_create"
      ? value.project?.id : args.projectId;
    if (validSlot(slot) && typeof target === "string" && target !== lastTarget) {
      lastTarget = target;
      void server.sendToolListChanged().catch(() => {});
    }
    if (value.image) {
      const {image,...metadata} = value;
      return {content:[{type:"text",text:JSON.stringify(metadata)},image]};
    }
    if (Array.isArray(value.images)) {
      const {images,...metadata} = value;
      return {content:[{type:"text",text:JSON.stringify(metadata)},...images]};
    }
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
  } catch (e) {
    const problem = failure(e);
    return {
      isError: true,
      structuredContent: problem,
      content: [{ type: "text", text: problem.guided ? problem.error : problem.error + " " + problem.recovery }],
    };
  }
});
void server.connect(new StdioServerTransport());
