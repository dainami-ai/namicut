import { withIds } from "./ids";
import { inside, moveFile, moveFileChecked, samePath } from "./files";
import { words } from "./platform-words";
import { importBrowserTake, type BrowserTakeRequest } from "./browser-import";
import { finishPlacement, type PartsFile } from "./parts";
import { checkOperation, operationScope } from "./operation-scope";
import { alignTakeEnds, type CaptureRole, type TakeCapture } from "./capture-take";
import { buildTrack, parseCursorFile } from "./cursor-data";
import { autoZoomCandidates, zoomStyleOf, type AutoCandidate } from "./zooms";
import { linkedReference, resolveAssetFile } from "./linked-media";
import { compositionAudio } from "./composition-media";
import { approvedFile, assetRoots } from "./asset-roots";
import { readMaterials } from "./materials";
import { dedupeAssets, repointAssets } from "./dedupe-assets";
import { readDelivery } from "./delivery";
import { type LocationCache, readProjectBatches, discoverLocations, readLocations, registerLocation, saveLocation, updateRegistry } from "./project-locations";
import { readDraft } from "./project-home";
import { workspaceParent } from "./workspace-root";
import { recoverBinCleanup } from "./bin-files";
import { isEmptyDraft, readTrashed, readBin, trashableFolder } from "./project-trash";
import { shortStep, undoStep, type UndoStep } from "./undo-steps";
import { readPosts } from "./project-home";
import { deriveStage, shownStage } from "./home-types";
import { hasMedia, postFacts, readTimelineEdited } from "./project-stage";
import { PendingHistory, prepareChange, finishChange, recoverChange, markTakeover, readChangeValues, readChanges, recordTakeover, savedReceipts, savedTakeovers } from "./change-log";
import { RECEIPT_LIMIT, changeSummary, newChangeId, rebase, touchedValues, touches, type ChangeOwner, type Receipt } from "./change-touch";
import { UndoBlocked, ownerAfter, takeBack, undoRight, type ChangeValues, type Takeover, type UndoActor } from "./selective-undo";
import { constants, promises as fs, linkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  Asset,
  Command,
  Project,
  apply,
  createProject,
  ticks,
  uid,
  validate,
  upgradeProject,
  migrateLaneRoles,
} from "./index";
import { managed, pendingFolder, reserveFolder, folderLabel } from "./folder-names";
type ReserveProject = (id: string, digest: string) => Promise<void>;
const fingerprint = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

export async function atomic(file: string, data: unknown, beforeReplace?: () => void) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + uid() + ".tmp";
  const h = await fs.open(tmp, "wx", 0o600);
  try {
    await h.writeFile(JSON.stringify(data, null, 2));
    await h.sync();
  } finally {
    await h.close();
  }
  try {
    await (beforeReplace ? moveFileChecked(tmp, file, beforeReplace) : moveFile(tmp, file));
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}
/** Publish a staged directory without replacing an existing library item. */
export async function publishNewDirectory(stage: string, target: string) {
  // Windows refuses to rename a directory onto even an empty directory.
  // POSIX can replace an empty one, so first reserve the name exclusively.
  if (process.platform === "win32") return moveFile(stage, target);
  await fs.mkdir(target);
  try {
    await fs.rename(stage, target);
  } catch (error) {
    // Remove only the empty reservation, never files another writer added.
    await fs.rmdir(target).catch(() => {});
    throw error;
  }
}

// Recheck the live permission after flushing the temporary file. Once a
// project is replaced, completing its recovery journal must still be allowed.
export function saveDocument(file: string, data: unknown) {
  return atomic(file, data, operationScope.getStore()?.check);
}
/** Persist native relative paths with slash separators so a copied project opens on either OS. */
export function projectRelative(root: string, file: string) {
  return path.relative(root, file).split(path.sep).join("/");
}
/**
 * Windows signs in to a server as soon as a \\server\share path is touched, so a project from someone else must not name
 * one. Call this before any other use of the path: network paths pass only on a share the user already works on.
 */
export function refuseOtherServers(file: string, roots: string[], p: Pick<typeof path, "resolve" | "parse"> = path) {
  const drive = (value: string) => p.parse(p.resolve(value)).root.toLowerCase();
  const own = drive(file);
  if (own.startsWith("\\\\") && !roots.some((root) => drive(root) === own))
    throw new Error("Path is outside the selected workspace");
}
export async function confined(root: string, file: string) {
  refuseOtherServers(file, [root]);
  const [r, f] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
  if (!inside(r, f))
    throw new Error("Path is outside the selected workspace");
  return f;
}

/** Generated project data belongs in the project's own cache directory. */
export async function projectCacheDirectory(directory: string, create = false) {
  const cache = path.join(await fs.realpath(directory), ".cache");
  if (create) await fs.mkdir(cache).catch((e: NodeJS.ErrnoException) => { if (e.code !== "EEXIST") throw e; });
  const info = await fs.lstat(cache).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  return info?.isDirectory() && samePath(await fs.realpath(cache), cache) ? cache : null;
}
/**
 * Like `confined`, for an export snapshot folder: a big source file on another drive (a cloud folder) is pointed to by a
 * symlink instead of copied. That link is allowed only when this export's own manifest lists it as linked from exactly
 * that source; any other path that leaves the folder is refused, as before.
 */
export async function confinedMedia(root: string, file: string) {
  const lexical = path.resolve(root, file);
  if (lexical !== root && !lexical.startsWith(root + path.sep)) throw new Error("Path is outside the selected workspace");
  let link: string | null = null;
  try {
    if ((await fs.lstat(lexical)).isSymbolicLink()) link = await fs.readlink(lexical);
  } catch {}
  if (!link) return confined(root, lexical);
  let manifest: { source: string; target: string; linked?: boolean }[] = [];
  try {
    manifest = JSON.parse(await fs.readFile(path.join(path.dirname(root), "snapshot-manifest.json"), "utf8"));
  } catch {}
  const entry = manifest.find((f) => f.linked && path.resolve(root, f.target) === lexical);
  if (!entry || path.resolve(path.dirname(lexical), link) !== entry.source) throw new Error("Path is outside the selected workspace");
  return fs.realpath(lexical);
}
export function run(
  executable: string,
  args: string[],
  options: {
    maxBytes?: number;
    signal?: AbortSignal;
    onProgress?: (seconds: number) => void;
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error("Export canceled"));
      return;
    }
    const child = spawn(executable, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "",
      err = "",
      done = false;
    let progressBuffer = "", lastProgress=-1;
    let escalation: ReturnType<typeof setTimeout>|undefined;
    const abort = () => {
      child.kill("SIGTERM");
      escalation ??= setTimeout(()=>{if(child.exitCode===null)child.kill("SIGKILL");},2000);
      escalation.unref();
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => {
      abort();
      reject(new Error("Media operation stalled for ten minutes"));
    }, 600_000);
    child.stdout.on("data", (d) => {
      progressBuffer += String(d);
      const lines = progressBuffer.split("\n");
      progressBuffer = lines.pop() || "";
      for (const line of lines)
        if (line.startsWith("out_time_us=")) {
          const value=Number(line.slice(12));
          if(Number.isFinite(value)&&value>=0){if(value>lastProgress){timer.refresh();lastProgress=value;}options.onProgress?.(value / 1e6);}
        }
      out += d;
      if (out.length > (options.maxBytes ?? 10_000_000)) {
        child.kill();
        reject(new Error("Process output limit reached"));
      }
    });
    child.stderr.on("data", (d) => (err = (err + d).slice(-6000)));
    child.on("error", (e) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      reject(e);
    });
    // Not "exit": the last of the output can still be on its way then, and a slow first start loses all of it.
    child.on("close", (code) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      if (done) return;
      done = true;
      if (options.signal?.aborted) {
        reject(new Error("Export canceled"));
        return;
      }
      code === 0
        ? resolve(out)
        : reject(new Error(err || `${executable} exited ${code}`));
    });
  });
}
/**
 * Copies a file under a `.partial` name and renames it when complete, so an interrupted copy never
 * leaves a half file where the project expects media. Reports progress by watching the copy grow.
 */
