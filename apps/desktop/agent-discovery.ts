import { createHash } from "node:crypto";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { capabilities, CONTRACT_VERSION, describeTool } from "../../packages/mcp/contract";
import { GUIDE_TOPICS } from "../../packages/mcp/topics";
import { ToolFailure } from "../../packages/mcp/failures";
import { timelineTranscript, type Project } from "../../packages/project-core/index";
import type { Pointer } from "./pointer";

const validator = new AjvJsonSchemaValidator();
// Validate against the advertised schema at the desktop boundary, including
// requests from older connectors. Leave other legacy dispatchers unchanged.
const checks = new Map(["editor_discover", "editor_guide", "editor_transcript_range", "editor_first_cut", "editor_frame", "editor_preview", "editor_reference"]
  .map(name => [name, validator.getValidator(describeTool(name).inputSchema)]));
for (const name of ["editor_show", "editor_show_styles", "editor_library_edit", "editor_library_manage", "editor_library_add"]) checks.set(name, validator.getValidator(describeTool(name).inputSchema));
/** Accept cached calls only at dispatch. Discovery and new connectors expose no window controls. */
export function normalizeReveal(name: string, args: any) {
  if (name === "editor_show_beside") {
    if (args && Object.hasOwn(args, "tab")) throw new ToolFailure("invalid_input", "Use editor_show to choose a tab.");
    name = "editor_show";
  }
  if (name === "editor_show_styles" && args && !Array.isArray(args) && typeof args.beside === "boolean") {
    const { beside, ...options } = args;
    args = options;
  }
  return { name, args };
}

export function validateRequest(name: string, args: any) {
  const invalid = (message: string) => { throw new ToolFailure("invalid_input", message); };
  if (!args || typeof args !== "object" || Array.isArray(args)) invalid("Send a JSON object.");
  if (name === "editor_create" && ["width", "height", "fps", "canvas"].some(k => Object.hasOwn(args, k)))
    invalid('Create with {name}, then use editor_edit with the returned revision and command {type:"canvas",value:{width,height,fps}}.');
  if (["editor_edit", "editor_import", "editor_quality"].includes(name) &&
      (!Number.isSafeInteger(args.revision) || args.revision < 0))
    invalid("Pass the current integer revision from editor_state, including 0 on a new project.");
  const check = checks.get(name)?.(args);
  if (check && !check.valid) invalid(check.errorMessage);
  if (args.requestId !== undefined && (typeof args.requestId !== "string" || !args.requestId.trim() || args.requestId.length > 120))
    invalid("Use a nonempty requestId of at most 120 characters.");
  if (name === "editor_reference") {
    if (args.mode !== undefined) {
      if (!args.assetId || ["saved", "compareAssetId", "exportId", "compareStart", "compareEnd"].some(k => args[k] !== undefined))
        invalid("Choose a single video asset for a style or scene study.");
    } else if (args.revision === undefined || args.crop !== undefined || args.fps !== undefined) {
      invalid("Supply the current revision. Only style and scene studies accept crop or fps.");
    }
  }
  if (name === "editor_first_cut") {
    if (args.action === "apply" && args.revision === undefined) invalid("Read the revision before applying a first cut.");
    for (const span of [...(args.options?.preserve ?? []), ...(args.options?.keeps ?? []), ...(args.options?.overrides ?? [])])
      if (span.endUs <= span.startUs) invalid("Each source range must end after it starts.");
  }
  if ((name === "editor_preview" || name === "editor_transcript_range") && args.end <= args.start)
    invalid("End must be after start in timeline microseconds.");
  if (name === "editor_preview" && args.end - args.start > 60_000_000) invalid("Preview up to 60 seconds at a time.");
  if (name === "editor_transcript_range" && args.offset && args.revision === undefined)
    invalid("Pass the returned revision when continuing a transcript.");
}

export function discover(editorVersion: string, connectorVersion: string | null, pinnedId: string, shownId: string,
  project?: Project, pointer?: Pointer) {
  const selected = pointer && project && pointer.projectId === project.id ? pointer : undefined;
  const trim = (ids?: string[]) => ids?.slice(0, 20);
  return {
    contractVersion: CONTRACT_VERSION, editorVersion, connectorVersion,
    ...(connectorVersion && editorVersion !== connectorVersion ? { warning: "Versions differ. Use only tools listed by both editor and connector." } : {}),
    access: { mode: "shared", scope: "workspace", read: true, edit: true, posting: "subject to posting settings" },
    target: project ? { id: project.id, name: project.name, revision: project.revision, pinned: !!pinnedId } : null,
    shownId: shownId || null,
    selection: selected ? {
      clipIds: selected.parts.clips ? trim(selected.clipIds) : undefined,
      wordKeys: selected.parts.words ? trim(selected.wordKeys) : undefined,
      noteIds: selected.parts.notes ? trim(selected.noteIds) : undefined,
    } : null,
    timeUnit: "microseconds", capabilities: capabilities(true), topics: GUIDE_TOPICS,
    next: project ? "Confirm the target before editing. Pass its ID explicitly or pin with editor_open." :
      "Use editor_projects, then editor_open. Create a project only if requested.",
  };
}

export function transcriptRange(project: Project, args: { start: number; end: number; revision?: number; limit?: number; offset?: number }) {
  if (args.revision !== undefined && args.revision !== project.revision)
    throw new ToolFailure("changed", "Transcript revision changed. Start again with the current revision.");
  const { start, end, offset = 0, limit = 100 } = args;
  const assets = new Set(project.clips.filter(c => c.start < end && c.start + c.duration > start).flatMap(c => c.assetId ? [c.assetId] : []));
  const matching = timelineTranscript(project, [...assets]).filter(word => word.end > start && word.start < end);
  const words = matching.slice(offset, offset + limit).map(({ key, text, start, end, timingUncertain }) =>
    ({ key, text, start, end, timingUncertain }));
  return { projectId: project.id, revision: project.revision, start, end, words,
    nextOffset: offset + words.length < matching.length ? offset + words.length : null };
}

// Session and setup IDs separate callers within the already authorized bridge.
// Neither one establishes access. Never persist request contents in a cache key.
export function requestIdentity(caller: string[], projectId: string, name: string, args: Record<string, unknown>) {
  const { requestId, projectId: _target, ...payload } = args;
  const canonical = JSON.stringify([name, payload], (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return {
    key: JSON.stringify([caller, projectId, requestId]),
    signature: createHash("sha256").update(canonical).digest("hex"),
  };
}
