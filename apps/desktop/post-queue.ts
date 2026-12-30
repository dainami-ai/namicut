/**
 * The Posts queue: every send NamiCut knows about, waiting for approval or on its way, kept in post-queue.json in
 * user data so waiting posts survive a restart. Post records themselves stay in each project's posts.nami.json.
 */
import { moveFile } from "../../packages/project-core/files";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { PageApp } from "../../packages/project-core/page";
import type { Post, ReviewPayload, SenderKindAll } from "../../packages/project-core/posts";
import { rowOf } from "../../packages/project-core/publish-pack";
import { unrecordedRows, type Change } from "../../packages/project-core/post-queue";

export type Review = {
  approvalId?: string;
  id: string; projectId: string; directory: string; projectName: string;
  senderKind: SenderKindAll; senderId?: string; senderName?: string; destinationVersion?: string;
  by: "user" | "agent"; agent?: string; requestedBy: "user" | "agent";
  delivery?: { state: "sending" | "done" | "failed"; status?: number; ms?: number; error?: string };
  /** The send's rows: an app, or app|account (a channel key) for one account of it. */
  apps: string[]; skipped: { app: PageApp; reason: string }[]; when: string | null; again: boolean;
  /** At each account's next free slot (when is then null). */
  slot?: true;
  packVersion: number; exportId: string; payload: ReviewPayload; videoPath: string; coverPath: string | null;
  /** waiting → approved, or skipped (nothing posted). stale = it can't go out as it is (its video or apps changed). */
  status: "waiting" | "approved" | "skipped" | "stale"; createdAt: string; approvedAt?: string;
  /** An agent's change to a scheduled send (move, edit or unschedule), not a send of its own. */
  change?: Change;
  /** The press of Post or Schedule this send came from (one press can make several sends, one per connection). */
  batch?: string;
};
/** What the screen gets: everything but absolute paths. */
export function reviewView(review: Review) {
  const { approvalId: _owner, directory: _d, videoPath: _v, coverPath: _c, destinationVersion: _version, ...r } = review;
  return { ...r, approvalKey: reviewApprovalKey(review) };
}

/** A version of what the person is approving, including changes that do not update the pack. */
export function reviewApprovalKey(r: Pick<Review, "id" | "packVersion" | "apps" | "payload" | "change" | "senderKind" | "senderId" | "destinationVersion">) {
  return createHash("sha256").update(JSON.stringify([r.id, r.packVersion, r.apps, r.payload, r.change, r.senderKind, r.senderId, r.destinationVersion])).digest("hex");
}

export function checkReviewApproval(r: Review, seen: string) {
  if (r.status !== "waiting") throw new Error(r.status === "stale" ? "This post can't go out as it is: its video or apps changed. Edit it, or Skip." : `This post is ${r.status}`);
  if (seen !== reviewApprovalKey(r)) throw new Error("This post changed since you looked at it. Look again.");
}

/** Any report ends the original send instruction for that account, including a failure that needs a new retry. */
export function outstandingAgentPosts(r: Review, records: Post[]) {
  if (r.senderKind !== "agent" || r.status !== "approved") return [];
  const outstanding = new Set(unrecordedRows({ id: r.id, apps: r.payload.posts.map(rowOf) }, records));
  return r.payload.posts.filter((p) => outstanding.has(rowOf(p)));
}

/** Approved and skipped sends are kept a week past their time (an agent may still ask how one went), waiting ones until decided. */
const KEEP_MS = 7 * 24 * 3600e3;

export class PostQueue {
  readonly reviews = new Map<string, Review>();
  private writing: Promise<void> = Promise.resolve();
  constructor(private dir: string) {}
  private file = () => path.join(this.dir, "post-queue.json");
  async load() {
    try {
      const list = JSON.parse(await fs.readFile(this.file(), "utf8"))?.reviews;
      if (Array.isArray(list))
        for (const r of list)
          if (r && typeof r.id === "string" && typeof r.projectId === "string" && ["waiting", "approved", "skipped", "stale"].includes(r.status)) {
            // By hand never has a time any more: a saved one with a date becomes a plain by-hand post.
            if (r.senderKind === "manual" && r.when) { r.when = null; if (r.payload) r.payload = { ...r.payload, when: null }; }
            this.reviews.set(r.id, r);
          }
    } catch (e: any) { if (e.code !== "ENOENT") console.error("post queue", e); }
  }
  waiting() { return [...this.reviews.values()].filter((r) => r.status === "waiting" || r.status === "stale"); }
  /** Saves after any change; writes run one at a time. */
  save() {
    const now = Date.now();
    for (const [id, r] of this.reviews)
      // A by-hand post scheduled further out than a week stays until its day has come.
      if (r.status !== "waiting" && r.status !== "stale" && now - Math.max(Date.parse(r.approvedAt ?? r.createdAt), r.when ? Date.parse(r.when) || 0 : 0) > KEEP_MS) this.reviews.delete(id);
    const body = JSON.stringify({ schemaVersion: 1, reviews: [...this.reviews.values()] }, null, 1);
    this.writing = this.writing.then(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      const tmp = this.file() + "." + randomUUID() + ".tmp";
      await fs.writeFile(tmp, body, { mode: 0o600 });
      await moveFile(tmp, this.file());
    }).catch((e) => console.error("post queue", e));
    return this.writing;
  }
}
