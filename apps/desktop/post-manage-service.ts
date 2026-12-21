/**
 * Managing posts a service already scheduled (Blotato, Upload-Post): move, edit, unschedule, and sync with what the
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
import { PROVIDER_NAME, targetFor, type ProviderKind, type ProviderSender } from "./providers";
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
/** A record's account at Blotato: the one its channel key names, or (from before accounts) the app's first. */
const accountId = (s: Sender, p: Post) => targetFor(asProvider(s), p)?.account ?? "";
const acct = (p: Post) => (p.account ? { account: p.account } : {});
/** Upload-Post profiles a connection posts through. */
export const profilesOf = (s: Sender) => [...new Set(Object.values(s.targets ?? {}).flatMap((l) => (l ?? []).flatMap((t) => (t.profile ? [t.profile] : []))))];
const jobOf = (p: Post) => (p.externalId?.startsWith("job:") ? p.externalId.slice(4) : null);
/** A post still waiting at its service. Within the last 2 minutes it may be publishing, so it is left alone. */
const upcoming = (p: Post, now = Date.now()) => p.status === "scheduled" && !!p.scheduledAt && Date.parse(p.scheduledAt) > now + SCHEDULE_CHANGE_LEAD_MS;

export function postManager(d: ManageDeps) {
  /** The scheduled apps of one send. */
  async function sendOf(directory: string, reviewId: string) {
    const posts = (await readPosts(directory)).posts.filter((p) => p.reviewId === reviewId && p.status === "scheduled");
    if (!posts.length) throw new Error("Nothing of this post is scheduled any more.");
    return posts;
  }
  async function connection(posts: Post[], action: ManageAction) {
    const kind = posts[0].senderKind;
    if (!can(kind, action) || !managed(kind) || !posts[0].senderId) throw new Error(`${posts[0].senderName || "This connection"} can't ${action === "cancel" ? "unschedule" : action === "move" ? "move" : "change"} a post after it's scheduled.`);
    if (!posts.every((p) => upcoming(p))) throw new Error("It goes out within two minutes, so it can't be changed any more.");
    const senderId = posts[0].senderId;
    const sender = await d.senders.get(senderId);
    if (sender.id !== senderId || sender.kind !== kind || posts.some((p) => p.senderId !== senderId || p.senderKind !== kind)) {
      throw new Error("The saved connection no longer matches this scheduled post.");
    }
    const key = await d.senders.key(sender.id);
    if (!key) throw new Error(`${sender.name} has no key. Add it in Settings → Posting.`);
    return { sender, key, kind };
  }
  /** Each account's id at the service. Blotato ids are looked up in its schedule list once and saved on the record. */
  async function ids(kind: ProviderKind, sender: Sender, key: string, directory: string, posts: Post[]) {
    if (kind === "upload-post") {
      const out = posts.map((p) => ({ post: p, app: p.app, ...acct(p), id: jobOf(p) }));
      if (out.some((x) => !x.id)) throw new Error("Upload-Post didn't give this post a job id, so NamiCut can't change it.");
      return out as Item[];
    }
    const missing = posts.filter((p) => !p.scheduleId);
    if (missing.length) {
      const found = matchBlotato(await listScheduled(kind, key), missing.map((p) => ({ app: p.app, accountId: accountId(sender, p), at: p.scheduledAt!, text: d.sentText(p.reviewId, p.app, p.account) })));
      for (const [i, p] of missing.entries()) {
        const id = found[i];
        if (!id) throw new Error("Blotato doesn't show this post in its schedule. It may have gone out or been removed there.");
        p.scheduleId = id;
        await recordPost(directory, ref(p), { app: p.app, ...acct(p), status: p.status, scheduleId: id });
      }
    }
    return posts.map((p): Item => ({ post: p, app: p.app, ...acct(p), id: p.scheduleId! }));
  }
  type Item = { post: Post; app: PageApp; account?: string; id: string };
  const done = (list: Item[], ok: string[]) => list.filter((x) => ok.includes(x.id)).map((x) => x.post);

  /** Moves a scheduled send to a new time at its service, then records the new time. */
  async function move(directory: string, projectId: string, reviewId: string, when: string) {
    const posts = await sendOf(directory, reviewId);
    if (!(Date.parse(when) > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
    const { sender, key, kind } = await connection(posts, "move");
    const list = await ids(kind, sender, key, directory, posts);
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
    const list = await ids(kind, sender, key, directory, posts);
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
    const list = await ids(kind, sender, key, directory, posts);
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
        connections.set(id, { sender: s, kind: s.kind, key, list: await listScheduled(s.kind, key, profilesOf(s)) });
      } catch (e: any) {
        const said = e instanceof Error ? e.message : String(e);
        errors.push(e?.name === "AbortError" ? `${name} didn't answer in time.` : /fetch failed/i.test(said) ? `Couldn't reach ${name}. Check your internet connection.` : said);
      }
    }
    for (const p of all) {
      let touched = false;
      for (const [senderId, { sender, kind, key, list }] of connections) {
        const mine = p.posts.filter((x) => x.senderId === senderId && x.senderKind === kind && upcoming(x, now));
        if (!mine.length) continue;
        const taken = new Set(p.posts.map((x) => x.scheduleId).filter(Boolean) as string[]);
        for (const x of mine) {
          let hit: Scheduled | undefined, adopt: Partial<Post> = {};
          if (kind === "upload-post") {
            const job = jobOf(x);
            hit = job ? list.find((y) => y.id === job) : list.find((y) => y.externalId === x.reviewId);
            if (hit && !job) adopt = { externalId: `job:${hit.id}` };
            if (!hit && !job) continue;
          } else if (x.scheduleId) hit = list.find((y) => y.id === x.scheduleId);
          else {
            const [id] = matchBlotato(list, [{ app: x.app, accountId: accountId(sender, x), at: x.scheduledAt!, text: d.sentText(x.reviewId, x.app, x.account) }], taken);
            if (!id) continue; // not found yet: never cancel a post NamiCut can't tell apart
            hit = list.find((y) => y.id === id);
            adopt = { scheduleId: id };
          }
          if (!hit) {
            // Missing from the list is not proof: only the service saying "no such post" for this id unschedules it here.
            const id = kind === "upload-post" ? jobOf(x) : x.scheduleId;
            if (!id || !(await goneScheduled(kind, key, id).catch(() => false))) continue;
            await recordPost(p.directory, ref(x), { app: x.app, ...acct(x), status: "cancelled", error: `Removed at ${PROVIDER_NAME[kind]}.` });
            touched = true;
          } else if (Date.parse(hit.at) !== Date.parse(x.scheduledAt!) || adopt.externalId || adopt.scheduleId) {
            await recordPost(p.directory, ref(x), { app: x.app, ...acct(x), status: "scheduled", scheduledAt: hit.at, ...(adopt.externalId ? { externalId: adopt.externalId } : {}), ...(adopt.scheduleId ? { scheduleId: adopt.scheduleId } : {}) });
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
    if (!posts.every((p) => upcoming(p))) throw new Error("It goes out within two minutes, so it can't be changed any more.");
    if (action === "move" && !when) throw new Error("Say when to move it to (when: an ISO time).");
    const to = when ? new Date(when) : null;
    if (to && !(to.getTime() > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
    return { posts, change: { action, from: posts[0].scheduledAt ?? null, to: action === "cancel" ? null : to ? to.toISOString() : posts[0].scheduledAt ?? null } };
  }
  /** Right after Blotato schedules a send: find and save each app's schedule id (a miss is retried by the next sync or action). */
  async function learnIds(directory: string, reviewId: string) {
    const posts = (await readPosts(directory)).posts.filter((p) => p.reviewId === reviewId && p.status === "scheduled" && p.senderKind === "blotato" && !p.scheduleId && p.senderId);
    if (!posts.length) return;
    const sender = await d.senders.get(posts[0].senderId!);
    if (sender.id !== posts[0].senderId || sender.kind !== "blotato" || posts.some((p) => p.senderId !== sender.id)) return;
    const key = await d.senders.key(sender.id);
    if (key) await ids("blotato", sender, key, directory, posts).catch(() => {});
  }
  return { move, moveToDate, edit, cancel, sync, run, prepareChange, learnIds, payloadFor: d.payloadFor };
}
export type PostManager = ReturnType<typeof postManager>;
/** Tells whether a queue item is an agent's change to a scheduled post (not a send). */
export const isChange = (r: Review) => !!r.change;
