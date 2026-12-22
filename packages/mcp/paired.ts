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
  return editor ? [...inspection, "editor_edit"] : [...inspection];
}

export function restrictedDescription(name: string) {
  switch (name) {
    case "editor_discover": return "Read your current role, pinned project and permitted tools.";
    case "editor_guide": return "Get started with your approved projects.";
    case "editor_projects": return "List only the projects approved for this connection.";
    case "editor_state": return "Read the approved project's revision, canvas, tracks and clip timing.";
    case "editor_preview": return "Inspect a range in microseconds. Request frames or sound only.";
    case "editor_history": return "Read status or undo and redo this session's changes as an Editor.";
    case "editor_edit": return "Apply a timeline edit with the current revision. Use rename, split, cutRange, cutWords, wordText, patch, speed, caption, canvas or a supported batch. No file operations.";
  }
}
