import { ToolFailure } from "../../packages/mcp/failures";
import { advertisedCommands, scopedTools } from "../../packages/mcp/paired";
import { canCreate, methodRoles, permitsMethod, projectRole, resolvedAccess, type ToolAccess } from "../../packages/mcp/roles";
import { TOOL_METHODS } from "../../packages/mcp/tools";

// Only these fixed messages can cross the paired bridge. Never include arguments or paths.
const problems = {
  showBusy: ["failed", "NamiCut is busy or a dialog is open. Leave the window alone and continue any requested background edit. The user can open the project from Home."],
  unknown: ["unsupported", "Tool unavailable. Refresh the tool list and call editor_discover."],
  select: ["invalid_input", "No video selected. Call editor_projects, then editor_open with an approved ID."],
  switch: ["invalid_input", "To change videos, call editor_open with an ID from editor_projects, then read editor_state."],
  scope: ["denied", "Choose a video from editor_projects or use editor_request_access with a project link from the owner."],
  edit: ["denied", "Viewer access is read-only. Ask the owner to share this video with Timeline only or Editor access."],
  full: ["denied", "This action requires Editor on this video. Ask the owner to change this video’s access."],
  create: ["denied", "Choose an existing video or ask the owner to allow new videos in Manage access."],
  library: ["denied", "Use project media or ask the owner to enable connected styles and instructions in Manage access."],
  posting: ["denied", "Publishing requests are off. Prepare a local draft with editor_publish_write. The owner controls destinations and delivery."],
  styleVideo: ["denied", "Choose a video in media/ or the shared source/ folder, or give the exportId of a finished video from the open project."],
  source: ["denied", "Use an available project file under media/ or an approved source/ file. For a local draft cover use cover.add with pick:true."],
  review: ["blocked", "A publishing review is waiting. Have the owner resolve it in Post, then read editor_publish_read again."],
  stale: ["changed", "Draft changed. Read editor_publish_read and review the current version before saving."],
  row: ["invalid_input", "Use the rowRef for one matching platform row from the current editor_publish_read."],
  image: ["invalid_input", "Choose up to three PNG, JPEG or WebP covers, or a valid frame time on the selected video."],
  cancelled: ["failed", "Image selection cancelled. Nothing saved. Wait for the user before asking again."],
  draft: ["invalid_input", "Invalid local draft. Check editor_discover for editor_publish_write and read the draft before retrying."],
} as const;

export class AccessProblem extends ToolFailure {
  constructor(key: keyof typeof problems) {
    super(problems[key][0], problems[key][1], { guided: true });
  }
}

export function sessionTools(row: ToolAccess, pin?: string) {
  const tools = scopedTools(resolvedAccess(row, pin));
  // Creating a new video depends on the setup, even while viewing a read-only video.
  if (canCreate(row) && !tools.some(t => t.name === "editor_create"))
    tools.push(scopedTools(row).find(t => t.name === "editor_create")!);
  if (!tools.some(t => t.name === "editor_organize")) {
    const organize = scopedTools(resolvedAccess(row)).find(t => t.name === "editor_organize");
    if (organize) tools.push(organize);
  }
  return tools;
}

export function accessSummary(row: ToolAccess, role: ToolAccess["role"]) {
  const full = role === "full";
  return { mode: "restricted", role, roleLabel: { viewer: "Viewer", editor: "Timeline only", full: "Editor" }[role],
    canCreate: canCreate(row), scope: row.projects === "workspace" ? "workspace" : "projects",
    canEdit: role !== "viewer", localDraft: full, sourceFolder: full && !!row.folder,
    library: full && !!row.library, requestPublishing: full && !!row.posting };
}

// Guidance only. The grant store independently authorizes every request and rechecks at commit.
export function explainAccess(row: ToolAccess, pin: string | undefined, name: string, args: any, describe = false) {
  if (!Object.hasOwn(TOOL_METHODS, name)) return;
  const method = TOOL_METHODS[name] as keyof typeof methodRoles;
  const target = method === "open" ? args?.id : args?.projectId;
  if (typeof target === "string" && target) {
    if (method !== "open" && pin && pin !== target) throw new AccessProblem("switch");
    if (!projectRole(row, target)) throw new AccessProblem("scope");
  }
  if (method === "organizeHome" && permitsMethod(resolvedAccess(row), method)) return;
  if (method === "create") {
    if (!canCreate(row)) throw new AccessProblem("create");
    return;
  }
  if (["exportJobStatus", "exportCancel", "exportRetry", "exportList"].includes(method) && !describe) return;
  const access = resolvedAccess(row, typeof target === "string" ? target : pin);
  if (!permitsMethod(access, method)) {
    if (methodRoles[method] === "editor") throw new AccessProblem("edit");
    if (access.role !== "full") throw new AccessProblem("full");
    if (methodRoles[method] === "library") throw new AccessProblem("library");
    if (methodRoles[method] === "posting") throw new AccessProblem("posting");
  }
  if (describe) return;
  if (access.role === "viewer" && method === "history" && args?.action !== "status") throw new AccessProblem("edit");
  if (access.role !== "full" &&
      ((method === "agentPreview" && (args?.story || args?.graphicStyle || (Array.isArray(args?.show) && args.show.includes("video")))) ||
       (method === "state" && (args?.detail || args?.demo)))) throw new AccessProblem("full");
  if (access.role === "editor" && method === "edit") {
    const batch = args?.command?.type === "batch";
    const commands = batch ? args.command.commands : [args?.command];
    const allowed = (full: boolean) => advertisedCommands(full)[batch ? "batchable" : "single"];
    const all = allowed(true), limited = allowed(false);
    if (Array.isArray(commands) && commands.some(c => all.includes(c?.type) && !limited.includes(c.type)))
      throw new AccessProblem("full");
  }
  if (!access.library && ((method === "agentPreview" && (args?.graphic || args?.walkthrough)) ||
      (method === "projectContext" && args?.editing !== undefined))) throw new AccessProblem("library");
  if (!target && !pin && !["discover","guide","open","projects","folders","requestAccess","showStyles","libraryList","libraryItem","libraryManage","libraryEdit"].includes(method))
    throw new AccessProblem("select");
}
