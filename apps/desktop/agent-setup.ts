import { readFile } from "node:fs/promises";
import { atomic } from "../../packages/project-core/store";
import { validSetup } from "./agent-access";

// Only user-initiated handoffs are remembered. This file never controls access.
type Step = "approval" | "restart" | "ready";
export type SetupHint = { name: string; id: string; step: Step };
const installers = ["Claude Desktop", "Cursor", "VS Code"];

export class AgentSetup {
  private workspace = "";
  private hints: SetupHint[] = [];
  private writing = Promise.resolve();

  constructor(private file: string) {}

  async restore() {
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      if (typeof data?.workspace !== "string" || !Array.isArray(data.hints)) return;
      this.workspace = data.workspace;
      for (const row of data.hints.slice(0, 10)) {
        if (!validSetup(row?.id) || typeof row.name !== "string" || row.name.length > 40 ||
            this.hints.some(h => h.name === row.name)) continue;
        if (installers.includes(row.name) ? !["approval", "ready"].includes(row.step) : row.step !== "restart") continue;
        this.hints.push({ name: row.name, id: row.id, step: row.step });
      }
    } catch { /* A missing or damaged hint must never block startup. */ }
  }

  private save() {
    const data = { workspace: this.workspace, hints: this.hints };
    // Serialize updates when several clients discover tools together.
    this.writing = this.writing.then(() => atomic(this.file, data)).catch(() => {
      console.warn("Could not save agent setup progress");
    });
    return this.writing;
  }

  list(workspace: string) {
    return workspace === this.workspace ? this.hints : [];
  }

  begin(workspace: string, name: string, id: string) {
    const keep = this.list(workspace).filter(h => h.name !== name);
    this.workspace = workspace;
    this.hints = [...keep, { name, id, step: installers.includes(name) ? "approval" : "restart" }];
    return this.save();
  }

  dismiss(workspace: string, id: string) {
    if (!this.list(workspace).some(h => h.id === id)) return;
    this.hints = this.hints.filter(h => h.id !== id);
    return this.save();
  }

  // A matching tools/list is evidence of loading, never evidence of tool use.
  loaded(workspace: string, name: string, id: string) {
    const hint = this.list(workspace).find(h => h.name === name && h.id === id);
    if (!hint || hint.step === "ready") return;
    if (hint.step === "restart") return this.dismiss(workspace, id);
    this.hints = this.hints.map(h => h === hint ? { ...h, step: "ready" } : h);
    return this.save();
  }
}
