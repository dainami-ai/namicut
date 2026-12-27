import { apply, type Command, type Project } from "../../../packages/project-core/index";
import { isEditId, withIds } from "../../../packages/project-core/ids";
import { sameParts } from "../../../packages/project-core/same-parts";

/**
 * Cuts, trims, moves, deletes and their undo show at once; the main process saves them behind. Both sides run the same
 * command with the same ids, so the saved project is the one already on screen. Main stays the only writer: if it
 * refuses an edit, that edit and the ones made after it leave the screen and the saved project comes back.
 */
type State = { project: Project | null; [key: string]: any };
type Batch = { base: number; projectId: string; projectName: string; failed?: boolean; sent: string[]; calls: Promise<unknown>[]; left: number };
type Step = { before: Project; after: Project };
export type PendingIO<View> = {
  call: (method: string, args: any) => Promise<any>;
  current: () => State;
  show: (state: State) => void;
  /** Always report the failure. Only restore the selection if the project is still open. */
  failed: (reason: string, view: View | undefined, projectName: string) => void;
};
const LIMIT = 100, KEEP = 20;
const INSTANT = new Set<string>(["split", "cutRange", "cutWords", "remove", "removeCaption", "layoutSplit", "layoutRemove", "zoomSplit", "zoomRemove"]);
const TIMING = new Set(["start", "in", "duration", "trackId"]);
/** Edits the window can work out by itself. The rest wait for the main process as before. */
export const isInstant = (c: Command) => INSTANT.has(c.type) ||
  (c.type === "patch" && Object.keys(c.value).length > 0 && Object.keys(c.value).every((k) => TIMING.has(k)));

export class PendingEdits<View = unknown> {
  private batch: Batch | null = null;
  private recovering: Promise<void> | null = null;
  private server: State | null = null;
  private past: Step[] = [];
  private future: Step[] = [];
  /** An undone project carries a new revision number: what it is a copy of. */
  private copies = new WeakMap<Project, Project>();
  private idlers: (() => void)[] = [];
  constructor(private io: PendingIO<View>) {}

  get waiting() { return !!this.batch || !!this.recovering; }
  /** Resolves once everything on screen is saved (or taken back). */
  idle(): Promise<void> { return this.waiting ? new Promise((done) => this.idlers.push(done)) : Promise.resolve(); }
  /** Only use a selection after its edit was saved, and only in the same project. */
  async confirmed(projectId: string, revision: number) {
    // An agent can advance the saved revision even when this batch was refused.
    const batch = this.batch;
    if (this.waiting) await this.idle();
    if (batch?.projectId === projectId && batch.failed) return false;
    const saved = this.io.current().project;
    return !this.waiting && saved?.id === projectId && saved.revision === revision;
  }
  private origin(p: Project) { return this.copies.get(p) ?? p; }

  /** Shows `command` now and saves it behind. Null: not possible right now, so wait for the main process. Throws if refused. */
  edit(command: Command, view: View): State | null {
    const state = this.io.current(), before = state.project;
    if (!before || this.recovering || (this.batch && (this.batch.sent.length >= LIMIT || this.batch.projectId !== before.id))) return null;
    const id = globalThis.crypto.randomUUID();
    if (!isEditId(id)) return null;
    const made = withIds(id, () => apply(before, command, before.revision));
    if (made === before) return state;
    const after = sameParts(before, made);
    this.remember(before, after);
    const next = { ...state, project: after, canUndo: true, canRedo: false, undoStep: null, redoStep: null };
    this.io.show(next);
    this.send(id, "edit", { command }, before, view);
    return next;
  }
  /** Undo or redo at once when the window still holds that exact project. Null: ask the main process. */
  history(direction: "undo" | "redo", view: View): State | null {
    const state = this.io.current(), before = state.project;
    const from = direction === "undo" ? this.past : this.future, step = from.at(-1);
    if (!before || !step || this.recovering || (this.batch && (this.batch.sent.length >= LIMIT || this.batch.projectId !== before.id))) return null;
    if (this.origin(direction === "undo" ? step.after : step.before) !== this.origin(before)) return null;
    from.pop();
    (direction === "undo" ? this.future : this.past).push(step);
    const target = direction === "undo" ? step.before : step.after;
    const after = { ...target, revision: before.revision + 1 };
    this.copies.set(after, this.origin(target));
    const next = { ...state, project: after, undoStep: null, redoStep: null, canUndo: true, canRedo: this.future.length > 0 };
    this.io.show(next);
    this.send(globalThis.crypto.randomUUID(), "history", { direction }, before, view);
    return next;
  }
  /** An edit that went the long way can be undone at once too. */
  remember(before: Project, after: Project) {
    this.past.push({ before, after });
    if (this.past.length > KEEP) this.past.shift();
    this.future = [];
  }
  /** What to show for a state from the main process: while edits wait, their project stays on screen. */
  receive<T extends State>(state: T): T {
    const shown = this.io.current().project;
    if (!state.project || !shown || state.project.id !== shown.id) return state;
    if (this.batch?.projectId === shown.id) {
      this.server = state;
      return { ...state, project: shown, canUndo: true };
    }
    return { ...state, project: this.settle(shown, state.project) };
  }
  private settle(shown: Project, saved: Project) {
    // The time stamp is the only thing the two sides never agree on.
    return saved.revision === shown.revision ? sameParts(shown, { ...saved, updatedAt: shown.updatedAt }) : sameParts(shown, saved);
  }
  private send(id: string, method: string, args: any, before: Project, view: View) {
    const batch = this.batch ??= { base: before.revision, projectId: before.id, projectName: before.name, sent: [], calls: [], left: 0 };
    const after = [...batch.sent];
    batch.sent.push(id);
    batch.left++;
    // Sent right away, in order: main holds the queue, so closing the window loses no more than it did before.
    const call = this.io.call(method, { ...args, projectId: before.id, revision: batch.base, edit: { id, after } });
    batch.calls.push(call);
    call.then((state) => {
      if (this.batch !== batch) return;
      if (state?.project?.id === batch.projectId) this.server = state;
      if (--batch.left === 0 && !this.recovering) this.finish();
    }, (error) => {
      if (this.batch === batch) this.recovering ??= this.takeBack(batch, error, view);
    });
  }
  private finish(state = this.server) {
    const from = this.batch?.projectId, open = this.io.current().project?.id;
    this.batch = null;
    this.server = null;
    // Another project was opened while these saved: its window must not go back to the old one.
    if (state && open === from) this.io.show(this.receive(state));
    this.wake();
  }
  private async takeBack(batch: Batch, error: unknown, view: View) {
    batch.failed = true;
    this.past = [];
    this.future = [];
    // Edits before it may still be saving. Later ones name the refused one, so main refuses them too.
    await Promise.allSettled(batch.calls);
    const saved = this.server, state = await this.io.call("state", {}).catch(() => saved);
    this.recovering = null;
    this.finish(state);
    const stillOpen = this.io.current().project?.id === batch.projectId;
    this.io.failed(String((error as Error)?.message ?? error), stillOpen ? view : undefined, batch.projectName);
  }
  private wake() { for (const done of this.idlers.splice(0)) done(); }
}
