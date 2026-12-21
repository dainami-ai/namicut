/**
 * The Posts page: every post across the workspace as one item per send, in three groups
 * (To approve · Scheduled · Posted), plus the calendar maths for Week and Month.
 */
import type { PageApp } from "./page";
import type { Post } from "./posts";

export type PostState = "waiting" | "scheduled" | "posted";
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
};
export type WaitingSend = { id: string; projectId: string; projectName: string; apps: PageApp[]; when: string | null; agent?: string; packVersion: number; status: string; createdAt: string };

/** One item per send from post records (failed apps left out) and the queue: waiting sends, and approved ones with a time still to come that no app has reported on yet. */

export function postItems(projects: { id: string; name: string; posts: Post[]; picture?: string }[], waiting: WaitingSend[], now = Date.now()): PostItem[] {
  const out: PostItem[] = [];
  const pictures = new Map(projects.map((p) => [p.id, p.picture]));
  const reported = new Set(projects.flatMap((p) => p.posts.map((x) => x.reviewId)));
  for (const w of waiting)
    if (w.status === "approved" && w.when && Date.parse(w.when) > now && !reported.has(w.id))
      out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state: "scheduled", when: w.when, apps: w.apps });
  for (const w of waiting)
    if (w.status === "waiting" || w.status === "stale")
      out.push({ id: w.id, projectId: w.projectId, projectName: w.projectName, state: "waiting", when: w.when, apps: w.apps, packVersion: w.packVersion,
        ...(w.agent ? { agent: w.agent } : {}), ...(w.status === "stale" ? { stale: true } : {}) });
  for (const p of projects) {
    const sends = new Map<string, Post[]>();
    for (const x of p.posts) if (x.status !== "failed") sends.set(x.reviewId, [...(sends.get(x.reviewId) ?? []), x]);
    for (const [id, list] of sends) {
      const scheduled = list.filter((x) => x.status === "scheduled" && x.scheduledAt);
      const times = (scheduled.length ? scheduled : list).map((x) => x.scheduledAt ?? x.createdAt).sort();
      out.push({
        id, projectId: p.id, projectName: p.name, state: scheduled.length ? "scheduled" : "posted",
        when: scheduled.length ? times[0] : times.at(-1)!, apps: [...new Set(list.map((x) => x.app))],
        ...(list.every((x) => x.senderKind === "manual") ? { byHand: true } : {}),
      });
    }
  }
  for (const x of out) { const pic = pictures.get(x.projectId); if (pic) x.picture = pic; }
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