export async function copyInto(from: string, to: string, total: number, onCopy?: (bytes: number, total: number) => void) {
  const part = to + "." + uid() + ".partial";
  let timer: ReturnType<typeof setInterval> | undefined;
  if (onCopy) {
    onCopy(0, total);
    timer = setInterval(() => void fs.stat(part).then((s) => onCopy(Math.min(s.size, total), total), () => {}), 500);
  }
  try {
    await fs.copyFile(from, part, fs.constants.COPYFILE_EXCL);
    await moveFile(part, to);
    onCopy?.(total, total);
  } catch (e) {
    await fs.rm(part, { force: true });
    throw e;
  } finally {
    clearInterval(timer);
  }
}
export function binary(name: string) {
  return (
    process.env[`NAMI_${name.toUpperCase()}`] ||
    (["darwin"].includes(process.platform) ? `/opt/homebrew/bin/${name}` : name)
  );
}
/** Who made a change, and the short sentence the user sees for it. */
export type ChangeMeta = {
  /** label is the numbered name ("Codex 2"); color indexes the 8 agent colours. */
  author: { kind: "user" | "agent"; client?: string; sessionId?: string; label?: string; color?: number; team?: string; helper?: string };
  summary?: string;
  /** One agent call; its changes report their changeIds back to it. */
  callId?: string;
};
// Resolve only contiguous, exact inverse pairs. Walk backwards so an
// undo followed by redo leaves the original edit in effect. Gaps, other
// edits and the requested steps themselves must remain barriers.
function activeReceipts(receipts: Receipt[], batch: Set<string>) {
  const kept: Receipt[] = [];
  for (let i = receipts.length - 1; i >= 0; i--) {
    const r = receipts[i], ids = r.targets;
    if (ids?.length && !batch.has(r.id)) {
      const prev = receipts[i - 1];
      if (r.action === "redo" && prev?.action === "undo" && prev.revision + 1 === r.revision &&
          !batch.has(prev.id) && prev.targets?.length === ids.length && prev.targets.every(id => ids.includes(id))) {
        i--;
        continue;
      }
      if (r.action === "undo" && i >= ids.length && receipts.slice(i - ids.length, i).every((x, j) =>
        !x.action && !batch.has(x.id) && ids.includes(x.id) && x.revision === r.revision - ids.length + j)) {
        i -= ids.length;
        continue;
      }
    }
    kept.push(r);
  }
  return kept.reverse();
}

