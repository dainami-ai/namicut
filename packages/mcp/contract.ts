import { pairedOnly, TOOLS, TOOL_METHODS, WRITE_METHODS } from "./tools";
import { ToolFailure } from "./failures";

// Effects describe what a call can do. They are not authorization decisions.
// Keep the examples synthetic. A caller substitutes real IDs and versions from reads.
type Effect = "read" | "session" | "render" | "edit" | "preferences" | "export" | "publish" | "external" | "show";
type Operation = {
  group: string;
  effects: Effect[];
  returns: string;
  example: Record<string, unknown>;
  variants?: Record<string, Effect[]>;
};
function op(group: string, effects: Effect[], returns: string, example: Operation["example"] = {}, variants?: Operation["variants"]): Operation {
  return { group, effects, returns, example, variants };
}
const revision = 1;
const projectId = "project-id";
const assetId = "asset-id";
const jobId = "job-id";
const reviewId = "review-id";
const packetId = "packet-id";
const noteId = "note-id";
const files = ["approved/clip.mp4"];
const operations: Record<string, Operation> = {
  discover: op("start", ["read"], "versions, access, target, selection, capabilities and topics, or one tool contract"),
  guide: op("start", ["read"], "guide text", { topic: "start" }),
  projects: op("projects", ["read"], "project summaries with shown and pinned flags"),
  folders: op("projects",["read"],"visible Home folders, actions and version"),
  organizeHome: op("projects",["edit"],"Home change summary and version",{version:"from-editor-folders",requestId:"organize-1",actions:[{type:"create",name:"Shorts",parentId:null,ref:"shorts"},{type:"moveProjects",ids:[projectId],parentId:"shorts"}]},{preview:["read"]}),
  open: op("projects", ["session"], "project state and session pin", { id: projectId }),
  requestAccess: op("projects", ["session"], "access status or a private request receipt", {link:"namicut://project/v1/example",action:"resolve"}),
  handoffUpdate: op("projects", ["edit"], "shared note with a new version", {projectId,version:0,revision,requestId:"note-1",summary:"Travel video",done:"First cut",next:"Check the opening title"}),
  create: op("projects", ["edit","session"], "new project state and session pin", { name: "Short film" }),
  state: op("projects", ["read"], "project, revision and capabilities or a requested browser demo plan"),
  pointer: op("projects", ["read","render"], "shared selection and optional frame", {}, { selection: ["read"], frame: ["read","render"] }),
  show: op("projects", ["show"], "shown project, tab and focus status"),
  showStyles: op("library", ["show"], "style browser, preview or shortlist and window status"),
  privatePack: op("library", ["read","preferences","edit"], "walkthrough draft, saved private pack or editable placements", { action: "draft", revision },
    { draft: ["read"], save: ["preferences"], apply: ["edit"] }),
  graphicMatches: op("graphics", ["read"], "matches, exceptions and proposed command", { clipId: "clip-id", parameters: {} }),
  libraryGraphicAdd: op("graphics", ["edit"], "editable graphic placement", { id: "item-id", digest: "item-digest", start: 0, revision }),
  libraryAddMedia: op("library", ["edit"], "placed clip and revision", { id: "item-id", digest: "item-digest", start: 0, revision }),
  libraryEdit: op("library", ["read","preferences"], "draft with review and files, or the saved id, digest and version", { action: "draft", id: "item-id", digest: "item-digest", changes: { description: "Calm teaching videos" } },
    { draft: ["read"], save: ["preferences"] }),
  libraryManage: op("library", ["preferences"], "item id and digest, or a removal receipt", { action: "copy", id: "item-id", name: "My calm style" }),
  libraryList: op("library", ["read"], "available library items and IDs"),
  libraryItem: op("library", ["read"], "item text, files and requirements", { id: "item-id" }),
  projectContext: op("library", ["read"], "selected style, instructions and materials", { projectId }),
  selectGuidance: op("library", ["edit"], "updated project guidance", { projectId, revision, instructions: [] }),
  stylePrefs: op("library", ["read","preferences"], "style preferences and digest", { projectId }, { read: ["read"], add: ["preferences"] }),
  transcriptRange: op("sources", ["read"], "revision, timeline words and nextOffset or null", { start: 0, end: 5000000 }),
  sourceFrames: op("sources", ["read","render"], "source PNGs or contact sheet", { assetId, times: [0] }),
  sourceSearch: op("sources", ["read","render"], "ranked matches, thumbnails and pending assets", { query: "intro" }),
  import: op("sources", ["edit"], "project with imported media or a browser take receipt and marker counts", { files, revision }),
  materialsImport: op("sources", ["edit"], "updated project materials", { files, revision }),
  transcriptImport: op("sources", ["edit"], "updated transcript", { assetId, revision, path: "approved/words.json" }),
  replaceMedia: op("sources", ["read","edit"], "replacement checks or updated media", { revision, dryRun: true, replacements: [{ assetId, path: files[0] }] },
    { dryRun: ["read"], replace: ["edit"] }),
  agentTranscription: op("sources", ["render","edit"], "local transcription queue or status", { action:"status" }, { start:["render","edit"],status:["read"] }),
  processAudio: op("sources", ["render","edit"], "local audio job, comparison or status", { action:"auto",revision,assetId }, { status:["read"] }),
  reference: op("sources", ["read","render"], "style or scene study, creative reference, comparison or saved direction", {revision,assetId:"asset-id"}),
  quality: op("sources", ["read","render"], "timeline and export quality review", {revision}),
  visualCheck: op("sources", ["read","render"], "source statistics or sampled export comparison", { revision,clipIds:["clip-id"] }),
  cutout: op("sources", ["render","edit"], "local job progress and optional asset", { assetId }),
  firstCut: op("timeline", ["read","edit"], "plan {assetId,revision,softBoundaries,judgementCalls,reviewNote} or apply {revision,cutsApplied,undoSteps,reportWritten,reviewStop}", { action: "plan" },
    { prepare: ["edit"], status: ["read"], plan: ["read"], apply: ["edit"] }),
  edit: op("timeline", ["edit"], "updated project with revision and change receipts", { revision, command: { type: "canvas", value: { width: 1080, height: 1080 } } }),
  history: op("timeline", ["read","edit"], "change availability or undo/redo result", { action: "status" },
    { status: ["read"], undo: ["edit"], redo: ["edit"] }),
  motion: op("graphics", ["edit"], "updated project with editable motion", { revision, start: 0, templateId: "lower-third" }),
  motionSource: op("graphics", ["read"], "pinned source and dependencies", { id: "motion-id" }),
  motionProject: op("graphics", ["read"], "scenes, variables and timing", { path: "approved/index.html" }),
  motionRefresh: op("graphics", ["edit"], "updated motion or length choice", { id: "motion-id", revision }),
  inspectFrame: op("graphics", ["read","render"], "{time,revision,requestedRevision?} and composed PNG", { time: 0, revision }),
  agentPreview: op("graphics", ["read","render"], "{revision,start,end,frames?,sound?,video?} and optional PNG", { start: 0, end: 2000000, show: ["frames"] },
    { frames: ["read","render"], sound: ["read","render"], video: ["render"] }),
  reviewPacket: op("review", ["read","session"], "prepared feedback and image IDs", { packetId }),
  reviewImage: op("review", ["read"], "PNG and metadata", { packetId, noteId, kind: "clean" }),
  reviewResult: op("review", ["edit","render"], "composed PNG and review status", { packetId, noteId, revision }),
  reviewReport: op("review", ["edit","render"], "updated review results", { packetId, revision, notes: [{ noteId, outcome: "open" }] }),
  team: op("team", ["session"], "team code", { name: "Intro" }),
  focus: op("team", ["session"], "team or work area", { start: 0, end: 2000000, name: "Intro" }),
  takeover: op("team", ["session","edit"], "ownership transfer", { from: "session-id", userSaid: "Take over the intro" }),
  pageRead: op("page", ["read"], "versioned page blocks"),
  pageWrite: op("page", ["edit"], "updated versioned page", { version: 1, ops: [{ op: "add", block: { type: "text", text: "Intro" } }] }),
  partsRead: op("page", ["read"], "versioned parts with source and timeline ranges"),
  partsWrite: op("page", ["edit"], "updated parts and version", { version: 1, ops: [{ op: "update", id: "part-id", status: "working" }] }),
  partPlace: op("page", ["edit"], "placed proposal with change receipt", { partId: "part-id", revision }),
  export: op("export", ["export"], "completed file and delivery information", { projectId, revision }),
  exportSubmit: op("export", ["export"], "durable job ID and stage", { projectId, revision }),
  exportJobStatus: op("export", ["read"], "job progress and result", { jobId }),
  exportList: op("export", ["read"], "workspace export jobs"),
  exportCancel: op("export", ["export"], "job cancellation status", { jobId }),
  exportRetry: op("export", ["export"], "new job from the original snapshot", { jobId }),
  publishRead: op("publishing", ["read"], "publishing pack and sender choices"),
  publishWrite: op("publishing", ["edit"], "updated pack or project stage", { stage: "Editing" }),
  publishSend: op("publishing", ["publish","external"], "review ID and posting status, possibly already sent", { apps: ["youtube"] }),
  publishReviewStatus: op("publishing", ["read","publish"], "review decision and approved delivery information", { reviewId }),
  postRecord: op("publishing", ["publish"], "recorded delivery outcome", { reviewId, app: "youtube", status: "sending" }),
  posts: op("publishing", ["read"], "post records"),
  postManage: op("publishing", ["publish","external"], "provider scheduling result", { reviewId, postId: "post-id", action: "cancel" },
    { move: ["publish","external"], edit: ["publish","external"], cancel: ["publish","external"] }),
};

