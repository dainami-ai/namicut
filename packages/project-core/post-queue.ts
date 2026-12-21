/**
 * The Posts page: every post across the workspace as one item per send, in three groups
 * (To approve · Scheduled · Posted), plus the calendar maths for Week and Month.
 */
import type { PageApp } from "./page";
import type { Post } from "./posts";

export type PostState = "waiting" | "scheduled" | "posted" | "cancelled";
/** What can still be done to a scheduled send at its service (from the connection contract). */
export type Manage = { move: boolean; edit: boolean; cancel: boolean };
/** An agent's change to a scheduled send, waiting for approval: a new time (move / edit) or Unschedule. */
export type Change = { action: "move" | "edit" | "cancel"; target: string; from: string | null; to: string | null };
export type PostItem = {
  /** The review (send) this item is: one per send, with all its apps. */
  id: string;
  projectId: string;
  projectName: string;
  state: PostState;
  /** ISO time it goes (or went) out; null = as soon as it's approved. */
  when: string | null;
  apps: PageApp[];
  /** Recorded by hand (Mark posted, or a by-hand post). */
  byHand?: boolean;
  /** Who asked (an agent's name) for a waiting post. */
  agent?: string;
  /** The pack version the waiting post shows; approving checks it is still the same. */
  packVersion?: number;
  /** A waiting post that can't go out as it is (its video or apps changed). */
  stale?: boolean;
  /** The project's picked cover (its picture's version), if any. */
  picture?: string;
  /** A scheduled send NamiCut handed to a service that can still change it. */
  manage?: Manage;
  /** The connection's name (Blotato, Upload-Post) of a send it can still change. */
  service?: string;
  /** A waiting change to a scheduled send (from an agent). */
  change?: Change;
};
export type WaitingSend = { id: string; projectId: string; projectName: string; apps: PageApp[]; when: string | null; agent?: string; packVersion: number; status: string; createdAt: string; change?: Change };

/** One item per send from post records (failed apps left out) and the queue: waiting sends, and approved ones with a time still to come that no app has reported on yet. */

export function postItems(projects: { id: string; name: string; posts: Post[]; picture?: string }[], waiting: WaitingSend[], now = Date.now(),
  can: (kind: Post["senderKind"]) => Manage = () => ({ move: false, edit: false, cancel: false })): PostItem[] {
  const out: PostItem[] = [];
  const pictures = new Map(projects.map((p) => [p.id, p.picture]));
  const reported = new Set(projects.flatMap((p) => p.posts.map((x) => x.reviewId)));
  for (const w of waiting)
    if (w.status === "approved" && !w.change && w.when && Date.parse(w.when) > now && !reported.has(w.id))
      out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state: "scheduled", when: w.when, apps: w.apps });
  for (const w of waiting)
    if (w.status === "waiting" || w.status === "stale")
      out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state: "waiting", when: w.when, apps: w.apps, packVersion: w.packVersion,
        ...(w.agent ? { agent: w.agent } : {}), ...(w.status === "stale" ? { stale: true } : {}), ...(w.change ? { change: w.change } : {}) });
  for (const p of projects) {
    const sends = new Map<string, Post[]>();
    for (const x of p.posts) if (x.status !== "failed") sends.set(x.reviewId, [...(sends.get(x.reviewId) ?? []), x]);
    for (const [id, all] of sends) {
      // A send whose every app was unscheduled shows as cancelled; otherwise its cancelled apps drop out.
      const list = all.some((x) => x.status !== "cancelled") ? all.filter((x) => x.status !== "cancelled") : all;
      const cancelled = list.every((x) => x.status === "cancelled");
      // An unscheduled send drops out once each of its apps was scheduled or posted again later: only what is still off shows.
      if (cancelled && list.every((x) => p.posts.some((y) => y.reviewId !== x.reviewId && y.app === x.app && y.status !== "failed" && y.createdAt > x.createdAt))) continue;
      const scheduled = list.filter((x) => x.status === "scheduled" && x.scheduledAt);
      const times = (scheduled.length ? scheduled : list).map((x) => x.scheduledAt ?? x.createdAt).sort();
      const future = scheduled.length === list.length && scheduled.every((x) => Date.parse(x.scheduledAt!) > now + 60_000);
      const m = can(list[0].senderKind);
      out.push({
        id, projectId: p.id, projectName: p.name, state: cancelled ? "cancelled" : scheduled.length ? "scheduled" : "posted",
        when: scheduled.length ? times[0] : times.at(-1)!, apps: [...new Set(list.map((x) => x.app))],
        ...(list.every((x) => x.senderKind === "manual") ? { byHand: true } : {}),
        ...(future && (m.move || m.edit || m.cancel) ? { manage: m, ...(list[0].senderName ? { service: list[0].senderName } : {}) } : {}),
      });
    }
  }
  for (const x of out) { const pic = pictures.get(x.projectId); if (pic) x.picture = pic; }
  return out;
}

/**
 * Apps (with their time) of sends already approved for a time still to come, before any post record exists: a by-hand
 * post waiting for its day. They count as scheduled, so pressing Schedule again never adds a second one.
 */
export function pendingApps(sends: { id: string; projectId: string; status: string; when: string | null; apps: PageApp[]; exportId?: string; change?: unknown }[],
  projectId: string, exportId: string | null, posts: { reviewId: string }[], now = Date.now()): Map<PageApp, string> {
  const out = new Map<PageApp, string>();
  if (!exportId) return out;
  const reported = new Set(posts.map((p) => p.reviewId));
  for (const s of sends)
    if (s.projectId === projectId && s.exportId === exportId && s.status === "approved" && !s.change && s.when && Date.parse(s.when) > now && !reported.has(s.id))
      for (const app of s.apps) out.set(app, s.when);
  return out;
}

const at = (x: PostItem, now: number) => (x.when ? Date.parse(x.when) : now);
/** List groups: To approve and Scheduled soonest first, Posted newest first. */
export function groupItems(items: PostItem[], now = Date.now()) {
  const by = (s: PostState) => items.filter((x) => x.state === s);
  return {
    waiting: by("waiting").sort((a, b) => at(a, now) - at(b, now)),
    scheduled: by("scheduled").sort((a, b) => at(a, now) - at(b, now)),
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
