import { projectRole, canCreate, isRole, permitsMethod, type ToolAccess } from "./roles";
import type { BatchableCommand, Command } from "../project-core/index";
import { editNeedsVideo, TOOL_METHODS } from "./tools";
import { ToolFailure } from "./failures";

// These inputs come from the editor's grant store, never the tool arguments,
// host name, setup label, or session ID. No provider key is involved.
type Extra = "export" | "library" | "preferences" | "files" | "external" | "publish";
export type AgentGrant = Readonly<ToolAccess> & {
  readonly id: string;
  readonly version: number;
  readonly workspace: string;
  readonly extras?: readonly Extra[];
};
type Right = "edit" | Extra;
type Args = Record<string, unknown>;
type Scope = "catalogue" | "project" | "workspace" | "jobs" | "job";
type Requirement = { scope: Scope; rights: readonly Right[] };
type Rule = Requirement | ((a: Args, full: boolean) => Requirement);

function denied(): never {
  // Never reveal whether a project, job, or installation exists.
  throw new ToolFailure("denied", "This connection cannot perform that action.");
}
function object(value: unknown): value is Args {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function id(value: unknown): string {
  return typeof value === "string" && value.trim() ? value : denied();
}
const need = (scope: Scope, ...rights: Right[]): Requirement => ({ scope, rights });
const view = need("project");
const edit = need("project", "edit");
const files = need("project", "edit", "files");
const catalogue = need("catalogue");
const post = need("project", "publish", "external");

// Positive list. New commands, including new file and graphics operations,
// stay unavailable to restricted sessions until their effects are reviewed.
const batch = new Set<string>([
  "wordText", "cutRange", "cutWords", "patch", "layoutAdd", "layoutUpdate",
] satisfies BatchableCommand["type"][]);
const single = new Set<string>([
  "rename", "canvas", "split", "insert", "join", "remove", "speed", "duplicate",
  "track", "moveTrack", "removeTrack", "captions", "caption", "captionsEnabled",
  "removeCaption", "transcriptSpacing", "layoutRemove", "layoutSplit", "layoutDuplicate",
  "zoomAdd", "zoomUpdate", "zoomRemove", "zoomSplit", "zoomStyle", "cursorStyle",
] satisfies Command["type"][]);
const productionBatch = new Set<string>([
  "caption", "effectAdd", "adjustAdd", "effectUpdate", "effectRemove", "maskAdd", "maskUpdate", "maskRemove", "restoreMedia",
] satisfies BatchableCommand["type"][]);
const productionSingle = new Set<string>([
  "graphicStyle", "gradeApply", "gradeRemove", "gradeSave", "speedRamp", "audioApply",
  "background", "lookSave", "lookApply", "layoutBackgroundReset", "layoutStyle", "layoutApplyAll",
  "zoomApplyAll", "screenLook", "separateAudio", "link", "overlayTrack", "comment", "resolve",
  "scene", "moveScene", "sceneRemove", "useTake", "takeRename", "takeArchive", "moveTake", "takeEditReset",
  "motionUpdate",
] satisfies Command["type"][]);
// Resolved in the editor into the timeline commands above or picture effects. No files, sources or sound.
const pictureEdit = new Set<string>(["slowZoom", "layerBlend", "zoomRepair"]);
const preparedEdit = new Set<string>(["demoApply", "pictureFix", "gradeMatch", "trackMask", "cutTransition", "subjectBackground", "zoomAuto"]);
export function editCommands(full: boolean) {
  return { single: [...single, ...pictureEdit, ...(full ? [...productionSingle, ...preparedEdit] : [])], batchable: [...batch, ...(full ? productionBatch : [])] };
}
function checkCommand(value: unknown, full: boolean, nested = false): void {
  if (!object(value) || "media" in value || "package" in value || "source" in value) denied();
  const type = id(value.type);
  if (!nested && type === "batch") {
    if (!Array.isArray(value.commands) || !value.commands.length) denied();
    for (const child of value.commands) checkCommand(child, full, true);
    return;
  }
  if (type === "gradeSave" && "cubePath" in value) denied();
  // Declared controls of a placed graphic only. Its source, files and length have their own tools.
  if (full && type === "motionUpdate" && Object.keys(value).some(k => !["type", "id", "clipId", "parameters"].includes(k)))
    throw new ToolFailure("invalid_input", "motionUpdate takes id (the clip's motionId), clipId and parameters only. Use editor_update_motion_source to change the graphic's source.");
  if (!nested && (pictureEdit.has(type) || (full && preparedEdit.has(type))) && !("commands" in value)) return;
  const allowed = batch.has(type) || (!nested && single.has(type)) ||
    (full && (productionBatch.has(type) || (!nested && productionSingle.has(type))));
  if ("commands" in value) denied();
  if (allowed) return;
  // The command list is public in editor_discover. Say what is wrong instead of sending the agent to ask for access.
  const { single: alone, batchable } = editCommands(true);
  if (nested && alone.includes(type)) throw new ToolFailure("invalid_input", type + " cannot go inside a batch. Send it on its own with the new revision.");
  if (!full && [...alone, ...batchable].includes(type)) throw new ToolFailure("denied", type + " needs Full access on this video. The user can change it in NamiCut under Agents.");
  throw new ToolFailure("unsupported", "Unknown edit command. Use one of the commands listed by editor_discover {tool:\"editor_edit\"}.");
}

const page = ["add", "update", "move", "remove", "madeFor"];
const pack = [...page, "video", "cover.pick", "cover.remove", "cover.add",
  "title.set", "title.remove", "app.set", "app.route", "app.remove", "app.copy", "for"];
function checkOps(ops: unknown, allowed: string[]) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) denied();
  for (const op of ops) if (!object(op) || !allowed.includes(id(op.op))) denied();
}

