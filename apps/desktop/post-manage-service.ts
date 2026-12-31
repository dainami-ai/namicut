/**
 * Managing posts a service already scheduled (Blotato): move, edit, unschedule, and sync with what the
 * service says. A person's action runs at once; an agent's waits in the Posts queue as a "change" when Ask before
 * posting is on. What each connection can do comes from provider-manage.ts (the contract), never from its kind here.
 */
import type { PageApp } from "../../packages/project-core/page";
import { moveToDay, SCHEDULE_CHANGE_LEAD_MS, type Change } from "../../packages/project-core/post-queue";
import type { PayloadPost, Post, ReviewPayload, ReviewRef } from "../../packages/project-core/posts";
import { readPosts, recordPost } from "../../packages/project-core/project-home";
import { rowOf } from "../../packages/project-core/publish-pack";
import type { Review } from "./post-queue";
import { can, cancelScheduled, editScheduled, goneScheduled, listScheduled, managed, matchBlotato, moveScheduled, type Scheduled } from "./provider-manage";
import { PROVIDER_NAME, targetFor, pollProvider, type ProviderKind, type ProviderSender } from "./providers";
import type { Sender } from "./publishing";

export type ManageAction = Change["action"];
type PostEditPayload = { payload: ReviewPayload; packVersion: number };
export type ManageDeps = {
  senders: { get(id: string): Promise<Sender>; key(id: string): Promise<string>; list(): Promise<Sender[]> };
  emit: (e: any) => void;
  /** The send as the pack has it now, for these accounts (what an edit sends). */
  payloadFor: (directory: string, projectName: string, reviewId: string, posts: { app: PageApp; account?: string }[], when: string) => Promise<PostEditPayload>;
  /** The text a send went out with, when the queue still has it (helps find a Blotato schedule id). */
  sentText: (reviewId: string, app: PageApp, account?: string) => string | undefined;
  /** The queue's copy of a send changed (an edit or a new time): keep the review sheet in step. */
  updated: (reviewId: string, change: { when?: string; posts?: PayloadPost[]; packVersion?: number }) => void;
};

const ref = (p: Post): ReviewRef => ({ id: p.reviewId, packVersion: p.packVersion, exportId: p.exportId, apps: [p.account ? `${p.app}|${p.account}` : p.app], again: true, senderKind: p.senderKind,
  ...(p.senderName ? { senderName: p.senderName, senderId: p.senderId } : {}), by: p.by, ...(p.agent ? { agent: p.agent } : {}), ...(p.batch ? { batch: p.batch } : {}) });
const asProvider = (s: Sender): ProviderSender => ({ kind: s.kind as ProviderKind, name: s.name, targets: s.targets ?? {}, apps: s.apps });
const unresolved = "Couldn’t confirm the schedule. This post may still publish. Check Blotato before trying again.";
const acct = (p: Post) => (p.account ? { account: p.account } : {});
/** A post still waiting at its service. Within the last 2 minutes it may be publishing, so it is left alone. */
const upcoming = (p: Post, now = Date.now()) => p.status === "scheduled" && !!p.scheduledAt && Date.parse(p.scheduledAt) > now + SCHEDULE_CHANGE_LEAD_MS;