export const CONTRACT_VERSION = 1;

// A tool may have a read path even when the write path supports receipts.
export function recordsEdit(method: string, args: Record<string, unknown>) {
  if (method === "privatePack") return args.action !== "draft";
  if (method === "firstCut") return args.action === "apply" || args.action === "prepare";
  if (["history","agentTranscription","processAudio"].includes(method)) return args.action !== "status";
  if (method === "replaceMedia") return !args.dryRun;
  return WRITE_METHODS.has(method);
}
export function capabilities(shared=false) {
  const groups: Record<string, string[]> = {};
  for (const tool of TOOLS) {
    if (shared && pairedOnly.has(tool.name)) continue;
    const info = operations[TOOL_METHODS[tool.name]];
    if (info) (groups[info.group] ??= []).push(tool.name);
  }
  return groups;
}

export function describeTool(name: string) {
  const tool = TOOLS.find(t => t.name === name);
  const method = TOOL_METHODS[name];
  const info = operations[method];
  if (!tool || !info) throw new ToolFailure("unsupported", "Unknown tool. Check editor_discover for available tools.");
  const retry = WRITE_METHODS.has(method) && Object.hasOwn(tool.inputSchema.properties, "requestId")
    ? "Same session, project, requestId and arguments within ten minutes. Check state first after reconnecting."
    : info.effects.every(e => e === "read") ? "Read again if needed." : "Check current state before repeating.";
  return { contractVersion: CONTRACT_VERSION, ...tool, ...info, retry,
    access: pairedOnly.has(name) ? "paired setup" : "shared workspace",
    recovery: "Follow the error recovery field. Refresh the revision or version after a conflict." };
}