export function writesStylePrefs(a: Args) {
  return a.add !== undefined ||
    (object(a.graphics) && a.graphics.action !== "read") ||
    (object(a.feedback) && !["read", "assess"].includes(String(a.feedback.action)));
}

const rules: Record<string, Rule> = {
  requestAccess: catalogue, handoffUpdate: (_,full) => full ? edit : denied(),
  discover: catalogue, guide: catalogue, projects: catalogue, folders: catalogue, organizeHome: (_,full) => full ? catalogue : denied(), open: view,
  agentTranscription: (_, full) => full ? edit : denied(),
  processAudio: (_, full) => full ? edit : denied(),
  reference: (_, full) => full ? view : denied(),
  quality: (_, full) => full ? view : denied(),
  visualCheck: (_, full) => full ? view : denied(),
  create: need("workspace", "edit"),
  state: (a, full) => full || (a.detail === undefined && a.demo === undefined) ? view : denied(), pointer: view, show: denied,
  libraryList: need("workspace", "library"),
  libraryItem: (a, full) => !full ? need("workspace", "library") : a.projectId === undefined ? catalogue : view,
  showStyles: (_, full) => full ? catalogue : denied(),
  graphicMatches: (_, full) => full ? view : denied(),
  libraryGraphicAdd: (_, full) => full ? need("project", "library", "edit") : denied(),
  libraryAddMedia: (_, full) => full ? need("project", "library", "edit") : denied(),
  // Never overwrites: a save is a new version, and removing asks the user in the app.
  libraryManage: (_, full) => full ? need("catalogue", "library", "preferences") : denied(),
  libraryEdit: (a, full) => full ? need(editNeedsVideo(a) ? "project" : "catalogue", "library", "preferences") : denied(),
  privatePack(a, full) {
    if (!full) denied();
    if (a.action === "draft") return need("project", "library");
    if (a.action === "save") return need("project", "library", "preferences");
    return a.action === "apply" ? need("project", "library", "edit") : denied();
  },
  projectContext: a => a.editing === undefined ? view : need("project", "library"), selectGuidance: need("project", "edit", "library"),
  stylePrefs(a) {
    if (a.add !== undefined && !object(a.add)) denied();
    if (!writesStylePrefs(a)) return need("project", "library");
    return need("project", "library", "preferences");
  },
  transcriptRange: view, sourceFrames: view, sourceSearch: view,
  import: files, materialsImport: files, transcriptImport: files,
  replaceMedia(a) {
    if (a.dryRun !== undefined && typeof a.dryRun !== "boolean") denied();
    // A dry run still reads a file outside the project.
    return a.dryRun ? need("project", "files") : files;
  },
  cutout: denied, // May download a model and start a background job.
  firstCut(a, full) {
    if ((a.action === "plan" || (full && a.action === "status")) && !a.writeReport) return view;
    if (full && a.action === "prepare" && !a.writeReport) return edit;
    return a.action === "apply" ? edit : denied();
  },
  edit(a, full) { checkCommand(a.command, full); return edit; },
  history(a) {
    if (a.action !== undefined && a.direction !== undefined) denied();
    if (a.action === "status") return view;
    const direction = a.action ?? a.direction ?? "undo";
    return direction === "undo" || direction === "redo" ? edit : denied();
  },
  motion: files, motionSource: view, motionProject: need("workspace", "files"), motionRefresh: files,
  inspectFrame: view,
  agentPreview(a, full) {
    const library = a.graphic !== undefined || a.walkthrough !== undefined;
    if (!full && (library || a.graphicStyle !== undefined || a.story !== undefined)) denied();
    const extras: Right[] = library ? ["library"] : [];
    if (a.show === undefined) return need("project", ...extras); // planPreview defaults to frames and sound.
    if (!Array.isArray(a.show) || !a.show.length || a.show.length > 3 ||
        a.show.some(s => !["frames", "sound", "video"].includes(s))) denied();
    if (a.show.includes("video")) extras.push("export");
    return need("project", ...extras);
  },
  reviewPacket: edit, reviewImage: view, reviewResult: edit, reviewReport: edit,
  team: edit, focus: edit, takeover: denied,
  pageRead: view, pageWrite(a) { checkOps(a.ops, page); return edit; },
  partsRead: view, partsWrite(a) { checkOps(a.ops, ["update", "propose"]); return edit; },
  partPlace: edit,
  export: need("project", "export"), exportSubmit: need("project", "export"),
  exportList: need("jobs", "export"), exportJobStatus: need("job", "export"),
  exportRetry: need("job", "export"), exportCancel: need("job", "export"),
  publishRead: need("project", "publish"),
  publishWrite(a) {
    if (a.ops !== undefined) checkOps(a.ops, pack);
    if (a.stage === undefined && a.ops === undefined) denied();
    return Array.isArray(a.ops) && a.ops.some(o => o.op === "cover.add" && o.source !== undefined)
      ? need("project", "edit", "publish", "files") : need("project", "edit", "publish");
  },
  publishSend: post, publishReviewStatus: post, postRecord: need("project", "publish"),
  posts: need("project", "publish"),
  postManage(a) { return ["move", "edit", "cancel"].includes(id(a.action)) ? post : denied(); },
};

