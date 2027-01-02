import { canCreate, isRole, projectRole, type ProjectRule, type AgentRole, type AccessOptions } from "../../packages/mcp/roles";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { fsyncSync, constants, promises as fs, fstatSync, ftruncateSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { atomic } from "../../packages/project-core/store";
import { pairFile, validSlot } from "../../packages/mcp/paired";
import { AgentLinks } from "./agent-links";
import { AgentGrants } from "./agent-grants";
import { agentName } from "./agent-access";

export type Approval = AccessOptions & {
  id: string; slot: string; name: string; role: AgentRole; projects: string[] | "workspace";
};
type Request = Pick<Approval, "id" | "name" | "slot">;
function validRules(row: AccessOptions, version: number) {
  if (version < 3) return row.createProjects === undefined && row.rules === undefined && row.policyVersion === undefined;
  if (row.createProjects !== undefined && typeof row.createProjects !== "boolean") return false;
  if (row.policyVersion !== undefined && (!Number.isSafeInteger(row.policyVersion) || row.policyVersion < 1)) return false;
  if (row.rules === undefined) return true;
  return Array.isArray(row.rules) && new Set(row.rules.map(r => r?.id)).size === row.rules.length &&
    row.rules.every(r => r && typeof r.id === "string" && !!r.id.trim() && (isRole(r.role) || r.role === "none"));
}
function validOptions(row: AccessOptions & { role: AgentRole }) {
  if (!isRole(row.role) || (row.createProjects && row.role !== "full")) return false;
  if (row.role !== "full") return !row.library && !row.folder && !row.posting;
  return (row.folder === undefined || (typeof row.folder === "string" && path.isAbsolute(row.folder))) &&
    [row.library, row.posting].every(value => value === undefined || typeof value === "boolean");
}
const invalid = () => new Error("Permissions changed. Reopen Agent connections.");
function validScope(projects: unknown): boolean {
  return projects === "workspace" || (Array.isArray(projects) && projects.length > 0 &&
    projects.every(p => typeof p === "string" && p.trim()));
}

// Commit the mode independently, before writing any grant. Losing or replacing
// the approvals directory must never restore the old shared bridge.
function file(connection: string, workspace: string, marker = false) {
  const key = createHash("sha256").update(workspace).digest("hex");
  return path.join(path.dirname(connection), marker ? "agent-modes" : "agent-permissions", key + ".json");
}
export async function approvals(connection: string, workspace: string): Promise<Approval[] | null> {
  let raw;
  try { raw = await fs.readFile(file(connection, workspace), "utf8"); }
  catch (e: any) {
    if (e.code !== "ENOENT") throw e;
    try { await fs.lstat(file(connection, workspace, true)); }
    catch (error: any) { if (error.code === "ENOENT") return null; throw error; }
    return [];
  }
  return decode(raw);
}
function decode(raw: string): Approval[] {
  // A crash during an in-place save can leave an incomplete document.
  // Stay restricted and allow fresh approvals without recovering old rows.
  let data;
  try { data = JSON.parse(raw); }
  catch { return []; }
  if (![1, 2, 3].includes(data?.version) || !Array.isArray(data.rows) ||
      data.rows.some((r: Approval) => !r || !validSlot(r.slot) || !validSlot(r.id) ||
        typeof r.name !== "string" || (!validScope(r.projects) && !(data.version === 3 && r.policyVersion && Array.isArray(r.projects) && !r.projects.length)) ||
        !validRules(r, data.version) || !validOptions(r) || (r.role === "full" && data.version === 1)) ||
      new Set(data.rows.map((r: Approval) => r.id)).size !== data.rows.length ||
      new Set(data.rows.map((r: Approval) => r.slot)).size !== data.rows.length) throw invalid();
  return data.rows;
}
export async function migrate(connection: string, workspace: string) {
  if (!workspace || await approvals(connection, workspace) !== null) throw invalid();
  await atomic(file(connection, workspace, true), { restricted: true });
  await atomic(file(connection, workspace), { version: 1, rows: [] });
}

// The only persistent data is the user's selection. Rotate all bearer values on
// every enable. Only the local connector reads its owner-only session file.
export class Pairings {
  readonly grants: AgentGrants;
  readonly links: AgentLinks;
  // Stable only for this running bridge. A repaired credential for the same
  // approval must keep its session pins, stop state and helper membership.
  readonly sessionScope = randomUUID();
  readonly enrollment = randomBytes(32).toString("hex");
  readonly pending = new Map<string, Request>();
  private active = new Map<string, string>();
  private closed = false;
  private changing = false;
  constructor(readonly connection: string, readonly workspace: string, private saved: Approval[],
              private readonly onRevoke?: (id: string, projectId?: string, keepPin?: boolean) => void, notify = () => {}) {
    this.links = new AgentLinks(connection,workspace,notify);
    this.grants = new AgentGrants(workspace, id => this.lookup(id));
  }
  private revoke(slot: string) {
    for (const [key, activeSlot] of this.active) if (activeSlot === slot) {
      this.grants.revoke(key);
      this.active.delete(key);
    }
  }

  // Commit guards are synchronous. A live bridge may shrink its approvals
  // from disk, but only an explicit approval can add authority or issue a key.
  reconcile() {
    if (!this.saved.length || this.closed) return this.saved;
    let disk: Approval[];
    try { disk = decode(readFileSync(file(this.connection, this.workspace), "utf8")); }
    catch { disk = []; }
    const kept = this.saved.filter(row => disk.some(r => r.slot === row.slot && r.id === row.id &&
      r.role === row.role && r.name === row.name && r.folder === row.folder &&
      r.policyVersion === row.policyVersion && r.createProjects === row.createProjects &&
      JSON.stringify(r.rules) === JSON.stringify(row.rules) &&
      r.posting === row.posting && r.library === row.library && JSON.stringify(r.projects) === JSON.stringify(row.projects)));
    if (kept.length !== this.saved.length) {
      const lost = this.saved.filter(row => !kept.includes(row));
      this.saved = kept;
      for (const row of lost) {
        this.revoke(row.slot);
        // The verifier is already gone even if the local file is unreachable.
        try { rmSync(pairFile(this.connection, row.slot), { force: true }); } catch {}
        this.onRevoke?.(row.id);
      }
    }
    return this.saved;
  }
  private async provision(row: Approval) {
    if (this.closed || !this.saved.includes(row)) throw invalid();
    const { id, token } = this.grants.issue(row.projects, row.role, [], row);
    this.active.set(id, row.slot);
    try {
      await atomic(pairFile(this.connection, row.slot), { token, epoch: this.enrollment });
    } catch (error) {
      this.active.delete(id);
      this.grants.revoke(id);
      throw error;
    }
    if (this.closed || !this.reconcile().includes(row)) {
      await fs.rm(pairFile(this.connection, row.slot), { force: true });
      throw invalid();
    }
  }
  async restore() {
    for (const row of this.reconcile()) await this.provision(row);
  }
  lookup(grantId: string) {
    const slot = this.active.get(grantId);
    const row = this.reconcile().find(r => r.slot === slot);
    if (!row) throw invalid();
    return row;
  }
  request(slot: string, name: string) {
    if (this.closed || !validSlot(slot) || this.reconcile().some(r => r.slot === slot) ||
        this.pending.has(slot) || this.pending.size >= 32) return false;
    this.pending.set(slot, { id: randomUUID(), slot,
      name: slot === "desktop" ? "Claude Desktop" : slot === "cli" ? "Command-line agent" : agentName(name) });
    return true;
  }
  private async save(prior: Approval[], rows: Approval[], committed?: () => void) {
    const target = file(this.connection, this.workspace);
    const data = { version: rows.some(r => r.policyVersion) ? 3 : 2, rows };
    if (!prior.length) {
      // Creating a file is safe only when no prior permissions carry over.
      await atomic(target, data);
      return;
    }

    // A rename could recreate a deleted file after the final check. Pin the
    // existing file instead. An unlink then discards the write along with it.
    const handle = await fs.open(target, constants.O_WRONLY | constants.O_NOFOLLOW);
    try {
      const opened = fstatSync(handle.fd, { bigint: true });
      const sameFile = () => {
        const live = lstatSync(target, { bigint: true });
        return live.isFile() && live.nlink === 1n && live.dev === opened.dev && live.ino === opened.ino;
      };
      const json = JSON.stringify(data, null, 2);
      if (this.closed || !sameFile() || this.reconcile() !== prior) throw invalid();
      // Keep the small local write in one turn so no bridge call observes a
      // half-written document. An interrupted write must never retain a tail
      // from a previous decision.
      ftruncateSync(handle.fd, 0);
      writeFileSync(handle.fd, json);
      fsyncSync(handle.fd);
      if (!sameFile() || readFileSync(target, "utf8") !== json) throw invalid();
      committed?.();
    } finally {
      await handle.close();
    }
  }
  private creations = Promise.resolve();
  // Serialize creates on this bridge. The reservation is written before the project
  // file. A crash may leave an owner-only project, never a grant for an input ID.
  create<T extends { id: string }>(approvalId: string, requestId: string | undefined, name: string,
      make: (reserve?: (id: string, digest: string) => Promise<void>) => Promise<T>,
      load: (id: string, pending?: string) => Promise<T>, check: () => void, folderId?: string) {
    const operation = this.creations.then(async () => {
      const current = () => {
        check();
        const row = this.reconcile().find(r => r.id === approvalId);
        if (!row || !canCreate(row)) throw invalid();
        return row;
      };
      const row = current();
      const key = createHash("sha256").update(JSON.stringify([this.workspace, approvalId, requestId])).digest("hex");
      const receipt = path.join(path.dirname(this.connection), "agent-creates", key + ".json");
      const version = row.policyVersion ?? 0;
      let prior;
      if (requestId) {
        try { prior = JSON.parse(await fs.readFile(receipt, "utf8")); }
        catch (e: any) { if (e.code !== "ENOENT") throw invalid(); }
      }
      if (prior !== undefined && (!prior || prior.name !== name || prior.folderId !== folderId || !validSlot(prior.id) ||
          !Number.isSafeInteger(prior.version) || (prior.pending !== undefined &&
            (typeof prior.pending !== "string" || !/^[a-f0-9]{64}$/.test(prior.pending))))) throw invalid();
      if (prior && projectRole(row,prior.id) !== "full" &&
          (prior.version !== version || row.rules?.some(rule => rule.id === prior.id))) throw invalid();
      current();
      const video = prior ? await load(prior.id, prior.pending) : await make(requestId ? async (id, pending) => {
        await atomic(receipt, { name, id, version, pending, folderId }, () => { current(); });
      } : undefined);
      if (!video || (prior && video.id !== prior.id)) throw invalid();
      if (requestId && (!prior || prior.pending))
        await atomic(receipt, { name, id: video.id, version, folderId }, () => { current(); });
      const live = current();
      if (projectRole(live, video.id) !== "full") {
        if (live !== row || (prior && prior.version !== version) || live.rules?.some(r => r.id === video.id)) throw invalid();
        await this.share(approvalId, version, video.id, "full", true);
      }
      if (projectRole(current(), video.id) !== "full") throw invalid();
      return video;
    });
    this.creations = operation.then(() => {}, () => {});
    return operation;
  }
  // Project-only changes preserve the connection and other projects' jobs.
  // Replace the policy synchronously at the same commit point as its disk record.
  async share(id: string, version: number, projectId: string, role: ProjectRule["role"] | "default", created = false) {
    if (this.closed || this.changing || !projectId || !(isRole(role) || role === "none" || role === "default")) throw invalid();
    const prior = this.reconcile();
    const row = prior.find(r => r.id === id);
    if (!row || (row.policyVersion ?? 0) !== version || (created && !canCreate(row))) throw invalid();
    const rules = (row.rules ?? []).filter(r => r.id !== projectId);
    if (role !== "default") rules.push({ id: projectId, role, ...(created ? { created } : {}) });
    const next = { ...row, rules, policyVersion: version + 1 };
    const rows = prior.map(r => r === row ? next : r);
    this.changing = true;
    try {
      await this.save(prior, rows, () => {
        this.saved = rows;
        this.links.projectChanged(next, projectId);
        if (projectRole(row, projectId) && projectRole(row, projectId) !== projectRole(next, projectId))
          this.onRevoke?.(id, projectId, !!projectRole(next, projectId));
      });
    } catch {
      this.reconcile();
      throw invalid();
    } finally { this.changing = false; }
    // Signal this setup even on platforms where a read-only credential
    // handle cannot change timestamps. Never rewrite or recreate its key.
    await atomic(pairFile(this.connection, row.slot) + ".tools", randomUUID()).catch(() => {});
  }
  // Owner action only. Keep a working credential, the approval identity,
  // project exceptions and receipts. Never grant by display name.
  async reconnect(id: string, slot: string) {
    const row = this.reconcile().find(r => r.id === id && r.slot === slot);
    if (!row || this.closed || this.changing) throw invalid();
    this.changing = true;
    try {
      const target = pairFile(this.connection, slot);
      let valid = false;
      try {
        const stat = await fs.lstat(target);
        if (stat.isFile() && stat.size < 4096) {
          const saved = JSON.parse(await fs.readFile(target, "utf8"));
          valid = saved.epoch === this.enrollment &&
            this.active.get(this.grants.authenticate("Bearer " + saved.token).id) === slot;
        }
      } catch { /* A missing or invalid local session needs a fresh credential. */ }
      if (this.closed || !this.reconcile().includes(row)) throw invalid();
      if (!valid) {
        this.revoke(slot);
        await this.provision(row);
      }
      await atomic(target + ".tools", randomUUID());
      if (this.closed || !this.reconcile().includes(row)) throw invalid();
    } finally { this.changing = false; }
  }
  async change(id: string, choice?: Pick<Approval, "role" | "projects"> & AccessOptions) {
    if (this.closed || this.changing) throw invalid();
    const prior = this.reconcile();
    const current = [...prior, ...this.pending.values()].find(r => r.id === id);
    if (!current) throw invalid();
    if (choice) {
      const empty = Array.isArray(choice.projects) && choice.projects.length === 0;
      const limited = choice.role === "viewer" && choice.policyVersion === 1;
      if (!validOptions(choice) || !validRules(choice, 3) ||
          (!validScope(choice.projects) && !(empty && (limited || choice.createProjects || choice.rules?.length)))) throw invalid();
    }
    this.changing = true;
    try {
      const rows = prior.filter(r => r.slot !== current.slot);
      const next = choice && { name: current.name, slot: current.slot, id: randomUUID(), role: choice.role, projects: choice.projects,
        ...(choice.policyVersion || choice.createProjects !== undefined || choice.rules ? { policyVersion: 1, rules: choice.rules, createProjects: choice.createProjects } : {}),
        ...(choice.role === "full" ? { library: choice.library, posting: choice.posting, folder: choice.folder } : {}) };
      if (next) rows.push(next);
      this.revoke(current.slot);
      // Shut down work owned by the old approval even if saving or handing
      // the replacement session to the connector fails.
      if ("role" in current) this.onRevoke?.(current.id);
      try { await this.save(prior, rows); }
      catch {
        this.reconcile();
        throw invalid();
      }
      this.saved = rows;
      this.pending.delete(current.slot);
      if (this.closed) throw invalid();
      if (next) await this.provision(next);
      else await fs.rm(pairFile(this.connection, current.slot), { force: true });
    } finally { this.changing = false; }
  }
  close() {
    this.closed = true;
    this.grants.close();
    this.active.clear();
    this.pending.clear();
  }
}