/** An agent tried to undo a change it has no right to. */
export class UndoRefused extends Error {
  readonly code = "notYours";
}
export type SessionChange = {
  kind: "commit" | "undo" | "redo";
  command?: string;
  revision: number;
  meta?: ChangeMeta;
  /** Filled in by the store: the receipt and the before/after of only the touched objects. */
  receipt?: Receipt;
  values?: { before: Record<string, Record<string, unknown>>; after: Record<string, Record<string, unknown>> };
  /** An undo or redo of these earlier changes (by receipt, or the plain history). */
  action?: "undo" | "redo";
  targets?: string[];
};
/** An edit the editor window already shows: its id (seeds the new clips' ids) and the unsaved edits it was made after. */
export type WindowEdit = { id: string; after: string[] };
type CommitContext = { projectId: string; directory: string; placement?: PartsFile; edit?: WindowEdit };
/** One open project: its own file, undo history, queue and long-running label. */
export class ProjectSession {
  past: Project[] = [];
  future: Project[] = [];
  /** Recent changes (commits, undo, redo) with what each touched; lets out-of-date writes through when they don't clash. */
  receipts: Receipt[] = [];
  /** changeId → the change that undid it (cleared by redo). Loaded from the change list on open. */
  undoneBy = new Map<string, string>();
  /** Before/after of recent changes, so undo needs no file read (older ones come from `.namicut/changes`). */
  values = new Map<string, ChangeValues>();
  /** Agents taking over other agents' changes on this video, oldest first. */
  takeovers: Takeover[] = [];
  /** Changes the plain history undid, newest last, so its redo marks the right one. */
  private redoTargets: string[] = [];
  /** Edits the editor window showed before they were saved: its id for each, and the revision it landed on. */
  private windowEdits = new Map<string, number>();
  /** What each past/future entry undoes, kept beside it (the change log is never read for this). */
  pastSteps: UndoStep[] = [];
  futureSteps: UndoStep[] = [];
  busy = "";
  lastUsed = Date.now();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly workspace: Workspace,
    public directory: string,
    public project: Project,
  ) {}
  get id() {
    return this.project.id;
  }
  get idle() {
    return !this.busy && this.pending === 0;
  }
  private pending = 0;
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.pending++;
    this.lastUsed = Date.now();
    const work = this.tail.then(fn).finally(() => this.pending--);
    this.tail = work.catch(() => {});
    return work;
  }
  snapshot() {
    return structuredClone(this.project);
  }
  /** True when a write made on `revision` can still be checked against the changes since (or is current). */
  canRebase(revision: number) {
    const current = this.project.revision;
    if (revision === current) return true;
    if (!Number.isInteger(revision) || revision > current) return false;
    return this.receipts.filter((r) => r.revision > revision && r.revision <= current).length === current - revision;
  }
  /** Changes an agent call made, newest last. */
  changesFor(callId: string) {
    return this.receipts.filter((r) => r.callId === callId).map((r) => r.id);
  }
  private unresolved = false;
  private async save(next: Project, change: SessionChange, placement?: PartsFile) {
    if (this.unresolved) throw new Error("Reopen NamiCut to recover pending history before editing.");
    checkOperation();
    const root = this.workspace.root, from = this.directory;
    // Losing the directory must not recreate a second project at its stale path.
    await fs.access(path.join(from,"project.nami.json"));
    if (next.name === this.project.name || !managed(root,from))
      return this.writeChange(next,change,placement);
    return this.workspace.exclusive(async () => {
      if (this.workspace.root !== root || this.workspace.sessions.get(this.id) !== this)
        throw Error("Reopen the project before renaming it.");
      const locations = await discoverLocations(root,undefined,undefined,{target:this.id});
      await trashableFolder(root,from,this.id,locations);
      const disk = JSON.parse(await fs.readFile(path.join(from,"project.nami.json"),"utf8"));
      if (disk.revision !== this.project.revision || (await readBin(root)).some(r=>r.id===this.id))
        throw Error("Project changed. Reopen it before renaming.");
      checkOperation();
      const to = await reserveFolder(root,next.name,from);
      // Reflect the numbered name in Home too. Keep punctuation which the OS cannot represent.
      const label=folderLabel(next.name), chosen=path.basename(to);
      if (chosen!==label) next.name+=chosen.slice(label.length);
      this.directory = to;
      try {
        await this.writeChange(next,change,placement);
      } catch (error) {
        if (to !== from) {
          if (from.normalize().toLowerCase() === to.normalize().toLowerCase())
            await moveFile(to,from);
          else await publishNewDirectory(to,from);
          this.directory = from;
        }
        throw error;
      }
      // A moved folder and its saved document are authoritative. Discovery retries
      // the index update after an interruption, without repeating the move.
      await saveLocation(root,this.id,projectRelative(root,to)).catch(e=>console.warn("Folder refresh pending",e));
      this.workspace.locations.clear();
      return change;
    });
  }
  private async writeChange(next: Project, change: SessionChange, placement?: PartsFile) {
    prepareReceipt(this.project, next, change);
    const history = this.workspace.history;
    if (!history) {
      await this.persist(next);
      if (placement) await finishPlacement(this.directory, placement);
      return change;
    }
    await history.track((async () => {
      await prepareChange(this.directory, next, change, placement);
      await this.persist(next);
      try {
        await finishChange(this.directory, change, placement);
      } catch (error) {
        // The edit is committed. Publish it to memory, but keep the recovery record intact.
        this.unresolved = true;
        this.workspace.historyWarning(error);
      }
    })());
    return change;
  }
  /** The revisions of the window edits this one was made on top of. Refuses if one of them was not saved. */
  private windowBase(edit: WindowEdit) {
    return new Set(edit.after.map((id) => {
      const revision = this.windowEdits.get(id);
      if (revision === undefined) throw new Error("The edit before this one was not saved.");
      return revision;
    }));
  }
  private landed(edit: WindowEdit | undefined, revision: number) {
    if (!edit) return;
    this.windowEdits.set(edit.id, revision);
    if (this.windowEdits.size > 500) this.windowEdits.delete(this.windowEdits.keys().next().value!);
  }
  async commit(command: Command, revision: number, context?: CommitContext, meta?: ChangeMeta, beforeCommit?: () => void) {
    return this.exclusive(async () => {
      if (context && (this.project.id !== context.projectId || this.directory !== context.directory))
        throw new Error("Project changed during the operation. Reopen the intended project and retry.");
      const before = this.project;
      const edit = context?.edit;
      const base = rebase(before, this.receipts, command, revision, Date.now(), edit && this.windowBase(edit));
      const next = edit ? withIds(edit.id, () => apply(before, command, base)) : apply(before, command, base);
      // A command that changes nothing (a scene sync with no news) leaves no revision or undo step.
      if (next === before) { this.landed(edit, -1); return this.snapshot(); }
      beforeCommit?.();
      const change = await this.save(next, { kind: "commit", command: command.type, revision: next.revision, meta }, context?.placement);
      this.past.push(before);
      this.pastSteps.push(undoStep(command, before, next, meta));
      if (this.past.length > 100) { this.past.shift(); this.pastSteps.shift(); }
      this.future = [];
      this.redoTargets = [];
      this.futureSteps = [];
      this.project = next;
      this.landed(edit, next.revision);
      this.workspace.changed(this, change);
      // Clean up moved files to the Trash: the plain history can't step back past it either (after its receipt).
      if (command.type === FINAL_COMMAND) { this.past = []; this.pastSteps = []; }
      if (context?.placement && this.unresolved)
        throw new Error("Reopen NamiCut to finish the saved placement before placing another part.");
      return this.snapshot();
    });
  }
  async history(direction: "undo" | "redo", revision: number, meta?: ChangeMeta) {
    return this.exclusive(async () => {
      if (this.project.revision !== revision)
        throw new Error("Project changed. Refresh before undoing.");
      const from = direction === "undo" ? this.past : this.future,
        to = direction === "undo" ? this.future : this.past;
      const old = from.at(-1);
      if (!old) return this.snapshot();
      const p = structuredClone(old);
      p.revision = this.project.revision + 1;
      p.updatedAt = new Date().toISOString();
      validate(p);
      // The plain history takes back the newest change (or puts back the last one it took back).
      const target = direction === "undo"
        ? this.receipts.find((r) => r.revision === this.project.revision)?.id
        : this.redoTargets.at(-1);
      const change = await this.save(p, { kind: direction, revision: p.revision, meta, ...(target ? { action: direction, targets: [target] } : {}) });
      if (direction === "redo") this.redoTargets.pop();
      if (direction === "undo" && target) this.redoTargets.push(target);
      from.pop();
      to.push(this.project);
      const [stepsFrom, stepsTo] = direction === "undo" ? [this.pastSteps, this.futureSteps] : [this.futureSteps, this.pastSteps];
      const step = stepsFrom.pop();
      if (step) stepsTo.push(step);
      this.project = p;
      this.workspace.changed(this, change);
      return this.snapshot();
    });
  }
  /** Who owns a change now (after takeovers). */
  ownerOf(r: Pick<Receipt, "id" | "owner">): ChangeOwner {
    return ownerAfter(this.takeovers, r);
  }
  private async valuesFor(id: string): Promise<ChangeValues> {
    const v = this.values.get(id) ?? (await readChangeValues(this.directory, id).catch(() => null));
    if (!v?.before || !v?.after) throw new UndoBlocked("Can't undo that change: its saved before/after is gone (it is older than the last 500 changes).", []);
    return v;
  }
  /**
   * The change `actor` would undo (or redo) with no ids: its own newest change that is not undone (plain edits
   * only, so repeated undo walks back), or for redo the newest undo it made since its last plain edit.
   */
  /** The newest Clean up's revision: changes at or before it can't be undone or redone (0 when none). */
  get wall() {
    return this.receipts.findLast((r) => r.final)?.revision ?? 0;
  }
  defaultTarget(actor: UndoActor, action: "undo" | "redo"): Receipt | undefined {
    const wall = this.wall;
    const mine = (r: Receipt) => {
      const o = this.ownerOf(r);
      return actor.kind === "user" ? o.kind === "user" : o.kind === "agent" && o.sessionId === actor.sessionId;
    };
    if (action === "undo") return this.receipts.findLast((r) => r.revision > wall && !r.action && r.kind === "commit" && mine(r) && !this.undoneBy.has(r.id));
    for (let i = this.receipts.length - 1; i >= 0; i--) {
      const r = this.receipts[i];
      if (r.revision <= wall) return undefined;
      if (!mine(r)) continue;
      if (!r.action) return undefined;
      if (r.action === "undo" && r.targets?.some((t) => this.undoneBy.get(t) === r.id)) return this.receipts.find((x) => x.id === r.targets!.find((t) => this.undoneBy.get(t) === r.id));
    }
    return undefined;
  }
  /** Label the same selective change that the user's Undo or Redo button will apply. */
  targetStep(actor: UndoActor, action: "undo" | "redo"): UndoStep | null {
    const target = this.defaultTarget(actor, action);
    if (!target) return null;
    const index = this.past.findIndex(p => p.revision + 1 === target.revision);
    return this.pastSteps[index] ?? { label: shortStep(target.summary) };
  }
  /** Works out an undo/redo by receipt without writing: the new project, its targets and summary. Throws if refused. */
  async planUndo(ids: string[], action: "undo" | "redo", actor: UndoActor, isMe?: (o: ChangeOwner) => boolean) {
    if (!ids.length) throw new Error(action === "undo" ? "Nothing of yours to undo on this video." : "Nothing of yours to redo on this video.");
    const byId = new Map(this.receipts.map((r) => [r.id, r]));
    const targets: Receipt[] = [];
    for (const id of [...new Set(ids)]) {
      const r = byId.get(id);
      if (!r) throw new Error(`Unknown change ${id} on this video (or older than the last ${RECEIPT_LIMIT} changes).`);
      if (r.action) throw new Error(`${id} is itself an ${r.action}. Undo or redo the original change instead.`);
      if (r.revision <= this.wall) throw new Error(`"${r.summary}" came before Clean up, which moved files to the ${words.trash}, so it can't be ${action === "undo" ? "undone" : "redone"}.`);
      const denied = undoRight(actor, this.ownerOf(r));
      if (denied) throw new UndoRefused(denied);
      if (action === "undo" && this.undoneBy.has(id)) throw new Error(`"${r.summary}" is already undone. Use redo to put it back.`);
      if (action === "redo" && !this.undoneBy.has(id)) throw new Error(`"${r.summary}" is not undone, so there is nothing to redo.`);
      targets.push(r);
    }
    // Undo takes back each change; redo takes back the undo that took it back.
    const undos = [...new Set(targets.map((t) => this.undoneBy.get(t.id)!))].map((u) => byId.get(u));
    if (action === "redo" && undos.some((u) => !u)) throw new Error("The undo that took it back is no longer listed, so it can't be redone. Change it by hand.");
    const steps = action === "undo" ? targets : (undos as Receipt[]);
    // Redo restores a whole grouped inverse even if only one ID was named.
    // Check current ownership for every member, including after a takeover.
    if (action === "redo") for (const step of steps) {
      for (const id of step.targets ?? []) {
        const member = byId.get(id);
        if (!member || this.undoneBy.get(id) !== step.id)
          throw new UndoBlocked("The original group is no longer intact.", []);
        const denied = undoRight(actor, this.ownerOf(member));
        if (denied) throw new UndoRefused(denied);
      }
    }
    const batch = new Set(steps.map((r) => r.id));
    const active = activeReceipts(this.receipts, batch);
    let p = this.project;
    for (const step of [...steps].sort((a, b) => b.revision - a.revision)) {
      const later = active.filter((r) => r.revision > step.revision && !batch.has(r.id));
      p = takeBack(p, step, await this.valuesFor(step.id), later, { isMe, revertingRipple: steps.some(s => s.revision > step.revision && !!s.touches.ripple) });
    }
    const named = targets.length === 1 ? targets[0].summary : `${targets.length} changes`;
    const summary = `${action === "undo" ? "Undo" : "Redo"}: ${named}`.slice(0, 200);
    const done = action === "undo" ? targets.map((t) => t.id) : steps.flatMap((u) => u.targets ?? []).filter((t) => this.undoneBy.has(t));
    return { project: p, targets: done, summary };
  }
  /**
   * Undo or redo exact changes by receipt, even with newer changes on top. The result is a new change
   * ("Undo: …") in the log, and a normal step in the plain history, so the top bar's Undo stays valid.
   */
  async undoChanges(ids: string[] | undefined, action: "undo" | "redo", actor: UndoActor, meta?: ChangeMeta, isMe?: (o: ChangeOwner) => boolean, beforeCommit?: () => void, edit?: WindowEdit) {
    return this.exclusive(async () => {
      if (edit) this.windowBase(edit);
      const list = ids?.length ? ids : [this.defaultTarget(actor, action)?.id].filter((x): x is string => !!x);
      const plan = await this.planUndo(list, action, actor, isMe);
      const before = this.project;
      const next = { ...plan.project, revision: before.revision + 1, updatedAt: new Date().toISOString() } as Project;
      beforeCommit?.();
      const change = await this.save(next, {
        kind: "commit", command: action === "undo" ? "undoChanges" : "redoChanges", revision: next.revision,
        meta: { ...(meta ?? { author: { kind: "user" } }), summary: plan.summary }, action, targets: plan.targets,
      });
      this.past.push(before);
      this.pastSteps.push({ label: shortStep(plan.summary), ...(actor.kind === "agent" ? { agent: actor.label || "Agent" } : {}) });
      if (this.past.length > 100) { this.past.shift(); this.pastSteps.shift(); }
      this.future = [];
      this.futureSteps = [];
      this.redoTargets = [];
      this.project = next;
      this.landed(edit, next.revision);
      this.workspace.changed(this, change);
      return { project: this.snapshot(), changeId: this.receipts.at(-1)?.id, targets: plan.targets, summary: plan.summary };
    });
  }
  /** Whether `actor` could undo (or redo) a change right now, and why not. Reads only. */
  async undoCheck(id: string, action: "undo" | "redo", actor: UndoActor, isMe?: (o: ChangeOwner) => boolean) {
    return this.exclusive(async () => {
      try {
        await this.planUndo([id], action, actor, isMe);
        return { ok: true as const };
      } catch (e: any) {
        return { ok: false as const, reason: String(e?.message || e) };
      }
    });
  }
  /**
   * Moves every change `from` owns on this video to `to` (the user asked for it in chat; `userSaid` quotes them).
   * The user's own changes never move. Saved in the change list, so it survives the old chat ending and reopening.
   */
  async takeover(from: (o: ChangeOwner) => boolean, fromName: string, to: ChangeOwner, userSaid: string) {
    return this.exclusive(async () => {
      const ids = this.receipts.filter((r) => { const o = this.ownerOf(r); return o.kind === "agent" && from(o); }).map((r) => r.id);
      if (!ids.length) throw new Error(`${fromName} has no changes on this video to take over.`);
      const t: Takeover = { id: "t_" + newChangeId().slice(2), at: new Date().toISOString(), revision: this.project.revision, from: fromName, to, changeIds: ids, userSaid: userSaid.slice(0, 500) };
      await recordTakeover(this.directory, t);
      this.takeovers.push(t);
      this.workspace.changed(this);
      return t;
    });
  }
  /** Undo takeover (from the app): the changes go back to their earlier owner. */
  async undoTakeover(id: string) {
    return this.exclusive(async () => {
      const t = this.takeovers.find((x) => x.id === id);
      if (!t) throw new Error("That takeover is not listed on this video.");
      if (!t.undone) {
        await markTakeover(this.directory, id, true);
        t.undone = true;
        this.workspace.changed(this);
      }
      return t;
    });
  }
  async persist(p: Project) {
    for (const m of p.motions) {
      const hash = createHash("sha256")
        .update(m.source + JSON.stringify(m.parameters))
        .digest("hex")
        .slice(0, 12);
      const dir = path.join(
        this.directory,
        "motion",
        m.id,
        `r${m.revision}-${hash}`,
      );
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "index.html"), m.source);
      await atomic(path.join(dir, "template.json"), {
        name: m.name,
        engine: m.engine,
        version: m.templateVersion || String(m.revision),
        durationSeconds: m.duration / 1000000,
        parameters: m.parameters,
        entry: "index.html",
      });
    }
    await saveDocument(path.join(this.directory, "project.nami.json"), p);
  }
  importBrowserTake(request: BrowserTakeRequest, meta?: ChangeMeta) {
    return importBrowserTake(this, this.workspace.root, request, meta);
  }
  async importFiles(
    files: string[],
    revision: number,
    options: {
      takeId?: string;
      insert?: boolean;
      /** Place the new clips here (timeline microseconds) instead of at the end. */
      start?: number;
      trackId?: "video" | "camera";
      sceneId?: string;
      chunkAction?: "append" | "replace";
      recordedMaterial?: boolean;
      offsets?: Record<string, number>;
      durations?: Record<string, number>;
      trusted?: boolean;
      mode?: "copy" | "linked";
      /** From a native capture: per-file roles and start offsets on the shared clock. */
      capture?: {
        fps?: number;
        roles: Record<string, CaptureRole>;
        startOffsets: Record<string, number>;
        cursor?: TakeCapture["cursor"];
      };
    } = {},
    meta?: ChangeMeta,
  ) {
    const d = this.directory,
      id = this.project.id,
      root = this.workspace.root;
    if(!this.canRebase(revision))throw new Error("Project changed. Read state before importing");
    const assets: Asset[] = [];
    for (const file of files) {
      const name = path.basename(file);
      assets.push(await this.readMedia(file, { trusted: options.trusted, mode: options.mode, takeId: options.takeId,
        offset: options.offsets?.[name] || 0, duration: options.durations?.[name] }));
    }
    if (options.capture || options.recordedMaterial) assets.splice(0, assets.length, ...alignTakeEnds(assets));
    const c = options.capture;
    const capture: TakeCapture | undefined = c && {
      clock: "host",
      ...(c.fps ? { fps: c.fps } : {}),
      sources: assets.flatMap((a) => c.roles[a.name]
        ? [{ assetId: a.id, role: c.roles[a.name], startOffset: c.startOffsets[a.name] ?? 0 }] : []),
      ...(c.cursor ? { cursor: c.cursor } : {}),
    };
    // Opt-in: zooms from the take's clicks land in the same transaction (one undo step).
    let zooms: AutoCandidate[] | undefined;
    const screen = capture?.sources.find((s) => s.role === "screen"), screenAsset = assets.find((a) => a.id === screen?.assetId);
    if (capture?.cursor && screen && screenAsset && zoomStyleOf(this.project).autoNewRecordings) {
      try {
        const file = parseCursorFile(JSON.parse(await fs.readFile(path.resolve(d, capture.cursor.path), "utf8")));
        const track = buildTrack(file, { assetId: screenAsset.id, startOffset: screen.startOffset, duration: screenAsset.duration,
          width: screenAsset.width, height: screenAsset.height, baked: capture.cursor.baked, lost: capture.cursor.lost });
        zooms = autoZoomCandidates(track, zoomStyleOf(this.project).defaultLevel);
      } catch {}
    }
    return this.commit(
      {
        type: "import",
        insert: options.insert,
        ...(options.start !== undefined ? { start: options.start } : {}),
        ...(options.trackId ? { trackId: options.trackId } : {}),
        assets,
        takeId: options.takeId,
        sceneId: options.sceneId,
        chunkAction: options.chunkAction,
        ...(options.recordedMaterial ? {recordedMaterial:true} : {}),
        ...(capture ? { capture } : {}),
        ...(zooms?.length ? { zooms } : {}),
      },
      revision,
      {projectId:id,directory:d},
      meta,
    );
  }
  /** Probe one file into an asset record. Copies it into the project unless linked or `copy` is false (checks only). */
  async readMedia(
    file: string,
    options: { trusted?: boolean; mode?: "copy" | "linked"; takeId?: string; offset?: number; duration?: number;
      /** Called about twice a second while a big file is copied into the project. */
      onCopy?: (bytes: number, total: number) => void } = {},
    copy = true,
  ): Promise<Asset> {
    const d = this.directory, root = this.workspace.root;
    if (!options.trusted) file = await approvedFile(await assetRoots(root), file);
    const stat = await fs.stat(file);
    if (!stat.isFile()) throw new Error("Choose a media file");
    const probe = JSON.parse(
      await run(binary("ffprobe"), [
        "-v",
        "error",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        file,
      ]),
    );
    const video = probe.streams.find((s: any) => s.codec_type === "video");
    const audio = probe.streams.some((s: any) => s.codec_type === "audio");
    const image = /\.(png|jpe?g|webp)$/i.test(file);
    if (!video && !audio) throw new Error("No video or audio stream found");
    const assetId = uid();
    const name = path.basename(file);
    const real = await fs.realpath(file);
    const link=options.mode==="linked" ? await linkedReference(real,await assetRoots(root)) : undefined;
    const relative = link ? path.posix.join("linked",assetId+path.extname(file)) : real.startsWith(d + path.sep)
      ? projectRelative(d, real)
      : path.posix.join("media", assetId + path.extname(file).toLowerCase());
    if (copy && !link && !real.startsWith(d + path.sep))
      await copyInto(file, path.join(d, relative), stat.size, options.onCopy);
    return {
      id: assetId,
      ...(link ? {linked:link} : {}),
      name,
      path: relative,
      ...(real.startsWith(d + path.sep) ? {} : { originalPath: real }),
      kind: image ? "image" : video ? "video" : "audio",
      duration: image
        ? ticks(5)
        : (options.duration ??
          ticks(Number(probe.format.duration || video?.duration || 0))),
      ...(["smpte2084", "arib-std-b67"].includes(video?.color_transfer) ? {hdr:true} : {}),
      width: video?.width,
      height: video?.height,
      hasAudio: audio,
      takeId: options.takeId,
      offset: options.offset || 0,
    };
  }
  async assetPath(id: string) {
    const a = this.project.assets.find((a) => a.id === id) || compositionAudio(this.project).assets.find(a=>a.id===id);
    if (!a) throw new Error("Asset not found");
    return resolveAssetFile(this.directory,a,await assetRoots(this.workspace.root));
  }
}

