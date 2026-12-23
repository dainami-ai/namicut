import { schema, string, number, TOOLS } from "./tools";
import path from "node:path";

// This selector only locates a private, short-lived bootstrap file. It is never
// accepted by the editor as proof of identity.
export function validSlot(slot: unknown): slot is string {
  return typeof slot === "string" && (slot === "desktop" || slot === "cli" ||
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(slot));
}

export function pairFile(connection: string, slot: string) {
  if (!validSlot(slot)) throw new Error("Reconnect this agent in NamiCut.");
  return path.join(path.dirname(connection), "agent-sessions", slot + ".json");
}

export const inspection = ["editor_discover", "editor_guide", "editor_projects", "editor_open",
  "editor_state", "editor_transcript_range", "editor_frame", "editor_preview", "editor_history"];
export function permittedTools(editor: boolean) {
  return editor ? [...inspection, "editor_edit", "editor_team", "editor_focus",
    "editor_page_read", "editor_parts_read", "editor_parts_write", "editor_part_place"] : [...inspection];
}

// Advertise and enforce the same narrow inputs, including for clients with a cached shared schema.
const range = schema({ start: number, end: number }, ["start", "end"]);
const scalar = { type: "number" };
const pick = schema({
  assetId: string, in: number, out: number, speed: scalar, zoom: scalar,
  crop: schema({ x: scalar, y: scalar, w: scalar, h: scalar }, ["x", "y", "w", "h"]),
}, ["assetId", "in", "out"]);
const partInputs: Record<string, ReturnType<typeof schema>> = {
  editor_parts_write: schema({
    projectId: string, version: number, ops: { type: "array", minItems: 1, maxItems: 200,
      items: schema({
        op: { enum: ["update", "propose"] }, id: string, name: string, section: string, source: range,
        status: { enum: ["waiting", "working", "needs-user"] },
        picks: { type: "array", items: pick, maxItems: 200 },
      }, ["op", "id"]) },
  }, ["version", "ops"]),
  editor_part_place: schema({
    projectId: string, revision: number, partsVersion: number, partId: string,
    requestId: { type: "string", maxLength: 120 }, start: number, duration: number,
    layout: schema({ kind: { enum: ["screen", "camera"] }, start: number, duration: number }, ["kind"]),
  }, ["revision", "partsVersion", "partId"]),
};

export const pairedTools = TOOLS.map(t => ({
  ...t, description: restrictedDescription(t.name) || t.description,
  inputSchema: partInputs[t.name] ?? t.inputSchema,
}));

export const teamGuide = "For parallel work on one video, the lead calls editor_team once. Helpers using the same approved setup open that video and join with editor_focus {team: code, name, start, end}. Use a separate session per helper. If sharing one connector, keep one lead and use distinct part IDs for proposals. Without direct access, return suggestions to the lead. Read editor_page_read and editor_parts_read. Use editor_parts_write with the current version for project asset picks. Only the lead calls editor_part_place with partId, partsVersion and revision. Re-read on conflicts before deciding what still applies. Team changes can be undone by receipt. Never pass credentials in a brief.";

export function restrictedDescription(name: string) {
  switch (name) {
    case "editor_discover": return "Read your current role, pinned project and permitted tools.";
    case "editor_guide": return "Get started with your approved projects.";
    case "editor_projects": return "List only the projects approved for this connection.";
    case "editor_state": return "Read the approved project's revision, canvas, tracks and clip timing.";
    case "editor_preview": return "Inspect a range in microseconds. Request frames or sound only.";
    case "editor_history": return "Read status. Editors can undo their own or their current team's changes by changeIds.";
    case "editor_team": return "Lead only. Start or retrieve your team on this project. Give its code to helpers on the same approved setup.";
    case "editor_focus": return "Join with team code and set your area in microseconds. Use one area per session. Areas are advisory.";
    case "editor_page_read": return "Read the approved project's Page text and tables without attachments.";
    case "editor_parts_read": return "Read the current parts version, part ranges, status, project asset IDs and picks.";
    case "editor_parts_write": return "Propose or update a named part using an explicit id, project asset picks and current version. Refresh parts on conflict.";
    case "editor_part_place": return "Team lead only. Place saved project picks or a layout using revision and partsVersion. Returns one undo receipt.";
    case "editor_edit": return "Apply a timeline edit with the current revision. Use rename, split, cutRange, cutWords, wordText, patch, speed, caption, canvas or a supported batch. No file operations.";
  }
}
