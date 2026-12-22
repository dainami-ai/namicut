import { randomBytes, randomUUID, createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "../../packages/project-core/store";
import { pairFile, validSlot } from "../../packages/mcp/paired";
import { AgentGrants } from "./agent-grants";
import { agentName } from "./agent-access";

export type Approval = {
  id: string; slot: string; name: string; role: "viewer" | "editor"; projects: string[] | "workspace";
};
type Request = Pick<Approval, "id" | "name" | "slot">;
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
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.rows) ||
      data.rows.some((r: Approval) => !r || !validSlot(r.slot) || !validSlot(r.id) ||
        typeof r.name !== "string" || !validScope(r.projects) || !["viewer", "editor"].includes(r.role)) ||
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
  constructor(readonly connection: string, readonly workspace: string, public rows: Approval[]) {
    this.grants = new AgentGrants(workspace);
  }
  private async provision(row: Approval) {
    if (this.closed) throw invalid();
    const { id, token } = this.grants.issue(row.projects, row.role);
    this.active.set(id, row.slot);
    await atomic(pairFile(this.connection, row.slot), { token, epoch: this.enrollment });
    if (this.closed) throw invalid();
  }
  async restore() {
    for (const row of this.rows) await this.provision(row);
  }
  lookup(grantId: string) {
    const slot = this.active.get(grantId);
    const row = this.rows.find(r => r.slot === slot);
    if (!row) throw invalid();
    return row;
  }
  request(slot: string, name: string) {
    if (this.closed || !validSlot(slot) || this.rows.some(r => r.slot === slot) ||
        this.pending.has(slot) || this.pending.size >= 32) return false;
    this.pending.set(slot, { id: randomUUID(), slot,
      name: slot === "desktop" ? "Claude Desktop" : slot === "cli" ? "Command-line agent" : agentName(name) });
    return true;
  }
  async change(id: string, choice?: Pick<Approval, "role" | "projects">) {
    if (this.closed || this.changing) throw invalid();
    const current = [...this.rows, ...this.pending.values()].find(r => r.id === id);
    if (!current || (choice && (!validScope(choice.projects) || !["viewer","editor"].includes(choice.role)))) throw invalid();
    this.changing = true;
    try {
      const rows = this.rows.filter(r => r.slot !== current.slot);
      const next = choice && { ...current, id: randomUUID(), role: choice.role, projects: choice.projects };
      if (next) rows.push(next);
      for (const [key, slot] of this.active) if (slot === current.slot) {
        this.grants.revoke(key);
        this.active.delete(key);
      }
      await atomic(file(this.connection, this.workspace), { version: 1, rows });
      this.rows = rows;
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