export function postManager(d: ManageDeps) {
  function wanted(sender: Sender, p: Post) {
    const t = targetFor(asProvider(sender), p);
    return { app: p.app, accountId: t?.account ?? "", place: t?.page, at: p.scheduledAt!, text: d.sentText(p.reviewId, p.app, p.account) };
  }

  /** Resolve an ID-only submission or an old preview. Never use a preview for a destructive action. */
  async function confirm(directory: string, p: Post, key: string) {
    // A stored time is for display only. After an ambiguous lookup, the intended
    // post can move and leave a different post alone at the old time.
    if (p.scheduleId) return true;
    if (!p.externalId) return false;
    const [status] = await pollProvider("blotato", key, [{ app: p.app, ...acct(p), id: p.externalId }]);
    if (status?.status === "live" || status?.status === "failed") {
      const final = await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: status.status, url: status.url, error: status.error }, p);
      Object.assign(p, final);
      return false;
    }
    if (status?.status !== "scheduled" || !status.scheduledAt) return false;
    if (p.confirmedTime && status.scheduledAt === p.scheduledAt) return true;
    const saved = await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: "scheduled", scheduledAt: status.scheduledAt, confirmedTime: true }, p);
    Object.assign(p, saved);
    return true;
  }

  /** The scheduled apps of one send. */
  async function sendOf(directory: string, reviewId: string) {
    const posts = (await readPosts(directory)).posts.filter((p) => p.reviewId === reviewId && p.status === "scheduled");
    if (!posts.length) throw new Error("Nothing of this post is scheduled any more.");
    if (posts.some(p => p.senderKind === "blotato" && !p.scheduleId)) {
      const before = posts.map(p => p.scheduledAt);
      await learnIds(directory, reviewId);
      const current = (await readPosts(directory)).posts.filter(p => p.reviewId === reviewId && p.status === "scheduled");
      if (current.length !== posts.length || current.some((p, i) => p.scheduledAt !== before[i])) {
        throw new Error("The schedule changed. Review the new time before continuing.");
      }
      return current;
    }
    return posts;
  }
  async function connection(posts: Post[], action: ManageAction) {
    const kind = posts[0].senderKind;
    if (!can(kind, action) || !managed(kind) || !posts[0].senderId) throw new Error(`${posts[0].senderName || "This connection"} can't ${action === "cancel" ? "unschedule" : action === "move" ? "move" : "change"} a post after it's scheduled.`);
    if (posts.some(p => !p.scheduledAt)) throw new Error(unresolved);
    if (!posts.every((p) => upcoming(p))) throw new Error("It goes out within two minutes, so it can't be changed any more.");
    const senderId = posts[0].senderId;
    const sender = await d.senders.get(senderId);
    if (sender.id !== senderId || sender.kind !== kind || posts.some((p) => p.senderId !== senderId || p.senderKind !== kind)) {
      throw new Error("The saved connection no longer matches this scheduled post.");
    }
    const key = await d.senders.key(sender.id);
    if (!key) throw new Error(`${sender.name} has no key. Add it in Settings → Integrations.`);
    return { sender, key, kind };
  }
  // sendOf resolves all missing IDs before validating a change or making a management request.
  function items(posts: Post[]): Item[] {
    return posts.map(post => {
      if (!post.scheduleId) throw new Error(unresolved);
      return { post, app: post.app, ...acct(post), id: post.scheduleId };
    });
  }
  type Item = { post: Post; app: PageApp; account?: string; id: string };
  const done = (list: Item[], ok: string[]) => list.filter((x) => ok.includes(x.id)).map((x) => x.post);

  /** Moves a scheduled send to a new time at its service, then records the new time. */
  async function move(directory: string, projectId: string, reviewId: string, when: string) {
    const posts = await sendOf(directory, reviewId);
    if (!(Date.parse(when) > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
    const { sender, key, kind } = await connection(posts, "move");
    const list = items(posts);
    const r = await moveScheduled(kind, key, list.map((x) => x.id), when);
    for (const p of done(list, r.done)) await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: "scheduled", scheduledAt: new Date(when).toISOString() });
    if (r.done.length) d.updated(reviewId, { when: new Date(when).toISOString() });
    d.emit({ type: "posts", projectId });
    if (r.error) throw new Error(r.error);
    return { when: new Date(when).toISOString(), apps: posts.map((p) => p.app) };
  }
  /** Calendar drag: the same time of day on another day. */
  async function moveToDate(directory: string, projectId: string, reviewId: string, day: Date) {
    const posts = await sendOf(directory, reviewId);
    return move(directory, projectId, reviewId, moveToDay(posts[0].scheduledAt!, day));
  }
  /** Sends the pack's current text (and a new time, if given) to the scheduled posts. */
  async function edit(directory: string, projectId: string, projectName: string, reviewId: string, when?: string | null, approved?: PostEditPayload) {
    const posts = await sendOf(directory, reviewId);
    if (when && !(Date.parse(when) > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
    const { sender, key, kind } = await connection(posts, "edit");
    const at = when ? new Date(when).toISOString() : posts[0].scheduledAt!;
    const { payload, packVersion } = approved ?? await d.payloadFor(directory, projectName, reviewId, posts.map((p) => ({ app: p.app, ...acct(p) })), at);
    const list = items(posts);
    const r = await editScheduled(kind, asProvider(sender), key, list.map(({ post: _p, ...x }) => x), payload, when ? at : undefined);
    const accepted = done(list, r.done);
    if (when) for (const p of accepted) await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: "scheduled", scheduledAt: at });
    const confirmed = payload.posts.filter((p) => accepted.some((x) => rowOf(x) === rowOf(p)));
    if (accepted.length) d.updated(reviewId, { posts: confirmed, ...(accepted.length === list.length ? { packVersion, ...(when ? { when: at } : {}) } : {}) });
    d.emit({ type: "posts", projectId });
    if (r.error) throw new Error(r.error);
    return { when: at, apps: posts.map((p) => p.app) };
  }
  /** Unschedule: removed at the service, the records become cancelled and the apps can be posted again. */
  async function cancel(directory: string, projectId: string, reviewId: string) {
    const posts = await sendOf(directory, reviewId);
    const { sender, key, kind } = await connection(posts, "cancel");
    const list = items(posts);
    const r = await cancelScheduled(kind, key, list.map((x) => x.id));
    for (const p of done(list, r.done))
      await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: "cancelled", error: `Unscheduled at ${PROVIDER_NAME[kind]}.` });
    d.emit({ type: "posts", projectId });
    if (r.error) throw new Error(r.error);
    return { apps: posts.map((p) => p.app) };
  }

  /**
   * Sync: asks each manage-capable connection for its scheduled list and reconciles NamiCut's own records by id.
   * A new time there shows here; one the service says is gone (asked by id, and not yet due) becomes cancelled; posts NamiCut didn't make are
   * never touched. A connection whose list can't be read changes nothing.
   */
  async function sync(projects: { id: string; directory: string }[], now = Date.now()) {
    const errors: string[] = [];
    let changed = 0;
    const connections = new Map<string, { sender: Sender; kind: ProviderKind; key: string; list: Scheduled[] }>();
    const all = await Promise.all(projects.map(async (p) => ({ ...p, posts: await readPosts(p.directory).then((f) => f.posts).catch(() => [] as Post[]) })));
    const used = all.flatMap((p) => p.posts.filter((x) => x.status === "scheduled" && x.senderId && managed(x.senderKind)));
    for (const id of new Set(used.map((p) => p.senderId!))) {
      let name = "The posting service";
      try {
        const s = await d.senders.get(id);
        name = s.name;
        if (s.id !== id || !managed(s.kind) || !used.some((p) => p.senderId === id && p.senderKind === s.kind)) continue;
        const key = await d.senders.key(s.id);
        if (!key) continue;
        connections.set(id, { sender: s, kind: s.kind, key, list: await listScheduled(s.kind, key) });
      } catch (e: any) {
        const said = e instanceof Error ? e.message : String(e);
        errors.push(e?.name === "AbortError" ? `${name} didn't answer in time.` : /fetch failed/i.test(said) ? `Couldn't reach ${name}. Check your internet connection.` : said);
      }
    }
    const taken = new Set(all.flatMap(p => p.posts.flatMap(x => x.scheduleId ? [x.scheduleId] : [])));
    for (const p of all) {
      let touched = false;
      for (const [senderId, { sender, kind, key, list }] of connections) {
        const mine = p.posts.filter((x) => x.senderId === senderId && x.senderKind === kind && x.status === "scheduled" && (!x.scheduleId || upcoming(x, now)));
        if (!mine.length) continue;
        for (const x of mine) {
          let hit: Scheduled | undefined, adopt: Partial<Post> = {};
          if (x.scheduleId) hit = list.find((y) => y.id === x.scheduleId);
          else {
            const before = x.scheduledAt;
            const verified = await confirm(p.directory, x, key);
            if (before !== x.scheduledAt || x.status !== "scheduled") touched = true;
            if (!verified || !upcoming(x, now)) continue;
            const [id] = matchBlotato(list, [wanted(sender, x)], taken);
            if (!id) continue; // not found yet: never cancel a post NamiCut can't tell apart
            hit = list.find((y) => y.id === id);
            adopt = { scheduleId: id };
          }
          if (!hit) {
            // Missing from the list is not proof: only the service saying "no such post" for this id unschedules it here.
            const id = x.scheduleId;
            if (!id || !(await goneScheduled(kind, key, id).catch(() => false))) continue;
            await recordPost(p.directory, ref(x), { app: x.app, ...acct(x), status: "cancelled", error: `Removed at ${PROVIDER_NAME[kind]}.` }, x);
            touched = true;
          } else if (Date.parse(hit.at) !== Date.parse(x.scheduledAt!) || adopt.scheduleId) {
            await recordPost(p.directory, ref(x), { app: x.app, ...acct(x), status: "scheduled", scheduledAt: hit.at, ...(adopt.scheduleId ? { scheduleId: adopt.scheduleId } : {}) }, x);
            if (Date.parse(hit.at) !== Date.parse(x.scheduledAt!)) d.updated(x.reviewId, { when: hit.at });
            touched = true;
          }
        }
      }
      if (touched) { changed++; d.emit({ type: "posts", projectId: p.id }); }
    }
    return { changed, ...(errors.length ? { error: errors[0] } : {}) };
  }

  /** Runs one action (a person's, or an approved agent change). */
  async function run(directory: string, projectId: string, projectName: string, reviewId: string, action: ManageAction, when?: string | null, approved?: PostEditPayload) {
    if (action === "cancel") return cancel(directory, projectId, reviewId);
    if (action === "move") {
      if (!when) throw new Error("Say when to move it to (when: an ISO time).");
      return move(directory, projectId, reviewId, when);
    }
    return edit(directory, projectId, projectName, reviewId, when, approved);
  }
  /** A change an agent asked for: the target send's facts, checked before it waits in the queue. */
  async function prepareChange(directory: string, reviewId: string, action: ManageAction, when?: string | null): Promise<{ posts: Post[]; change: Omit<Change, "target"> }> {
    const posts = await sendOf(directory, reviewId);
    if (!can(posts[0].senderKind, action)) throw new Error(`${posts[0].senderName || "This connection"} can't ${action === "cancel" ? "unschedule" : action} a post after it's scheduled.`);
    if (posts.some(p => !p.scheduledAt)) throw new Error(unresolved);
    if (!posts.every((p) => upcoming(p))) throw new Error("It goes out within two minutes, so it can't be changed any more.");
    if (action === "move" && !when) throw new Error("Say when to move it to (when: an ISO time).");
    const to = when ? new Date(when) : null;
    if (to && !(to.getTime() > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
    const schedules = posts.map(p => [rowOf(p), p.scheduleId, p.scheduledAt]).sort();
    return { posts, change: { action, schedules: JSON.stringify(schedules), from: posts[0].scheduledAt ?? null, to: action === "cancel" ? null : to ? to.toISOString() : posts[0].scheduledAt ?? null } };
  }
  /** Right after Blotato schedules a send: find and save each app's schedule id (a miss is retried by the next sync or action). */
  async function learnIds(directory: string, reviewId: string) {
    const posts = (await readPosts(directory)).posts.filter((p) => p.reviewId === reviewId && p.status === "scheduled" && p.senderKind === "blotato" && !p.scheduleId && p.senderId);
    if (!posts.length) return;
    const sender = await d.senders.get(posts[0].senderId!);
    if (sender.id !== posts[0].senderId || sender.kind !== "blotato" || posts.some((p) => p.senderId !== sender.id)) throw new Error(unresolved);
    const key = await d.senders.key(sender.id);
    if (!key) throw new Error(unresolved);
    const confirmed: Post[] = [];
    for (const p of posts) if (await confirm(directory, p, key)) confirmed.push(p);
    if (!confirmed.length) throw new Error(unresolved);
    const list = await listScheduled("blotato", key);
    const taken = new Set((await readPosts(directory)).posts.flatMap(p => p.scheduleId ? [p.scheduleId] : []));
    const found = matchBlotato(list, confirmed.map(p => wanted(sender, p)), taken);
    for (const [i, p] of confirmed.entries()) {
      const id = found[i];
      if (id) await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: "scheduled", scheduleId: id }, p);
    }
    if (posts.length !== confirmed.length || found.some(id => !id)) throw new Error(unresolved);
  }
  return { move, moveToDate, edit, cancel, sync, run, prepareChange, learnIds, payloadFor: d.payloadFor };
}
export type PostManager = ReturnType<typeof postManager>;
/** Tells whether a queue item is an agent's change to a scheduled post (not a send). */
export const isChange = (r: Review) => !!r.change;
