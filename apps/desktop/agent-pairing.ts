import { isRole, type AgentRole, type AccessOptions } from "../../packages/mcp/roles";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { constants, promises as fs, fstatSync, ftruncateSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { atomic } from "../../packages/project-core/store";
import { pairFile, validSlot } from "../../packages/mcp/paired";
import { AgentGrants } from "./agent-grants";
import { agentName } from "./agent-access";

export type Approval = AccessOptions & {
  id: string; slot: string; name: string; role: AgentRole; projects: string[] | "workspace";
};
type Request = Pick<Approval, "id" | "name" | "slot">;
function validOptions(row: AccessOptions & { role: AgentRole }) {
  if (!isRole(row.role)) return false;
  if (row.role !== "full") return !row.library && !row.folder && !row.posting;
  return (row.folder === undefined || (typeof row.folder === "string" && path.isAbsolute(row.folder))) &&
    [row.library, row.posting].every(value => value === undefined || typeof value === "boolean");
}
const invalid = () => new Error("Permissions changed. Reopen Agent connections.");
function validScope(projects: unknown): projects is Approval["projects"] {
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
  if (![1, 2].includes(data?.version) || !Array.isArray(data.rows) ||
      data.rows.some((r: Approval) => !r || !validSlot(r.slot) || !validSlot(r.id) ||
        typeof r.name !== "string" || !validScope(r.projects) || !validOptions(r) || (r.role === "full" && data.version !== 2)) ||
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
  readonly enrollment = randomBytes(32).toString("hex");
  readonly pending = new Map<string, Request>();
  private active = new Map<string, string>();
  private closed = false;
  private changing = false;
  constructor(readonly connection: string, readonly workspace: string, private saved: Approval[],
              private readonly onRevoke?: (id: string) => void) {
    this.grants = new AgentGrants(workspace);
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
  private async save(prior: Approval[], rows: Approval[]) {
    const target = file(this.connection, this.workspace);
    const data = { version: 2, rows };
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
      await handle.sync();
      if (!sameFile() || readFileSync(target, "utf8") !== json) throw invalid();
    } finally {
      await handle.close();
    }
  }
  async change(id: string, choice?: Pick<Approval, "role" | "projects"> & AccessOptions) {
    if (this.closed || this.changing) throw invalid();
    const prior = this.reconcile();
    const current = [...prior, ...this.pending.values()].find(r => r.id === id);
    if (!current || (choice && (!validScope(choice.projects) || !validOptions(choice)))) throw invalid();
    this.changing = true;
    try {
      const rows = prior.filter(r => r.slot !== current.slot);
      const next = choice && { name: current.name, slot: current.slot, id: randomUUID(), role: choice.role, projects: choice.projects,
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
