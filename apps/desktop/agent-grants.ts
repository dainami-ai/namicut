import { resolvedAccess, type ToolAccess, isRole, permitsMethod, type AccessOptions } from "../../packages/mcp/roles";
import { TOOL_METHODS } from "../../packages/mcp/tools";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { ToolFailure } from "../../packages/mcp/failures";
import { scopedTools } from "../../packages/mcp/paired";
import { includesProject, authorizeTool, type AgentGrant, type JobOwner } from "../../packages/mcp/permissions";
import { validateRequest } from "./agent-discovery";

const validator = new AjvJsonSchemaValidator();
// Validate the complete paired catalogue. authorizeTool restricts per-role fields before validation.
const catalogue = scopedTools({ role: "full", projects: "workspace", library: true, posting: true });
const schemas = new Map(catalogue.map(t => [t.name, () => validator.getValidator(t.inputSchema)]));
const checks = new Map<string, ReturnType<typeof validator.getValidator>>();
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function denied(): never {
  throw new ToolFailure("denied", "This connection cannot perform that action.");
}

// One instance per enabled workspace. Desktop approval is required BEFORE
// issue. No fallback to the shared token, session labels or setup IDs.
// Keep only a verifier in memory. The connector receives the raw value once.
export class AgentGrants {
  private readonly active = new Map<string, AgentGrant>();
  private closed = false;
  constructor(private readonly workspace: string, private readonly policy?: (id: string) => ToolAccess) {}

  issue(projects: AgentGrant["projects"], role: AgentGrant["role"] = "viewer", extras: AgentGrant["extras"] = [], options: AccessOptions = {}) {
    if (this.closed || !this.workspace || !isRole(role) ||
        (projects !== "workspace" && (!Array.isArray(projects) || (!projects.length && !options.policyVersion && !options.createProjects) ||
          projects.some(p => typeof p !== "string" || !p.trim()))) || !Array.isArray(extras)) denied();
    const grant: AgentGrant = Object.freeze({
      id: randomUUID(), version: 1, workspace: this.workspace, role,
      projects: projects === "workspace" ? projects : Object.freeze([...new Set(projects)]),
      createProjects: options.createProjects, rules: options.rules, policyVersion: options.policyVersion,
      library: role === "full" && !!options.library, posting: role === "full" && !!options.posting,
      extras: Object.freeze([...new Set(extras)]),
    });
    const token = randomBytes(32).toString("hex");
    this.active.set(digest(token), grant);
    return { id: grant.id, token };
  }

  setRole(id: string, role: AgentGrant["role"]) {
    if (!isRole(role)) denied();
    for (const [key, grant] of this.active) {
      if (grant.id !== id) continue;
      if (grant.role !== role)
        this.active.set(key, Object.freeze({ ...grant, role, version: grant.version + 1 }));
      return;
    }
    denied();
  }

  revoke(id: string) {
    for (const [key, grant] of this.active) if (grant.id === id) this.active.delete(key);
  }

  close() {
    this.closed = true;
    this.active.clear();
  }

  authenticate(authorization: string) {
    if (typeof authorization !== "string" || !/^Bearer [0-9a-f]{64}$/.test(authorization)) denied();
    return this.active.get(digest(authorization.slice(7))) ?? denied();
  }

  // The caller supplies the current workspace and pin from the editor. Job
  // ownership must be looked up privately, never supplied by the remote client.
  authorize(authorization: string, context: { workspace: string; pinnedId?: string; job?: JobOwner },
            name: string, args: unknown) {
    const base = this.authenticate(authorization);
    const policy = this.policy?.(base.id);
    const input = args as {id?: string; projectId?: string} | null;
    const isJob = ["exportRetry","exportCancel","exportJobStatus"].includes(TOOL_METHODS[name]);
    const project = isJob ? context.job?.projectId : name === "editor_open" ? input?.id : input?.projectId ?? context.pinnedId;
    const resolve = (access?: ToolAccess) => {
      const scoped = access ? { ...base, role:access.role, projects:access.projects, rules:access.rules,
        policyVersion:access.policyVersion, createProjects:access.createProjects } : base;
      return resolvedAccess(scoped, name === "editor_create" || name === "editor_organize" || name === "editor_export_list" ? undefined : project);
    };
    const grant = resolve(policy);
    if (!permitsMethod(grant, TOOL_METHODS[name])) denied();
    const target = authorizeTool(grant, context, name, args);
    // Restricted callers must use the current shape, even with cached MCP tools.
    const check = checks.get(name) ?? schemas.get(name)?.();
    if (!check) denied();
    checks.set(name, check);
    // Access was decided above. A wrong field is a mistake to correct, not a missing permission.
    const checked = check(args);
    if (!checked.valid) throw new ToolFailure("invalid_input", "Check the input for " + name + ". " + checked.errorMessage);
    validateRequest(name, args);
    const assertCurrent = () => {
      if (this.authenticate(authorization) !== base || context.workspace !== grant.workspace) denied();
      const live = this.policy?.(base.id);
      if (policy !== live) {
        if (target.scope === "workspace" && name === "editor_create" && permitsMethod(resolve(live), "create")) return;
        if (!target.projectId || !live || resolve(live).role !== grant.role ||
            !includesProject(live, target.projectId)) denied();
      }
    };
    // Call before commits and external effects and again before returning
    // any response, including a cache hit or a failure with private details.
    return { grant, target, assertCurrent };
  }
}
