import { schema, string, number, TOOLS, TOOL_METHODS, viewSchema } from "./tools";
import { canCreate, permitsMethod, type ToolAccess } from "./roles";
import { describeTool } from "./contract";
import { editCommands } from "./permissions";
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

export function permittedTools(access: ToolAccess) {
  return TOOLS.filter(t => permitsMethod(access, TOOL_METHODS[t.name])).map(t => t.name);
}
export const inspection = permittedTools({ role: "viewer", projects: [] });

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

const VIEW = " Send view {at} to list every layer on screen at that time, front first, with what hides it, or view {start,end} for layouts, clips, effects and zooms.";
const trimExample = 'To trim a title to two seconds use command: {"type":"patch","id":"<clip ID>","value":{"duration":2000000}}. Use the clip ID from editor_state and put revision beside command.';

const PICTURE = 'Zoom what the viewer sees with {type:"slowZoom",start,end,level:1.15} in timeline time. Dissolve an overlay with {type:"layerBlend",clipId,edge:"in"}. Read editor_guide {topic:"layers-zooms-and-transitions"} first.';

export const pairedTools = TOOLS.map(t => ({
  ...t, description: restrictedDescription(t.name) || t.description,
  inputSchema: partInputs[t.name] ?? t.inputSchema,
}));

export const teamGuide = "For parallel work on one video, the lead calls editor_team once. Helpers using the same approved setup open that video and join with editor_focus {team: code, name, start, end}. Use a separate session per helper. If sharing one connector, keep one lead and use distinct part IDs for proposals. Without direct access, return suggestions to the lead. Read editor_page_read and editor_parts_read. Use editor_parts_write with the current version for project asset picks. Only the lead calls editor_part_place with partId, partsVersion and revision. Re-read on conflicts before deciding what still applies. Team changes can be undone by receipt. Never pass credentials in a brief.";

function previewInputs(tool: typeof pairedTools[number], full: boolean, library: boolean) {
  const properties: Record<string, unknown> = { ...tool.inputSchema.properties };
  if (!full) {
    for (const field of ["graphicStyle", "story", "mode"]) delete properties[field];
    properties.show = { type: "array", items: { enum: ["frames", "sound"] }, minItems: 1, maxItems: 2 };
  }
  if (!library) for (const field of ["graphic", "walkthrough"]) delete properties[field];
  const description = full ? "Preview frames, sound or video in microseconds. Review graphicStyle separately at its current revision." +
    (library ? " Preview a Library graphic or walkthrough before applying." : "") : tool.description;
  return { ...tool, description, inputSchema: { ...tool.inputSchema, properties } };
}

