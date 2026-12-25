import { projectRole, canCreate, isRole, permitsMethod, type ToolAccess } from "./roles";
import type { BatchableCommand, Command } from "../project-core/index";
import { TOOL_METHODS } from "./tools";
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
  "gradeApply", "gradeRemove", "gradeSave", "speedRamp", "audioApply",
  "background", "lookSave", "lookApply", "layoutBackgroundReset", "layoutStyle", "layoutApplyAll",
  "zoomApplyAll", "screenLook", "separateAudio", "link", "overlayTrack", "comment", "resolve",
  "scene", "moveScene", "sceneRemove", "useTake", "takeRename", "takeArchive", "moveTake", "takeEditReset",
] satisfies Command["type"][]);
const preparedEdit = new Set<string>(["demoApply", "pictureFix", "gradeMatch", "trackMask", "cutTransition", "subjectBackground", "zoomAuto"]);
export function editCommands(full: boolean) {
  return { single: [...single, ...(full ? [...productionSingle, ...preparedEdit] : [])], batchable: [...batch, ...(full ? productionBatch : [])] };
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
  if (full && !nested && preparedEdit.has(type) && !("commands" in value)) return;
  const allowed = batch.has(type) || (!nested && single.has(type)) ||
    (full && (productionBatch.has(type) || (!nested && productionSingle.has(type))));
  if ("commands" in value || !allowed) denied();
}

const page = ["add", "update", "move", "remove", "madeFor"];
const pack = [...page, "video", "cover.pick", "cover.remove", "cover.add",
  "title.set", "title.remove", "app.set", "app.remove", "app.copy", "for"];
function checkOps(ops: unknown, allowed: string[]) {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) denied();
  for (const op of ops) if (!object(op) || !allowed.includes(id(op.op))) denied();
}

const rules: Record<string, Rule> = {
  discover: catalogue, guide: catalogue, projects: catalogue, open: view,
  agentTranscription: (_, full) => full ? edit : denied(),
  processAudio: (_, full) => full ? edit : denied(),
  reference: (_, full) => full ? view : denied(),
  quality: (_, full) => full ? view : denied(),
  visualCheck: (_, full) => full ? view : denied(),
  create: need("workspace", "edit"),
  state: (a, full) => full || (a.detail === undefined && a.demo === undefined) ? view : denied(), pointer: view, show: denied, showBeside: denied,
  libraryList: need("workspace", "library"), libraryItem: need("workspace", "library"),
  projectContext: view, selectGuidance: need("project", "edit", "library"),
  stylePrefs(a) {
    if (a.add === undefined) return need("project", "library");
    if (!object(a.add)) denied();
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
  firstCut(a) {
    if (a.action === "plan" && !a.writeReport) return view;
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
  agentPreview(a) {
    if (a.show === undefined) return view; // planPreview defaults to frames and sound.
    if (!Array.isArray(a.show) || !a.show.length || a.show.length > 3 ||
        a.show.some(s => !["frames", "sound", "video"].includes(s))) denied();
    return a.show.includes("video") ? need("project", "export") : view;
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
  const rule = full && ["show", "showBeside", "cutout", "takeover", "motionProject"].includes(method)
    ? edit : full && ["libraryList", "libraryItem"].includes(method) ? catalogue : rules[method];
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
    if (!job || job.jobId !== id(args.jobId) || !ownsJob(grant, job)) denied();
    return { scope, projectId: job.projectId };
  }
  if (scope !== "project") return { scope };
  if (method === "open" && args.projectId !== undefined) denied();
  const target = method === "open" ? args.id : args.projectId === undefined ? context.pinnedId : args.projectId;
  const projectId = id(target);
  if (method !== "open" && context.pinnedId && projectId !== context.pinnedId) denied();
  if (!includesProject(grant, projectId)) denied();
  return { scope, projectId };
}
