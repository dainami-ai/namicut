import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, saveDocument } from "./store";
import { finishPlacement, type PartsFile } from "./parts";
import type { SessionChange } from "./store";
import { RECEIPT_LIMIT, changeSummary, type ChangeOwner, type Receipt, type Touches } from "./change-touch";
import type { Takeover } from "./selective-undo";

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
  /** An undo or redo of earlier changes (`targets`), or a takeover record (no revision bump). */
  kind?: "undo" | "redo" | "takeover";
  targets?: string[];
  /** The change that took this one back; Redo undoes that change. */
  undoneBy?: string;
  takeover?: Takeover;
  /** Clean up (see Receipt.final): nothing before it can be undone. */
  final?: true;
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
    if (!Array.isArray(value)) throw new Error("Invalid change list");
    return value;
  } catch (e: any) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

export async function readChangeValues(directory: string, id: string) {
  if (!/^c_[a-f0-9]{6,32}$/.test(id)) throw new Error("Unknown change");
  return JSON.parse(await fs.readFile(changeValuesFile(directory, id), "utf8"));
}

/** Receipts from a saved change list, for a project reopened at `revision`. Undone changes and undo/redo stay:
 * each is a revision bump the stale-edit check needs. */
export function savedReceipts(entries: ChangeEntry[], revision: number): Receipt[] {
  return entries
    .filter((e) => e.id && e.touches && e.kind !== "takeover" && e.revision <= revision)
    .map((e) => ({
      id: e.id!, revision: e.revision, kind: "commit" as const, at: e.at, summary: e.summary, touches: e.touches!,
      owner: e.owner ?? (e.author.kind === "agent" ? { kind: "agent" as const, client: e.author.client || "Agent" } : { kind: "user" as const }),
      ...(e.kind === "undo" || e.kind === "redo" ? { action: e.kind, targets: e.targets ?? [] } : {}),
      ...(e.final ? { final: true as const } : {}),
    }))
    .slice(-LIMIT);
}

/** Takeovers saved in a change list, oldest first. */
export const savedTakeovers = (entries: ChangeEntry[]): Takeover[] =>
  entries.filter((e) => e.kind === "takeover" && e.takeover).map((e) => ({ ...e.takeover!, undone: !!e.undone }));

/** Adds a takeover to the change list (it moves ownership; it does not change the video). */
export async function recordTakeover(directory: string, t: Takeover) {
  const entries = await readChanges(directory);
  entries.push({
    revision: t.revision, at: t.at, author: t.to.kind === "agent" ? { kind: "agent", client: t.to.client } : { kind: "user" },
    summary: `${ownerLabel(t.to)} took over ${t.from}'s ${t.changeIds.length} change${t.changeIds.length === 1 ? "" : "s"}`,
    id: t.id, owner: t.to, kind: "takeover", takeover: t,
  });
  await saveDocument(changeLogFile(directory), entries.slice(-LIMIT));
}

/** Undo takeover (or put it back): the changes return to their earlier owner. */
export async function markTakeover(directory: string, id: string, undone: boolean) {
  const entries = await readChanges(directory);
  const e = entries.find((x) => x.kind === "takeover" && x.id === id);
  if (!e) return;
  if (undone) e.undone = true;
  else delete e.undone;
  await saveDocument(changeLogFile(directory), entries);
}
const ownerLabel = (o: ChangeOwner) => (o.kind === "user" ? "You" : o.label || o.client);

/**
 * Records a commit, undo or redo. An undo/redo that names its targets (by receipt, or the plain history
 * with receipts) marks exactly those; without targets (no receipts) the plain history rule applies: undo marks
 * the newest live entry, redo the oldest undone one, and a new edit drops those. Callers serialise per project.
 */