/** Clean up: files go to the Trash, so undo never steps back past it. */
const FINAL_COMMAND = "forgetAssets";
/** Records what a change touched, in memory at once (the stale-edit check needs it before the next write). */
function prepareReceipt(before: Project, after: Project, change: SessionChange) {
  // A grouped inverse can combine several different shifts. One ripple
  // delta cannot represent those intermediate positions on redo.
  const t = touches(before, after, (change.targets?.length ?? 0) > 1);
  const a = change.meta?.author;
  change.receipt = {
    id: newChangeId(),
    revision: change.revision,
    kind: change.kind,
    at: new Date().toISOString(),
    owner: a?.kind === "agent"
      ? { kind: "agent", client: a.client || "Agent", ...(a.sessionId ? { sessionId: a.sessionId } : {}),
          ...(a.label ? { label: a.label } : {}), ...(a.color !== undefined ? { color: a.color } : {}),
          ...(a.team ? { team: a.team } : {}), ...(a.helper ? { helper: a.helper } : {}) }
      : { kind: "user" },
    summary: changeSummary(change),
    touches: t,
    ...(change.meta?.callId ? { callId: change.meta.callId } : {}),
    ...(change.action && change.targets?.length ? { action: change.action, targets: change.targets } : {}),
    ...(change.command === FINAL_COMMAND ? { final: true as const } : {}),
  };
  change.values = { before: touchedValues(before, t, after), after: touchedValues(after, t, before) };
}
function receipt(session: ProjectSession, change: SessionChange) {
  if (!change.receipt || !change.values) return;
  session.values.set(change.receipt.id, change.values);
  if (session.values.size > 100) session.values.delete(session.values.keys().next().value!);
  if (change.action && change.targets)
    for (const id of change.targets) change.action === "undo" ? session.undoneBy.set(id, change.receipt.id) : session.undoneBy.delete(id);
  session.receipts.push(change.receipt);
  if (session.receipts.length > RECEIPT_LIMIT) session.receipts.splice(0, session.receipts.length - RECEIPT_LIMIT);
}
/** Workspace-wide state shared by the displayed store and every project-bound view. */
class Workspace {
  locations: LocationCache = new Map();
  // Discovery can run on Home and in the thumbnail protocol at the same time.
  // Opening already holds the workspace queue, so a scan cannot acquire it again.
  private reconnecting: Promise<unknown> = Promise.resolve();
  reconnectQueue(fn: () => Promise<void>) {
    const work = this.reconnecting.then(fn);
    this.reconnecting = work.catch(() => {});
    return work;
  }
  scanning?: { root: string; done: ReturnType<typeof discoverLocations> };
  history?: PendingHistory;
  historyWarning: (error: unknown) => void = console.error;
  root = "";
  sessions = new Map<string, ProjectSession>();
  displayedId = "";
  tail: Promise<unknown> = Promise.resolve();
  onChange: (receipt?: Receipt) => void = () => {};
  onSessionChange: (session: ProjectSession, change?: SessionChange) => void = () => {};
  changed(session: ProjectSession, change?: SessionChange) {
    if (change) receipt(session, change);
    if (session.id === this.displayedId) this.onChange(change?.receipt);
    this.onSessionChange(session, change);
  }
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const work = this.tail.then(fn);
    this.tail = work.catch(() => {});
    return work;
  }
  /** Keep memory bounded: drop idle, hidden sessions beyond the most recent few. */
  trim(keep: (s: ProjectSession) => boolean, limit = 6) {
    const loose = [...this.sessions.values()]
      .filter((s) => s.id !== this.displayedId && s.idle && !keep(s))
      .sort((a, b) => a.lastUsed - b.lastUsed);
    while (this.sessions.size > limit && loose.length) this.sessions.delete(loose.shift()!.id);
  }
}

