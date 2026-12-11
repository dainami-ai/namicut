import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "./store";
import type { SessionChange } from "./store";
import { RECEIPT_LIMIT, changeSummary, type ChangeOwner, type Receipt, type Touches } from "./change-touch";

/**
 * One line in a project's change list: who changed what, and whether it was undone.
 * `revision`, `at`, `author`, `summary` and `undone` are what older builds read; the rest is the receipt.
 */
export type ChangeEntry = {
  revision: number;
  at: string;
  author: { kind: "user" | "agent"; client?: string };
  summary: string;
  undone?: boolean;
  /** Receipt id, e.g. "c_7f3a09b2c1"; its before/after is in `.namicut/changes/<id>.json`. */
  id?: string;
  owner?: ChangeOwner;
  touches?: Touches;
};

const LIMIT = RECEIPT_LIMIT;
/** Kept beside the project file; the project format itself is unchanged. */
export const changeLogFile = (directory: string) =>
  path.join(directory, ".namicut", "changes.json");
/** The saved before/after of only the objects one change touched. */
export const changeValuesFile = (directory: string, id: string) =>
  path.join(directory, ".namicut", "changes", `${id}.json`);

/** The sentence shown for a change: the agent's own summary, else a plain default. */
export const describe = (change: SessionChange) => changeSummary(change);

export async function readChanges(directory: string): Promise<ChangeEntry[]> {
  try {
    const value = JSON.parse(await fs.readFile(changeLogFile(directory), "utf8"));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export async function readChangeValues(directory: string, id: string) {
  if (!/^c_[a-f0-9]{6,32}$/.test(id)) throw new Error("Unknown change");
  return JSON.parse(await fs.readFile(changeValuesFile(directory, id), "utf8"));
}

/** Receipts from a saved change list, for a project reopened at `revision`. */
export function savedReceipts(entries: ChangeEntry[], revision: number): Receipt[] {
  return entries
    .filter((e) => e.id && e.touches && !e.undone && e.revision <= revision)
    .map((e) => ({
      id: e.id!, revision: e.revision, kind: "commit" as const, at: e.at, summary: e.summary, touches: e.touches!,
      owner: e.owner ?? (e.author.kind === "agent" ? { kind: "agent" as const, client: e.author.client || "Agent" } : { kind: "user" as const }),
    }))
    .slice(-LIMIT);
}

/**
 * Records a commit, undo or redo. Undo marks the newest live entry undone and redo restores
 * the most recently undone one, matching the shared undo history. Callers serialise per project.
 */
export async function recordChange(directory: string, change: SessionChange, at = new Date()) {
  const entries = await readChanges(directory);
  let dropped: ChangeEntry[] = [];
  if (change.kind === "undo") {
    const live = entries.findLast((e) => !e.undone);
    if (!live) return entries;
    live.undone = true;
  } else if (change.kind === "redo") {
    const undone = entries.find((e) => e.undone);
    if (!undone) return entries;
    delete undone.undone;
  } else {
    // A new edit after undo makes the undone entries unreachable, as in the undo history.
    const kept = entries.filter((e) => !e.undone);
    dropped = entries.filter((e) => e.undone);
    const r = change.receipt;
    kept.push({
      revision: change.revision,
      at: r?.at ?? at.toISOString(),
      author: change.meta?.author.kind === "agent"
        ? { kind: "agent", client: change.meta.author.client || "Agent" }
        : { kind: "user" },
      summary: r?.summary ?? describe(change),
      ...(r ? { id: r.id, owner: r.owner, touches: r.touches } : {}),
    });
    dropped.push(...kept.slice(0, Math.max(0, kept.length - LIMIT)));
    entries.splice(0, entries.length, ...kept.slice(-LIMIT));
    if (r && change.values) await atomic(changeValuesFile(directory, r.id), { id: r.id, revision: r.revision, ...change.values });
  }
  await atomic(changeLogFile(directory), entries);
  for (const e of dropped) if (e.id) await fs.rm(changeValuesFile(directory, e.id), { force: true }).catch(() => {});
  return entries;
}
