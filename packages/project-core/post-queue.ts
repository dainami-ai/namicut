/**
 * The Posts page: every post across the workspace, grouped by status, plus the
 * calendar maths for Week and Month. One press of Post or Schedule is one item, even when it went through several connections.
 */
import { PAGE_APPS, type PageApp } from "./page";
import type { Post, ReviewPayload } from "./posts";
import { rowOf } from "./publish-pack";

export type PostState = "waiting" | "scheduled" | "sending" | "unconfirmed" | "posted" | "cancelled";
export const SCHEDULE_CHANGE_LEAD_MS = 120_000;
/** What can still be done to a scheduled send at its service (from the connection contract). */
export type Manage = { move: boolean; edit: boolean; cancel: boolean };
/** An agent's change to a scheduled send, waiting for approval: a new time (move / edit) or Unschedule. */
export type Change = { schedules?: string; action: "move" | "edit" | "cancel"; target: string; from: string | null; to: string | null };
export type PostItem = {
  needsScheduleCheck?: true;
  /** The review (send) this item is. A post that went through several connections carries its first send's id here. */
  id: string;
  /** Every send of this post, when one press went through several connections. */
  parts?: string[];
  projectId: string;
  projectName: string;
  state: PostState;
  /** ISO time it goes (or went) out; null = as soon as it's approved. */
  when: string | null;
  apps: PageApp[];
  /** How many accounts an app went to, when one went to more than one (Instagram ×2). */
  counts?: Partial<Record<PageApp, number>>;
  /** Recorded by hand (Mark posted, or a by-hand post). */
  byHand?: boolean;
  /** Who asked (an agent's name) for a waiting post. */
  agent?: string;
  /** The pack version the waiting post shows; approving checks it is still the same. */
  packVersion?: number;
  approvalKey?: string;
  /** A waiting post that can't go out as it is (its video or apps changed). */
  stale?: boolean;
  /** The project's picked cover (its picture's version), if any. */
  picture?: string;
  /** A scheduled post that can still change: at its service, or here for a by-hand one waiting for its day. */
  manage?: Manage;
  /** The connections ("Blotato") that hold it and can still change it. */
  service?: string;
  /** A waiting change to a scheduled send (from an agent). */
  change?: Change;
};
/** apps are pack row IDs. The frozen payload also identifies the destination of a plain app row. */
type SendRows = { id: string; apps: string[]; payload?: Pick<ReviewPayload, "posts"> };
export type WaitingSend = SendRows & { projectId: string; projectName: string; when: string | null; agent?: string; packVersion: number; approvalKey?: string; status: string; createdAt: string; change?: Change; senderKind?: string; batch?: string; delivery?: { state: string } };
type Raw = Omit<PostItem, "apps" | "counts"> & { batch?: string; rows: string[] };
const appOf = (row: string) => row.split("|")[0] as PageApp;

/** A record without an account can only complete a single row of that app. */
export function unrecordedRows(send: SendRows, posts: Pick<Post, "reviewId" | "app" | "account">[]) {
  const recorded = posts.filter((p) => p.reviewId === send.id);
  return send.apps.filter((row, index) => {
    const app = appOf(row);
    const planned = send.payload?.posts[index];
    const target = row === app && planned?.app === app ? rowOf(planned) : row;
    const single = send.apps.filter((id) => appOf(id) === app).length === 1;
    return !recorded.some((p) => rowOf(p) === target || (single && p.app === app && (!p.account || target === app)));
  });
}
/** Apps in app order, and how many accounts each went to when that's more than one. */
function appsOf(rows: string[]): Pick<PostItem, "apps" | "counts"> {
  const n = new Map<PageApp, Set<string>>();
  for (const r of rows) n.set(appOf(r), (n.get(appOf(r)) ?? new Set()).add(r));
  const apps = PAGE_APPS.filter((a) => n.has(a));
  const many = apps.filter((a) => n.get(a)!.size > 1);
  return { apps, ...(many.length ? { counts: Object.fromEntries(many.map((a) => [a, n.get(a)!.size])) } : {}) };
}
/** A by-hand post waiting for its day lives only in NamiCut, so every change is possible. */
const BY_HAND: Manage = { move: true, edit: true, cancel: true };