export function scopedTools(access: ToolAccess) {
  return pairedTools.filter(t => permitsMethod(access, TOOL_METHODS[t.name])).map(t => {
    if (access.role === "viewer" && TOOL_METHODS[t.name] === "history")
      return { ...t, description: "Read history with action status.", inputSchema: schema({ action: { enum: ["status"] } }, ["action"]) };
    if (access.role !== "full") {
      if (TOOL_METHODS[t.name] === "agentPreview") return previewInputs(t, false, false);
      if (TOOL_METHODS[t.name] === "state") return { ...t, inputSchema: schema({ projectId: string, includeHandoff: {type:"boolean"}, view: viewSchema }),
        description: (access.role === "editor" ? "Read clips and zoom IDs. Use zoomUpdate with id and value to revise an existing zoom." : t.description) + VIEW };
      return t;
    }
    switch (TOOL_METHODS[t.name]) {
      case "create": return { ...t, description: "Create and pin a video, optionally in a folderId from editor_folders. Choose a unique requestId for each new video. Retry with the same name, folderId and requestId across sessions on this approval. Set width, height and fps afterwards with the canvas command. Does not change the user's screen." };
      case "state": return { ...t, description: "Read the current timeline and project.sound ranges (clipIds, volume multiplier, muted, denoise percent, agent and advanced processing)." + VIEW + " Use includeHandoff:true for the shared note and its version. For editable IDs and safe settings, send detail with the current revision and clipIds or zero-based captionOffset and gradeOffset. Each page has up to 50 entries. Caption detail includes enabled, wordsPerCaption and gaps. Use editor_edit captions with mode fill (optional range) or regroup (keep gaps). Send demo {action,revision,...} alone for browser preflight, actions, focus, pace and replace plans.",
        inputSchema: schema({ ...t.inputSchema.properties, includeHandoff:{type:"boolean"}, detail: schema({
          revision: number, clipIds: { type: "array", items: string, minItems: 1, maxItems: 8 },
          captionOffset: { ...number, minimum: 0 }, gradeOffset: { ...number, minimum: 0 },
        }, ["revision"]) }) };
      case "agentPreview": return previewInputs(t, true, !!access.library);
      case "edit": return { ...t, description: "Edit the approved project with its current revision. " + trimExample + " " + PICTURE + " See editor_discover for commands. Try {type:pictureFix,clipIds:[id],referenceAssetId:id} or {type:gradeApply,gradeId:id,clipIds:[id],strength:0.7}. Save grades within this project only." };
      case "import": return { ...t, description: "Copy from source/clip.mp4 or the project's media folder. For the Hush One example only, sample/Oat.jpg, sample/Orchid.jpg and sample/Ocean.jpg are built in and need no source folder. Set start in microseconds to place a clip. Linked imports are disabled. For a browser demo use one video and browser {id,eventsFile?,insert?} without start or trackId. See editor_guide topic browser-demos." };
      case "export": return { ...t, description: "Render to the approved project's exports folder. Returns job ID and filename. Supply its current revision and projectId." };
      case "exportSubmit": return { ...t, description: "Queue a render in the project's exports folder. Use the returned id with editor_export_status." };
      case "publishRead": return { ...t, description: access.posting ? "Read the current project’s publishing pack and destination choices." : "Read local titles, covers, exports, platform text and rowRef values before writing. Includes version and waitingReview. No account details." };
      case "publishWrite": return { ...t, description: access.posting
        ? "Update the pack with the current version. Resolve waiting reviews first. Never sends."
        : "Local draft only. Read editor_publish_read first. Pass version and ops. Use video {exportId}, title.set {id?,text}, cover.add with one of {pick:true} (ask the user once to choose up to three images), {source:'media/file.png'} or {time:seconds}, cover.pick {id}, app.set {app,rowRef?,text,titleId?,extra?:{tags,comment,link}}. Text is description or caption including hashtags. Tags are comma-separated. For multiple rows of one app choose one current rowRef. New rows stay off. No account, routing, scheduling or sending." };
      case "publishReviewStatus": return { ...t, description: "Check a publishing request created by this approval. Only an approved review permits delivery." };
      case "postManage": return { ...t, description: "Request review of a move, edit or cancellation for a scheduled post from this approval." };
      case "posts": return { ...t, description: "List post IDs and statuses for this approval on the selected project." };
      case "takeover": return { ...t, description: "Request a takeover using the exact name of one prior agent. The user must confirm in NamiCut." };
      case "pointer": return { ...t, description: "Read the selection shared on this video." };
      case "exportList": return { ...t, description: "List only this approval's jobs for accessible projects." };
      case "exportJobStatus": return { ...t, description: "Check this approval's export stage and completed filename." };
      case "publishSend": return { ...t, description: "Request human review of the selected destinations. Never assume the post was sent." };
      default: return t;
    }
  });
}

export function pairedExample(name: string) {
  const { example } = describeTool(name);
  if (name === "editor_publish_write") return { version: 0, ops: [{ op: "app.set", app: "youtube", text: "Description #video", extra: {tags:"video,editing", comment:"First comment"} }] };
  if (name === "editor_edit") return { revision: 1, command: { type: "patch", id: "clip-id", value: { duration: 2000000 } } };
  if (TOOL_METHODS[name] === "partPlace") return { ...example, partsVersion: 1 };
  return JSON.parse(JSON.stringify(example, (_, v) =>
    typeof v === "string" && v.startsWith("approved/") ? "source/" + v.slice(9) : v));
}