/**
 * Projects open in the app. The plain store follows the project on screen; `view(id)` returns a
 * store bound to one project so agents and background work never follow the screen.
 */
/** Set by the app: fills in defaults (such as the default wallpaper) of a new project in its folder. */
let newProjectSetup: ((directory: string, p: Project) => Promise<void>) | undefined;
export function setNewProjectSetup(fn: typeof newProjectSetup) {
  newProjectSetup = fn;
}
export class ProjectStore {
  private readonly ws: Workspace;
  private readonly pinned: string;
  /** Sessions in use by something other than the screen (agents, recordings) are never trimmed. */
  keep: (s: ProjectSession) => boolean = () => false;
  /** Attached to every change made through this store (author and summary). */
  readonly meta?: ChangeMeta;
  constructor(workspace?: Workspace, pinned = "", meta?: ChangeMeta) {
    this.ws = workspace || new Workspace();
    this.pinned = pinned;
    this.meta = meta;
  }
  enableHistory(warning: (error: unknown) => void) {
    this.ws.historyWarning = warning;
    return this.ws.history ??= new PendingHistory();
  }
  get root() {
    return this.ws.root;
  }
  get onChange() {
    return this.ws.onChange;
  }
  set onChange(fn: (receipt?: Receipt) => void) {
    this.ws.onChange = fn;
  }
  set onSessionChange(fn: (session: ProjectSession, change?: SessionChange) => void) {
    this.ws.onSessionChange = fn;
  }
  get session(): ProjectSession | undefined {
    return this.ws.sessions.get(this.pinned || this.ws.displayedId);
  }
  get sessions() {
    return [...this.ws.sessions.values()];
  }
  get displayedId() {
    return this.ws.displayedId;
  }
  get directory() {
    return this.session?.directory ?? "";
  }
  get project(): Project | null {
    return this.session?.project ?? null;
  }
  get past() {
    return this.session?.past ?? [];
  }
  get future() {
    return this.session?.future ?? [];
  }
  /** The step Undo would take back and the one Redo would bring back. */
  get nextUndo() {
    return this.session?.pastSteps.at(-1) ?? null;
  }
  get nextRedo() {
    return this.session?.futureSteps.at(-1) ?? null;
  }
  get busy() {
    return this.session?.busy ?? "";
  }
  set busy(label: string) {
    if (this.session) this.session.busy = label;
  }
  /** Serialize Bin changes with project opens, creation and workspace switches. */
  async changeProjectList<T>(root: string, work: () => Promise<T>) {
    return this.ws.exclusive(async () => {
      if (!root || this.ws.root !== root) throw Error("Workspace changed. Refresh and try again.");
      return work();
    });
  }
  /** Closes a project's session after successful removal. */
  forget(projectId: string) {
    this.ws.sessions.delete(projectId);
    if (this.ws.displayedId === projectId) this.ws.displayedId = "";
  }
  /** A store bound to one open project, independent of what the screen shows. */
  view(projectId: string, meta: ChangeMeta | undefined = this.meta) {
    if (!this.ws.sessions.has(projectId)) throw new Error("That project is not open");
    return new ProjectStore(this.ws, projectId, meta);
  }
  /** Loads a project without showing it and returns a store bound to it. */
  async load(projectId: string, meta: ChangeMeta | undefined = this.meta) {
    const bound = new ProjectStore(this.ws, projectId, meta);
    await bound.open(projectId);
    return bound;
  }
  /** Finish an interrupted first save only when the original staged bytes remain. */
  async resumeCreation(name: string, id: string, digest: string) {
    await this.ws.exclusive(async () => {
      const root = this.ws.root;
      if (!root || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid reservation");
      const d = await pendingFolder(root,id);
      if (!d) return;
      const stage = path.join(d, ".pending-" + id);
      const info = await fs.lstat(stage).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (!info) return; // Already published. Load by ID, including after a move.
      if (!info.isFile() || await confined(root, stage) !== stage ||
          fingerprint(await fs.readFile(stage)) !== digest) throw new Error("Project reservation changed");
      const target = path.join(d, "project.nami.json");
      const published = await fs.lstat(target).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "ENOENT") throw e;
      });
      checkOperation();
      // Publish exclusively. Another interruption after link only leaves a
      // second name for the same document, which the next retry can unlink.
      if (!published) linkSync(stage, target);
      else if (published.dev !== info.dev || published.ino !== info.ino) throw new Error("Project already exists");
      unlinkSync(stage);
    });
  }
  /** Creates a project without showing it and returns a store bound to it. */
  async createHidden(name: string, meta: ChangeMeta | undefined = this.meta, reserve?: ReserveProject) {
    const created = await new ProjectStore(this.ws, "\0hidden").create(name, reserve);
    return this.view(created!.id, meta);
  }
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.session ? this.session.exclusive(fn) : this.ws.exclusive(fn);
  }
  snapshot() {
    return this.session?.snapshot() ?? null;
  }
  async setWorkspace(root: string, options: { deferListing?: boolean } = {}) {
    return this.ws.exclusive(async () => {
      const real = await fs.realpath(root);
      const parent = await workspaceParent(real);
      if (parent) throw Error("Choose the workspace above the projects folder: " + parent);
      await fs.mkdir(path.join(real, ".nami-editor")).catch((e: any) => { if (e.code !== "EEXIST") throw e; });
      await confined(real, path.join(real, ".nami-editor"));
      const config = path.join(real, ".nami-editor", "workspace.json");
      try {
        await fs.access(config);
      } catch (error: any) {
        if (error.code !== "ENOENT") throw error;
        await atomic(config, {
          schemaVersion: 1,
          libraryFolders: [],
          projectsFolder: "NamiCut Projects",
        });
      }
      if (real !== this.ws.root) {
        this.ws.sessions.clear();
        this.ws.locations.clear();
      }
      await recoverBinCleanup(real).catch(e=>console.warn("Bin cleanup pending",e));
      this.ws.root = real;
      this.ws.displayedId = "";
      this.ws.onChange();
      return options.deferListing ? [] : this.list();
    });
  }
  /** Reconnect an external rename only after checking both folders on a fresh scan.
   * Never rewrite an arbitrary legacy path, copied ID or an offline workspace. */
  private async reconnect(root:string, id:string, relative:string) {
    return this.ws.reconnectQueue(async () => this.adoptFolder(root,id,relative));
  }
  private async adoptFolder(root:string, id:string, relative:string) {
    if (this.ws.root !== root || !managed(root,path.join(root,relative))) throw Error("Check the project location.");
    const dir=path.join(root,relative);
    const fresh=new Map<string,string>();
    const locations=await discoverLocations(root,undefined,undefined,{target:id,moves:fresh});
    if (locations[id]!==relative) throw Error("Project moved again. Refresh and retry.");
    if (!fresh.has(id)) return;
    if ((await readBin(root)).some(row=>row.id===id)) throw Error("Restore the project first.");
    if (await confined(root,dir)!==dir) throw Error("Check the project folder.");
    const file=path.join(dir,"project.nami.json");
    if (await confined(dir,file)!==file) throw Error("Check the project file.");
    const p = JSON.parse(await fs.readFile(file,"utf8"));
    validate(p);
    const session=this.ws.sessions.get(id);
    if (p.id!==id || (session && (!session.idle || session.project.revision!==p.revision)))
      throw Error("Project changed. Finish saving and refresh.");
    const name=path.basename(dir).normalize("NFC");
    const updated=p.name===name ? p : apply(p,{type:"rename",name},p.revision);
    if (root!==this.ws.root) throw Error("Workspace changed. Refresh and retry.");
    if (this.ws.history) await recoverChange(dir,p);
    if (updated!==p) await saveDocument(file,updated);
    // The manifest is committed. Keep the open editor on that revision even
    // when the index write fails and discovery must retry on the next refresh.
    if (session) {
      session.directory=dir;
      session.project=updated;
      // Keep timeline history, but do not bring a stale folder name back on undo.
      for(const entry of [...session.past,...session.future]) if(entry.name===p.name)entry.name=updated.name;
      this.ws.changed(session);
    }
    await updateRegistry(root,id,relative,fresh.get(id));
  }
  async list() {
    const root = this.ws.root;
    if (!root) return [];
    const listing = new Map<string, unknown>();
    const moves=new Map<string,string>(), conflicts=new Set<string>();
    const scan = this.ws.scanning = { root, done: discoverLocations(root, this.ws.locations, listing, {moves,conflicts}) };
    const [locations, trashed, dismissed, bin] = await Promise.all([
      scan.done.finally(() => { if (this.ws.scanning === scan) this.ws.scanning = undefined; }),
      readTrashed(root),
      readLocations(root, "dismissed.json"),
      readBin(root),
    ]);
    const hidden = new Set(bin.map(item=>item.id));
    const entries = Object.entries(locations).filter(([id])=>!hidden.has(id));
    const errors=new Map<string,unknown>();
    for (const [id] of moves) {
      if (hidden.has(id)) continue;
      try {
        await this.reconnect(root,id,locations[id]);
        listing.delete(path.join(root,locations[id],"project.nami.json"));
      } catch(error) { errors.set(id,error); }
    }
    const rows = await readProjectBatches(entries, async ([id, relative]) => {
      // A project moved to the Trash stays hidden until its folder is put back.
      if (trashed[id] !== undefined) {
        try {
          await fs.access(path.join(root, relative, "project.nami.json"));
        } catch {
          return;
        }
      }
      let directoryFound = false;
      try {
        if (conflicts.has(id)) throw Error("Duplicate project ID. Move the extra copy out of the projects folder.");
        if (errors.has(id)) throw errors.get(id);
        const dir = await confined(root, path.join(root, relative));
        directoryFound = true;
        const file = await confined(dir, path.join(dir, "project.nami.json"));
        const p = listing.get(file) ?? JSON.parse(await fs.readFile(file, "utf8"));
        listing.delete(file);
        validate(p);
        if (p.id !== id)
          throw new Error("Project identity differs from its registry");
        const draft = await readDraft(dir);
        const delivery = await readDelivery(dir);
        // Post records move the stage to Posted; a broken posts file never hides the project.
        const posts = await readPosts(dir).then((f) => postFacts(f.posts)).catch(() => ({ posted: false, scheduledAt: undefined }));
        // The stage moves on its own unless someone picked one (stageOverride). An export means it was edited too
        // (projects from before the change list have no edits to read).
        const autoStage = deriveStage({
          media: hasMedia(p), edited: delivery.exports.length > 0 || await readTimelineEdited(dir), final: !!delivery.finalExportId,
          scheduled: !!posts.scheduledAt, posted: posts.posted,
        });
        // The picked Post cover is the project's picture; its path doubles as the picture's version.
        const picture: string | undefined = draft.pack?.covers?.find((c: { picked?: boolean }) => c.picked)?.path;
        const hasPreview = !!picture ||
          delivery.exports.some((r) => !r.kind || r.kind === "video") ||
          p.assets.some((a: Asset) => a.kind === "video" || a.kind === "image");
        const recordingByAsset = new Map((p as Project).takes.flatMap(t =>
          t.assetIds.map(id => [id, t.sceneId || t.id] as const)));
        return {
          hasPreview,
          // What the card shows when it has no picture yet.
          kind: (p.takes.length ? "record" : p.assets.length ? "import" : "page") as "record" | "import" | "page",
          exportCount: delivery.exports.length,
          hasFilm: delivery.exports.some((r) => !r.kind || r.kind === "video"),
          hasFinal: !!delivery.finalExportId,
          id,
          name: p.name,
          revision: p.revision,
          updatedAt: p.updatedAt,
          picture,
          directory: dir,
          relative,
          clips: new Set((p as Project).clips.map(c => {
            return recordingByAsset.get(c.assetId || "") || c.assetId || c.motionId || c.id;
          })).size,
          materials: await readMaterials(dir).then(m => m.materials.length).catch(() => 0),
          scenes: p.scenes?.length || 0,
          takes: p.takes.length,
          sources: p.assets.length,
          stage: shownStage(draft, autoStage),
          autoStage,
          stageSetBy: draft.stageOverride ? draft.stageSetBy ?? "user" : undefined,
          scheduledAt: posts.scheduledAt,
          archivedFrom: draft.archivedFrom,
          // A user draft that is still empty: kept out of Home, the sidebar and search.
          draft: await isEmptyDraft(dir, p),
        };
      } catch (e) {
        // If the OS finished but the registry write failed, honor only a confirmed move.
        const pending=await fs.readFile(path.join(root,".nami-editor","trash-pending-"+id+".json"),"utf8")
          .then(data=>JSON.parse(data)).catch(()=>null);
        if (pending?.id===id && pending.relative===relative) {
          if (pending.confirmed===true && !directoryFound) return;
          e=Error(`Move interrupted. Reconnect the drive and check the original folder and ${words.trash === "Trash" ? "system Trash" : words.trash}.`);
        }
        if (dismissed[id] === relative) return;
        const missingFolder = !directoryFound && (e as NodeJS.ErrnoException).code === "ENOENT";
        return {
          id,
          name: path.basename(relative),
          updatedAt: "",
          directory: path.join(root, relative),
          relative,
          unavailable: String(e),
          missingFolder,
          stage: "Planning" as const,
        };
      }
    });
    return rows.filter(row => row !== undefined).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  /** Only the list preference changes. Reading a healthy project always takes precedence. */
  async setUnavailableDismissed(root: string, id: string, relative: string, dismiss: boolean) {
    return this.ws.exclusive(async () => {
      if (!root || root !== this.root) throw new Error("The workspace has changed");
      const dismissed = await readLocations(root, "dismissed.json");
      if (dismiss) {
        if (dismissed[id] === relative) return false;
        const row = (await this.list()).find((p) => p.id === id);
        if (!row?.unavailable || row.relative !== relative) return false;
        dismissed[id] = row.relative;
      } else {
        if (!Object.hasOwn(dismissed, id) || dismissed[id] !== relative) return false;
        delete dismissed[id];
      }
      const parent = await confined(root, path.join(root, ".nami-editor"));
      await atomic(path.join(parent, "dismissed.json"), { schemaVersion: 1, projects: dismissed });
      return true;
    });
  }
  async directoryFor(id: string) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid project ID");
    // A cached card can be clicked before Home has populated the identity cache.
    // Wait only for discovery, then recheck the folders and stamps for moves and duplicates.
    const { root, scanning } = this.ws;
    if (scanning?.root === root) await scanning.done;
    const moves=new Map<string,string>();
    const locations = await discoverLocations(root, this.ws.locations,undefined,{target:id,moves});
    if (moves.has(id)) await this.reconnect(root,id,locations[id]);
    if (root !== this.ws.root) throw new Error("The workspace has changed");
    if (!Object.hasOwn(locations,id) || (await readBin(root)).some(item=>item.id===id)) throw new Error("Project not found");
    return confined(root, path.join(root, locations[id]));
  }
  /** Shows a session on screen (the plain store only; bound views never move the screen). */
  /** Display an already loaded project immediately after checking access, without another asynchronous open. */
  showLoaded(id: string) {
    const session = this.ws.sessions.get(id);
    if (!session || this.pinned) throw new Error("That project is not open.");
    this.show(session);
  }

  private show(session: ProjectSession) {
    if (this.pinned) return;
    this.ws.displayedId = session.id;
    this.ws.trim(this.keep);
    this.ws.onChange();
  }
  async create(name: string, reserve?: ReserveProject) {
    const session = await this.ws.exclusive(async () => {
      const root = this.ws.root;
      if (!root) throw new Error("Choose a workspace folder first");
      await fs.access(path.join(root, ".nami-editor", "workspace.json"));
      await fs.mkdir(path.join(root, "NamiCut Projects")).catch((e: any) => {
        if (e.code !== "EEXIST") throw e;
      });
      await confined(root, path.join(root, "NamiCut Projects"));
      const p = createProject(name);
      // New projects use computed layouts (Screen + camera by default).
      p.layoutStyle = { auto: true };
      const d = await reserveFolder(root,name);
      const label=folderLabel(name), chosen=path.basename(d);
      if (chosen!==label && name!=="Untitled video") p.name+=chosen.slice(label.length);
      await confined(root, d);
      await fs.mkdir(path.join(d, "media"), { recursive: true });
      await fs.mkdir(path.join(d, "motion"), { recursive: true });
      await fs.mkdir(path.join(d, "exports"), { recursive: true });
      // The app adds its default background (copied into the project) before the first save.
      await newProjectSetup?.(d, p);
      const target = path.join(d, "project.nami.json");
      if (reserve) {
        // Flush the complete initial document before recording a retry receipt.
        // Only the final rename makes it discoverable as a project.
        const stage = path.join(d, ".pending-" + p.id);
        await saveDocument(stage, p);
        await reserve(p.id, fingerprint(Buffer.from(JSON.stringify(p, null, 2))));
        await moveFileChecked(stage, target, checkOperation);
      } else {
        checkOperation();
        await saveDocument(target, p);
      }
      await registerLocation(root, p.id, d);
      const session = new ProjectSession(this.ws, d, p);
      this.ws.sessions.set(p.id, session);
      return session;
    });
    this.show(session);
    return session.snapshot();
  }
  /**
   * Loads a project into its own session (once). A project that is already open keeps its
   * undo history; the plain store also shows it on screen.
   */
  async open(id: string) {
    const session = await this.ws.exclusive(async () => {
      if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid project ID");
      const d = await this.directoryFor(id);
      // Reuse an open session (keeping its history) unless the folder was relocated.
      const open = this.ws.sessions.get(id);
      if (open?.directory === d) return open;
      const p = JSON.parse(
        await fs.readFile(
          await confined(this.ws.root, path.join(d, "project.nami.json")),
          "utf8",
        ),
      );
      if (this.ws.history && p.id === id) await recoverChange(d, p);
      const upgraded = migrateLaneRoles(upgradeProject(p));
      // Once per open: style sounds older builds added again on every placement become one file record.
      const merged = dedupeAssets(upgraded);
      if (merged.size) {
        console.log(`[open] ${id}: merged ${merged.size} duplicate style sound entries`);
        await repointAssets(d, merged).catch((e) => console.warn("[open] couldn't repoint Materials and the Page", e));
      }
      validate(upgraded);
      if (upgraded.id !== id)
        throw new Error("Project identity differs from its registry");
      const root = await fs.realpath(d);
      const check = async (file: string) => {
        refuseOtherServers(file, [d, root]);
        const actual = await fs.realpath(file);
        if (!inside(root, actual))
          throw new Error("Path is outside the selected workspace");
      };
      const checkAsset = async (a: Asset) => {
        if (a.linked) return;
        try {
          await check(path.resolve(d, a.path));
        } catch (e: any) {
          if (e.code !== "ENOENT") throw e;
          const candidate = path.resolve(d, a.path);
          if (!candidate.startsWith(d + path.sep))
            throw new Error("Asset path is outside the project");
          // A missing file remains visible in Files; a symlinked parent must still be confined.
          let parent = path.dirname(candidate);
          while (parent !== d) {
            try {
              await check(parent);
              break;
            } catch (err: any) {
              if (err.code !== "ENOENT") throw err;
              parent = path.dirname(parent);
            }
          }
        }
      };
      // Bound concurrent metadata requests on mounted filesystems.
      for (let i = 0; i < p.assets.length; i += 8)
        await Promise.all(p.assets.slice(i, i + 8).map(checkAsset));
      const session = new ProjectSession(this.ws, d, upgraded);
      // Receipts survive closing and reopening: out-of-date writes can still be checked against them.
      const entries = await readChanges(d);
      session.receipts = savedReceipts(entries, upgraded.revision);
      session.takeovers = savedTakeovers(entries);
      for (const e of entries) if (e.id && e.undoneBy) session.undoneBy.set(e.id, e.undoneBy);
      this.ws.sessions.set(id, session);
      return session;
    });
    this.show(session);
    return session.snapshot();
  }
  private target() {
    const s = this.session;
    if (!s) throw new Error("Open a project first");
    return s;
  }
  async commit(command: Command, revision: number, context?: CommitContext) {
    return this.target().commit(command, revision, context, this.meta);
  }
  async history(direction: "undo" | "redo", revision: number) {
    return this.target().history(direction, revision, this.meta);
  }
  async persist(p: Project) {
    return this.target().persist(p);
  }
  async importFiles(
    files: string[],
    revision: number,
    options: Parameters<ProjectSession["importFiles"]>[2] = {},
  ) {
    const session = this.target();
    return session.importFiles(files, revision, options, this.meta);
  }
  async readMedia(...args: Parameters<ProjectSession["readMedia"]>) {
    return this.target().readMedia(...args);
  }
  async assetPath(id: string) {
    const s = this.session;
    if (!s) throw new Error("Asset not found");
    return s.assetPath(id);
  }
}