/** Sends of one press (the same batch) in the same state become one item: all their apps, and only what every part can do. */
function joined(items: Raw[]): PostItem[] {
  const groups = new Map<string, Raw[]>(), order: Raw[][] = [];
  for (const x of items) {
    const key = x.batch && x.state !== "waiting" ? `${x.projectId}|${x.batch}|${x.state}|${x.manage ? 1 : 0}` : "";
    const g = key ? groups.get(key) : undefined;
    if (g) { g.push(x); continue; }
    const fresh = [x];
    if (key) groups.set(key, fresh);
    order.push(fresh);
  }
  return order.map((g) => {
    const { batch: _b, rows, ...first } = g[0];
    if (g.length === 1) return { ...first, ...appsOf(rows) };
    const { byHand: _h, manage: _m, service: _s, ...rest } = first;
    const times = g.flatMap((x) => (x.when ? [x.when] : [])).sort();
    const services = [...new Set(g.flatMap((x) => (x.service ? [x.service] : [])))];
    return {
      ...rest, ...(g.some(x => x.needsScheduleCheck) ? { needsScheduleCheck: true } : {}), when: (first.state === "scheduled" ? times[0] : times.at(-1)) ?? null, ...appsOf(g.flatMap((x) => x.rows)), parts: g.map((x) => x.id),
      ...(g.every((x) => x.byHand) ? { byHand: true } : {}),
      ...(g.every((x) => x.manage) ? { manage: { move: g.every((x) => x.manage!.move), edit: g.every((x) => x.manage!.edit), cancel: g.every((x) => x.manage!.cancel) } } : {}),
      ...(services.length ? { service: services.join(" and ") } : {}),
    };
  });
}

/**
 * One item per post from post records and the approval queue, including accounts still waiting for a result.
 */

export function postItems(projects: { id: string; name: string; posts: Post[]; picture?: string }[], waiting: WaitingSend[], now = Date.now(),
  can: (kind: Post["senderKind"]) => Manage = () => ({ move: false, edit: false, cancel: false })): PostItem[] {
  const out: Raw[] = [];
  const pictures = new Map(projects.map((p) => [p.id, p.picture]));
  const records = new Map(projects.map((p) => [p.id, p.posts]));
  const pending = waiting.filter((w) => w.status === "approved" && !w.change && w.delivery?.state !== "failed" &&
    (w.senderKind !== "manual" || (w.when && Date.parse(w.when) > now)))
    .map((w) => ({ ...w, apps: unrecordedRows(w, records.get(w.projectId) ?? []) })).filter((w) => w.apps.length);
  for (const w of pending) {
    const hand = w.senderKind === "manual";
    const state = hand ? "scheduled" : w.delivery?.state === "sending" || records.get(w.projectId)?.some((p) => p.reviewId === w.id && p.status === "sending") ? "sending" : "unconfirmed";
    out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state, when: w.when, rows: w.apps,
      ...(hand ? { byHand: true } : {}), ...(hand && Date.parse(w.when!) > now + 60_000 ? { manage: BY_HAND } : {}), ...(w.batch ? { batch: w.batch } : {}) });
  }
  for (const w of waiting)
    if (w.status === "waiting" || w.status === "stale")
      out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state: "waiting", when: w.when, rows: w.apps, packVersion: w.packVersion,
        ...(w.approvalKey ? { approvalKey: w.approvalKey } : {}),
        ...(w.agent ? { agent: w.agent } : {}), ...(w.status === "stale" ? { stale: true } : {}), ...(w.change ? { change: w.change } : {}) });
  for (const p of projects) {
    const sends = new Map<string, Post[]>();
    for (const x of p.posts) if (x.status !== "failed") sends.set(x.reviewId, [...(sends.get(x.reviewId) ?? []), x]);
    for (const [id, all] of sends) {
      if (pending.some((w) => w.id === id && w.projectId === p.id)) continue;
      // A send whose every app was unscheduled shows as cancelled; otherwise its cancelled apps drop out.
      const list = all.some((x) => x.status !== "cancelled") ? all.filter((x) => x.status !== "cancelled") : all;
      const cancelled = list.every((x) => x.status === "cancelled");
      // An unscheduled send drops out once each of its apps was scheduled or posted again later: only what is still off shows.
      const again = (x: Post) => p.posts.some((y) => y.reviewId !== x.reviewId && y.app === x.app && (y.account ?? "") === (x.account ?? "") && y.status !== "failed" && y.createdAt > x.createdAt)
        || pending.some((w) => w.projectId === p.id && w.apps.includes(rowOf(x)) && w.createdAt > x.createdAt);
      if (cancelled && list.every(again)) continue;
      const pendingTime = list.some(x => x.senderKind === "blotato" && x.status === "scheduled" &&
        x.externalId && !x.scheduleId && !x.confirmedTime);
      const scheduled = list.filter((x) => x.status === "scheduled" && x.scheduledAt);
      const times = (scheduled.length ? scheduled : list).map((x) => x.scheduledAt ?? x.createdAt).sort();
      const future = scheduled.length === list.length && scheduled.every((x) => Date.parse(x.scheduledAt!) > now + SCHEDULE_CHANGE_LEAD_MS);
      const m = can(list[0].senderKind);
      const state = cancelled ? "cancelled" : list.some((x) => x.status === "sending") ? "sending"
        : pendingTime || list.some((x) => x.status === "unknown" || x.status === "sent" ||
          (x.status === "scheduled" && !(x.scheduledAt && Date.parse(x.scheduledAt) > now))) ? "unconfirmed"
        : scheduled.length ? "scheduled" : "posted";
      out.push({
        id, projectId: p.id, projectName: p.name, state,
        ...(list.some(x => x.senderKind === "blotato" && x.status === "scheduled" && x.externalId && !x.scheduleId) ? { needsScheduleCheck: true } : {}),
        when: pendingTime ? null : scheduled.length ? times[0] : times.at(-1)!, rows: list.map((x) => (x.account ? `${x.app}|${x.account}` : x.app)),
        ...(list.every((x) => x.senderKind === "manual") ? { byHand: true } : {}),
        ...(!pendingTime && future && (m.move || m.edit || m.cancel) ? { manage: m, ...(list[0].senderName ? { service: list[0].senderName } : {}) } : {}),
        ...(list[0].batch ? { batch: list[0].batch } : {}),
      });
    }
  }
  const items = joined(out);
  for (const x of items) { const pic = pictures.get(x.projectId); if (pic) x.picture = pic; }
  return items;
}