export async function recordChange(directory: string, change: SessionChange, at = new Date()) {
  const entries = await readChanges(directory);
  const r = change.receipt;
  if (r && entries.some(e => e.id === r.id && e.revision === r.revision)) return entries;
  const action = change.action ?? (change.kind === "commit" ? undefined : change.kind);
  const targets = change.targets;
  let dropped: ChangeEntry[] = [];
  if (action && targets?.length) {
    for (const e of entries)
      if (e.id && e.kind !== "takeover" && targets.includes(e.id)) {
        if (action === "undo") Object.assign(e, { undone: true, ...(r ? { undoneBy: r.id } : {}) });
        else { delete e.undone; delete e.undoneBy; }
      }
  } else if (change.kind === "undo") {
    const live = entries.findLast((e) => !e.undone && !e.kind);
    if (!live && !r) return entries;
    if (live) live.undone = true;
  } else if (change.kind === "redo") {
    const undone = entries.find((e) => e.undone && !e.undoneBy && !e.kind);
    if (!undone && !r) return entries;
    if (undone) delete undone.undone;
  } else if (!action) {
    // A new edit after a plain undo makes those undone entries unreachable, as in the undo history.
    // Changes undone by receipt stay: Redo works on them at any time.
    dropped = entries.filter((e) => e.undone && !e.undoneBy && !e.kind);
  }
  const kept = entries.filter((e) => !dropped.includes(e));
  if (change.kind === "commit" || r)
    kept.push({
      revision: change.revision,
      at: r?.at ?? at.toISOString(),
      author: change.meta?.author.kind === "agent"
        ? { kind: "agent", client: change.meta.author.client || "Agent" }
        : { kind: "user" },
      summary: r?.summary ?? describe(change),
      ...(r ? { id: r.id, owner: r.owner, touches: r.touches, ...(r.final ? { final: true as const } : {}) } : {}),
      ...(action ? { kind: action, targets: targets ?? [] } : {}),
    });
  dropped.push(...kept.slice(0, Math.max(0, kept.length - LIMIT)));
  entries.splice(0, entries.length, ...kept.slice(-LIMIT));
  if (r && change.values) await atomic(changeValuesFile(directory, r.id), { id: r.id, revision: r.revision, ...change.values });
  await atomic(changeLogFile(directory), entries);
  for (const e of dropped) if (e.id && /^c_[a-f0-9]{6,32}$/.test(e.id) && e.kind !== "takeover") await fs.rm(changeValuesFile(directory, e.id), { force: true }).catch(() => {});
  return entries;
}

/** Sessions serialize their own writes. Keep track of all projects until the last rename finishes. */
export class PendingHistory {
  private writes = new Set<Promise<unknown>>();
  get pending() { return this.writes.size > 0; }

  async track<T>(write: Promise<T>): Promise<T> {
    this.writes.add(write);
    try { return await write; }
    finally { this.writes.delete(write); }
  }

  async drain() {
    while (this.pending) await Promise.allSettled(this.writes);
  }
}

// The manifest rename is the commit point. A process can die on either side
// of it, or after changes.json was replaced but before the journal was removed.
const journal = (dir: string) => path.join(dir, ".namicut", "pending-change.json");
const fingerprint = (project: object) => createHash("sha256").update(JSON.stringify(project)).digest("hex");

export async function prepareChange(dir: string, project: { id: string }, change: SessionChange, placement?: PartsFile) {
  await atomic(journal(dir), { projectId: project.id, digest: fingerprint(project), change, placement });
}

export async function finishChange(dir: string, change: SessionChange, placement?: PartsFile) {
  if (placement) {
    if (change.command !== "placePart") throw new Error("Unexpected placement record");
    await finishPlacement(dir, placement);
  }
  await recordChange(dir, change);
  await fs.unlink(journal(dir));
}

export async function recoverChange(dir: string, project: { id: string; revision: number }) {
  const raw = await fs.readFile(journal(dir), "utf8").catch(e => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
  if (raw === null) return;
  const { projectId, digest, change, placement } = JSON.parse(raw);
  const r = change?.receipt;
  if (projectId !== project.id || !/^c_[a-f0-9]{6,32}$/.test(r?.id) ||
      !Number.isInteger(r.revision) || change.revision !== r.revision || !change.values)
    throw new Error("Invalid pending change. Check the project folder before reopening.");
  if (r.revision === project.revision + 1) return; // Never committed. Next save replaces it.
  if (r.revision !== project.revision || digest !== fingerprint(project))
    throw new Error("Pending change does not match this video. Check that syncing has finished.");
  await finishChange(dir, change, placement);
}