// Batchable commands are also valid when sent individually.
export function advertisedCommands(full: boolean) {
  const { single, batchable } = editCommands(full);
  return { single: [...new Set([...single, ...batchable])], batchable };
}

export function accessHelp(access: ToolAccess) {
  const full = access.role === "full";
  return {
    ...(access.role !== "viewer" ? { commands: advertisedCommands(full) } : {}),
    ...(full ? { production: [
      "Use editor_folders and editor_organize to arrange Home. Rename a project with editor_edit rename. Set Board stage with editor_publish_write stage (Auto restores automatic stages).",
      "Only when asked to see work, use editor_show with tab page for scripts, edit for video, or post for the project draft. Leave the window layout to the user.",
      "For browser demos use editor_import with browser, editor_state with demo and editor_edit with the returned command. See editor_guide topic browser-demos. Browser access is separate.",
      ...(access.folder ? ["source/ starts at the approved folder. Include subfolders. Check an exact recording via editor_state demo {action:'preflight',revision,file,eventsFile?} for the import alias and decoded size."] : []),
      "For speech cleanup read editor_guide topic first-cut. Plan with editor_first_cut before applying.",
      ...(access.library ? ["Use editor_library_get with projectId for pinned members. Use editor_graphic_add for Library graphics. Paired Part placement accepts picks and layout only."] : []),
      "Start editor_transcribe with installed models and read editor_transcript_range once ready.",
      "Compare editor_process_audio with action auto and compareOnly true before creating and applying a voice with audioApply.",
      "Use editor_reference and editor_visual_check before grading. Check the timeline and completed result.exportId with editor_quality.",
      "Read editor_state with detail {revision,clipIds,gradeOffset:0,captionOffset:0} to revise effects or captions by ID."
    ], inputs: ["media/", "page-files/", "exports/", ...(access.folder ? ["source/"] : [])] } : {}),
    choices: [
      ...(access.role === "viewer" ? ["Timeline only enables editing and teams."] : []),
      ...(!full ? ["Editor enables local production and export."] : [
        ...(!access.folder ? ["Share a source folder to import outside the project."] : []),
        ...(!canCreate(access) ? ["Allow new projects in Agent connections to enable editor_create."] : []),
        ...(!access.library ? ["Enable connected styles and instructions to use the library."] : []),
        ...(!access.posting ? ["Prepare local drafts with editor_publish_read and editor_publish_write. Publishing requests are off."] : []),
      ]),
    ],
  };
}

export function restrictedDescription(name: string) {
  switch (name) {
    case "editor_discover": return "Read your current role, pinned project and permitted tools.";
    case "editor_guide": return "Get started with your approved projects.";
    case "editor_projects": return "List approved projects with folderId, folderPath, updatedAt, stage and archived. Filter by name, stage or folderId (null for Home). Use descendants:true for nested projects.";
    case "editor_state": return "Read the approved project's revision, canvas, tracks and clip timing.";
    case "editor_preview": return "Inspect a range in microseconds. Request frames or sound only.";
    case "editor_history": return "Read status. Editors can undo their own or their current team's changes by changeIds.";
    case "editor_team": return "Lead only. Start or retrieve your team on this project. Give its code to helpers on the same approved setup.";
    case "editor_focus": return "Join with team code and set your area in microseconds. Use one area per session. Areas are advisory.";
    case "editor_page_read": return "Read the approved project's Page text and tables without attachments.";
    case "editor_parts_read": return "Read the current parts version, part ranges, status, project asset IDs and picks.";
    case "editor_parts_write": return "Propose or update a named part using an explicit id, project asset picks and current version. Refresh parts on conflict.";
    case "editor_part_place": return "Team lead only. Place saved project picks or a layout using revision and partsVersion. Returns one undo receipt.";
    case "editor_edit": return "Apply a timeline edit with the current revision. Use rename, split, cutRange, cutWords, wordText, patch, speed, caption, canvas or a supported batch. No file operations. " + trimExample + " " + PICTURE;
  }
}
