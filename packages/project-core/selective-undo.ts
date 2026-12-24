import type { Project } from "./index";
import { validate } from "./index";
import { NOUNS, ago, clock, idsOf, ownerName, sharedOrder, type ChangeOwner, type Receipt, type TouchedObject } from "./change-touch";

/**
 * Undo by receipt: take back one exact change even when newer changes sit on top, as long as nothing
 * since touched what it changed. Pure, so it can be tested and dry-run (status, Agents tab) without writing.
 */
export type ChangeValues = { before: Record<string, Record<string, unknown>>; after: Record<string, Record<string, unknown>> };

/** Who wants to undo: the user in the app (may undo any change) or one agent session (and its team). */
export type UndoActor = { kind: "user" } | { kind: "agent"; sessionId: string; team?: string; label?: string };

/** One agent taking over another agent's changes on one video, with the user's words. Kept in the change list. */
export type Takeover = {
  id: string;
  at: string;
  revision: number;
  /** Who the changes belonged to, by name ("Claude Code"). */
  from: string;
  to: ChangeOwner;
  changeIds: string[];
  userSaid: string;
  undone?: boolean;
};

const FIELD: Record<string, string> = {
  clip: "clips", layout: "layouts", zoom: "zooms", motion: "motions", caption: "captions", word: "transcript",
  comment: "comments", review: "reviews", removedMedia: "removedMedia", track: "tracks", asset: "assets",
  scene: "scenes", take: "takes",
};
/** Timed kinds and the field that holds their timeline start (zooms and words use source time). */
const TIMED: Record<string, "start" | "time"> = { clip: "start", layout: "start", caption: "start", comment: "time", review: "time" };

/** A refused undo: what is in the way, newest first. */
export class UndoBlocked extends Error {
  readonly code = "blocked";
  constructor(
    message: string,
    readonly blockers: { changeId: string; who: string; summary: string; ago: string }[],
  ) {
    super(message);
  }
}

/** The owner of a change after takeovers (the newest takeover that is still in force wins). */
export function ownerAfter(takeovers: Takeover[], receipt: Pick<Receipt, "id" | "owner">): ChangeOwner {
  for (let i = takeovers.length - 1; i >= 0; i--) {
    const t = takeovers[i];
    if (!t.undone && t.changeIds.includes(receipt.id)) return t.to;
  }
  return receipt.owner;
}