/**
 * Rows (with their time) of sends already approved for a time still to come, before any post record exists: a by-hand
 * post waiting for its day. They count as scheduled, so pressing Schedule again never adds a second one.
 */
export function pendingApps(sends: (SendRows & { projectId: string; status: string; when: string | null; exportId?: string; change?: unknown })[],
  projectId: string, exportId: string | null, posts: Pick<Post, "reviewId" | "app" | "account">[], now = Date.now()): Map<string, string> {
  const out = new Map<string, string>();
  if (!exportId) return out;
  for (const s of sends)
    if (s.projectId === projectId && s.exportId === exportId && s.status === "approved" && !s.change && s.when && Date.parse(s.when) > now)
      for (const app of unrecordedRows(s, posts)) out.set(app, s.when);
  return out;
}

/**
 * Every part of one press of Schedule that is still to come, found from any of its sends: the records a service holds,
 * and by-hand sends waiting in the queue for their day. `posts` are the project's own records.
 */
export function scheduledParts<S extends SendRows & { projectId: string; status: string; when: string | null; change?: unknown; senderKind?: string; batch?: string }>(
  posts: Post[], sends: S[], projectId: string, reviewId: string, now = Date.now()): { records: Post[]; hand: S[] } {
  const batch = posts.find((p) => p.reviewId === reviewId)?.batch ?? sends.find((s) => s.id === reviewId)?.batch;
  const mine = (id: string, b?: string) => id === reviewId || (!!batch && b === batch);
  return {
    records: posts.filter((p) => p.status === "scheduled" && mine(p.reviewId, p.batch)),
    hand: sends.filter((s) => s.projectId === projectId && s.senderKind === "manual" && s.status === "approved" && !s.change && !!s.when && Date.parse(s.when) > now && mine(s.id, s.batch) && unrecordedRows(s, posts).length > 0),
  };
}

const at = (x: PostItem, now: number) => (x.when ? Date.parse(x.when) : now);
/** List groups: To approve and Scheduled soonest first, Posted newest first. */
export function groupItems(items: PostItem[], now = Date.now()) {
  const by = (s: PostState) => items.filter((x) => x.state === s);
  return {
    waiting: by("waiting").sort((a, b) => at(a, now) - at(b, now)),
    scheduled: by("scheduled").sort((a, b) => at(a, now) - at(b, now)),
    sending: by("sending").sort((a, b) => at(b, now) - at(a, now)),
    unconfirmed: by("unconfirmed").sort((a, b) => at(b, now) - at(a, now)),
    posted: by("posted").sort((a, b) => at(b, now) - at(a, now)),
    cancelled: by("cancelled").sort((a, b) => at(b, now) - at(a, now)),
  };
}

/** The same time of day on another day (local time). */
export function moveToDay(iso: string, day: Date): string {
  const t = new Date(iso);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), t.getHours(), t.getMinutes(), t.getSeconds()).toISOString();
}

export const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** Monday of the week that holds this day. */
export const weekStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Month view: whole weeks (Monday first) covering the month. */
export function monthDays(year: number, month: number): Date[] {
  const first = new Date(year, month, 1), start = weekStart(first);
  const rows = Math.ceil((((first.getDay() + 6) % 7) + new Date(year, month + 1, 0).getDate()) / 7);
  return Array.from({ length: rows * 7 }, (_, i) => addDays(start, i));
}
/** When an item shows on the calendar: its time, or now for one that goes as soon as it's approved. */
export const itemDate = (x: PostItem, now = Date.now()) => new Date(at(x, now));