export function classifiedMethods() { return Object.keys(rules); }
export function includesProject(grant: Pick<AgentGrant, "projects" | "rules">, projectId: string) {
  return !!projectRole({role:"viewer", ...grant}, projectId);
}

export type JobOwner = { jobId: string; grantId: string; workspace: string; projectId: string };
export function ownsJob(grant: AgentGrant, job: JobOwner) {
  return grant.id === job.grantId && grant.workspace === job.workspace && includesProject(grant, job.projectId);
}

// A preflight decision, not authentication or authorization to disclose raw
// responses. Catalogue and job lists still require per-row filtering. Only
// the resolved target may be dispatched. Never fall back to the displayed video.
export function authorizeTool(grant: AgentGrant, context: {
  workspace: string; pinnedId?: string; job?: JobOwner;
}, name: string, args: unknown): { scope: Scope; projectId?: string } {
  if (!grant || !grant.id || !Number.isSafeInteger(grant.version) || grant.version < 1 ||
      !grant.workspace || context.workspace !== grant.workspace ||
      !isRole(grant.role) ||
      (grant.projects !== "workspace" && (!Array.isArray(grant.projects) || (!grant.projects.length && !grant.policyVersion && !canCreate(grant)))) ||
      typeof name !== "string" || !Object.hasOwn(TOOL_METHODS, name) || !object(args)) denied();
  const method = TOOL_METHODS[name];
  if (!Object.hasOwn(rules, method)) denied();
  const full = grant.role === "full";
  if (full && !permitsMethod(grant, method)) denied();
  const rule = full && ["show", "cutout", "takeover", "motionProject"].includes(method)
    ? edit : full && method === "libraryList" ? catalogue : rules[method];
  const { scope, rights } = typeof rule === "function" ? rule(args, full) : rule;
  for (const right of rights) {
    if (full) {
      if (right === "external" && !grant.posting) denied();
      if ((right === "library" || right === "preferences") && !grant.library) denied();
      continue;
    }
    if (right === "edit" ? grant.role !== "editor"
      : !Array.isArray(grant.extras) || !grant.extras.includes(right)) denied();
  }
  if (scope === "workspace" && grant.projects !== "workspace" && !(method === "create" && canCreate(grant))) denied();
  if (scope !== "project" && args.projectId !== undefined) denied();
  if (scope === "job") {
    const job = context.job;
    if (!job || job.jobId !== id(args.jobId) || !ownsJob(grant, job) || projectRole(grant,job.projectId) !== grant.role) denied();
    return { scope, projectId: job.projectId };
  }
  if (scope !== "project") return { scope };
  if (method === "open" && args.projectId !== undefined) denied();
  const target = method === "open" ? args.id : args.projectId === undefined ? context.pinnedId : args.projectId;
  // Changing access closes the agent's session, which forgets the open video. That is not a refusal.
  if (method !== "open" && args.projectId === undefined && !context.pinnedId) throw new ToolFailure("invalid_input", "No video is open in this session. Use editor_projects, then editor_open.");
  const projectId = id(target);
  if (method !== "open" && context.pinnedId && projectId !== context.pinnedId) denied();
  if (projectRole(grant, projectId) !== grant.role) denied();
  return { scope, projectId };
}