/** Null when `actor` may undo (or redo) a change owned by `owner`; otherwise the reason it may not. */
export function undoRight(actor: UndoActor, owner: ChangeOwner): string | null {
  if (actor.kind === "user") return null;
  if (owner.kind === "user") return "That is the user's change. Agents never undo the user's changes; ask the user to undo it in NamiCut.";
  if (owner.sessionId && owner.sessionId === actor.sessionId) return null;
  if (actor.team && owner.team === actor.team) return null;
  return `That is ${ownerName(owner)}'s change. You can undo your own changes, your team's, and changes you took over (editor_takeover, quoting the user).`;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Two stored orders match when the items both still have sit in the same order (added or removed items don't count). */
const sameOrder = (a: unknown, b: unknown) => {
  const x = Array.isArray(a) ? a : [], y = Array.isArray(b) ? b : [];
  return same(sharedOrder(x, y), sharedOrder(y, x));
};
const key = (o: TouchedObject) => `${o.kind}:${o.id}`;

function valueOf(p: any, o: TouchedObject): any {
  if (o.kind === "setting") return p[o.id] ?? null;
  if (o.kind === "spacing") return p.transcriptSpacing?.[o.id] ?? null;
  if (o.kind === "order") return idsOf(p[o.id]);
  return (p[FIELD[o.kind]] as any[] | undefined)?.find((x) => x?.id === o.id) ?? null;
}

function setValue(p: any, o: TouchedObject, v: any, order?: string[]) {
  if (o.kind === "setting") {
    if (v === null || v === undefined) delete p[o.id];
    else p[o.id] = structuredClone(v);
    return;
  }
  if (o.kind === "order") {
    // Put the items `v` names back in its order, in the slots they hold now; items it does not name stay where they are.
    const list: any[] = Array.isArray(p[o.id]) ? [...p[o.id]] : [];
    const want: string[] = Array.isArray(v) ? v : [];
    const named = new Set(want);
    const slots = list.flatMap((x, i) => (named.has(x?.id) ? [i] : []));
    const byId = new Map(list.map((x) => [x?.id, x]));
    const ordered = want.filter((id) => byId.has(id)).map((id) => byId.get(id));
    slots.forEach((slot, i) => (list[slot] = ordered[i]));
    p[o.id] = list;
    return;
  }
  if (o.kind === "spacing") {
    p.transcriptSpacing = { ...(p.transcriptSpacing || {}) };
    if (v === null || v === undefined) delete p.transcriptSpacing[o.id];
    else p.transcriptSpacing[o.id] = v;
    return;
  }
  const field = FIELD[o.kind];
  const list: any[] = Array.isArray(p[field]) ? [...p[field]] : [];
  const i = list.findIndex((x) => x?.id === o.id);
  if (v === null || v === undefined) {
    if (i >= 0) list.splice(i, 1);
  } else if (i >= 0) list[i] = structuredClone(v);
  else {
    // Back after the item it used to follow (a lane keeps its place in the stack), else at the end.
    const at = order ? order.indexOf(o.id) : -1;
    if (at < 0) list.push(structuredClone(v));
    else {
      const prev = order!.slice(0, at).findLast((id) => list.some((x) => x?.id === id));
      list.splice(prev === undefined ? 0 : list.findIndex((x) => x?.id === prev) + 1, 0, structuredClone(v));
    }
  }
  p[field] = list;
}

/** True when two versions of a timed item differ only in where they start (a later ripple slid it). */
function onlySlid(kind: string, a: any, b: any) {
  const f = TIMED[kind];
  if (!f || !a || !b || a[f] === b[f]) return false;
  const strip = (x: any) => JSON.stringify({ ...x, [f]: 0 });
  return strip(a) === strip(b);
}

/**
 * The project with `target` taken back: each touched object goes back to its "before", but only if it is
 * still exactly as that change left it (an item a later cut only slid is restored at its new place).
 * A change that moved the timeline (cut, insert) is taken back only if nothing since touched the seconds
 * after it; the items it slid slide back. Throws UndoBlocked naming who is in the way.
 * `later` = receipts made after `target`, oldest first. `isMe` turns "The user" into "you" for the app.
 */
export function takeBack(
  project: Project,
  target: Receipt,
  values: ChangeValues,
  later: Receipt[],
  options: { now?: number; isMe?: (o: ChangeOwner) => boolean; revertingRipple?: boolean } = {},
): Project {
  const now = options.now ?? Date.now();
  const who = (o: ChangeOwner) => (options.isMe?.(o) ? "you" : ownerName(o));
  const p = structuredClone(project) as any;
  const blockers: { r: Receipt; what: string }[] = [];
  const block = (r: Receipt | undefined, what: string) => {
    if (r && blockers.some((b) => b.r.id === r.id)) return;
    blockers.push({ r: r!, what });
  };
  const ripple = target.touches.ripple;
  const restore: { o: TouchedObject; v: any }[] = [];
  for (const o of target.touches.objects) {
    const want = values.after[o.kind]?.[o.id] ?? null;
    const now_ = valueOf(project, o);
    let back = values.before[o.kind]?.[o.id] ?? null;
    if (o.kind === "order" ? !sameOrder(now_, want) : !same(now_, want)) {
      // Older ripple receipts omitted fresh link IDs. A renamed singleton
      // has no peers to detach. Never infer group membership or discard a later edit.
      if (options.revertingRipple && o.kind === "clip" && now_?.linkId && (want as any)?.linkId &&
          !later.some(r => r.touches.objects.some(y => key(y) === key(o))) &&
          same({ ...now_, linkId: (want as any).linkId }, want) &&
          !project.clips.some(c => c.id !== o.id && (c.linkId === now_.linkId || c.linkId === (want as any).linkId))) {
        restore.push({ o, v: back });
        continue;
      }
      // A later cut or insert only slid it: restore it at its new place.
      if (!ripple && back && onlySlid(o.kind, want, now_)) {
        const f = TIMED[o.kind];
        back = { ...(back as any), [f]: (back as any)[f] + (now_[f] - (want as any)[f]) };
      } else {
        const r = later.findLast((x) => x.touches.objects.some((y) => key(y) === key(o)))
          || later.findLast((x) => x.touches.ripple);
        block(r, o.kind === "setting" ? `setting "${o.id}"` : NOUNS[o.kind]);
        continue;
      }
    }
    restore.push({ o, v: back });
  }
  if (ripple) {
    const mine = new Set(target.touches.objects.map(key));
    for (const r of later) {
      const after = r.touches.ripple || (r.touches.range && r.touches.range.end > ripple.at);
      const sameObject = r.touches.objects.some((y) => mine.has(key(y)));
      if (after && !sameObject) block(r, `seconds after ${clock(ripple.at)}`);
    }
  }
  if (blockers.length) {
    const lines = blockers.map(({ r, what }) =>
      r ? `${who(r.owner)} changed the ${what} ${what.startsWith("seconds") ? "" : "after "}(${ago(r.at, now)}: "${r.summary}", ${r.id}).` : `The ${what} changed after and its change is no longer listed.`,
    );
    const first = blockers[0];
    const hint = first.r && options.isMe?.(first.r.owner) ? " Undo that first, or change it by hand." : " Undo that first, or ask its owner.";
    throw new UndoBlocked(
      `Can't undo "${target.summary}": ${lines.join(" ")}${hint}`,
      blockers.filter((b) => b.r).map(({ r }) => ({ changeId: r.id, who: who(r.owner), summary: r.summary, ago: ago(r.at, now) })),
    );
  }
  for (const { o, v } of restore) setValue(p, o, v, values.before.order?.[FIELD[o.kind]] as string[] | undefined);
  if (ripple) {
    // Items the change slid (not touched by it) slide back.
    const mine = new Set(target.touches.objects.map(key));
    const edge = ripple.at + Math.max(ripple.delta, 0);
    for (const [kind, f] of Object.entries(TIMED)) {
      const list = p[FIELD[kind]];
      if (!Array.isArray(list)) continue;
      p[FIELD[kind]] = list.map((x: any) =>
        x && !mine.has(`${kind}:${x.id}`) && typeof x[f] === "number" && x[f] >= edge ? { ...x, [f]: Math.max(0, x[f] - ripple.delta) } : x,
      );
    }
  }
  try {
    validate(p);
  } catch (e: any) {
    throw new UndoBlocked(`Can't undo "${target.summary}": the video would not be valid afterwards (${e?.message || e}). Change it by hand instead.`, []);
  }
  return p;
}
