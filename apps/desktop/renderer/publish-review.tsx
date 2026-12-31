import React, { useEffect, useState } from "react";
import type { PageApp } from "../../../packages/project-core/page";
import { APP_RULES, appName } from "../../../packages/project-core/publish-pack";
import type { Pack } from "../../../packages/project-core/publish-pack";
import { type PayloadPost, type Post, type ReviewPayload } from "../../../packages/project-core/posts";
import type { Route } from "../../../packages/project-core/post-fields";
import { handItems, rowFromPost } from "../../../packages/project-core/hand-list";
import type { Change } from "../../../packages/project-core/post-queue";
import { AppIcon } from "./app-logos";
import { HandListDialog, UploadButton, type HandSection } from "./hand-list";
import { onApp } from "./app-events";

/* What the main process tells the screen about a review (no file paths). */
export type ReviewView = {
  id: string; projectId: string; projectName: string;
  senderKind: "agent" | "manual" | "custom" | "webhook" | "blotato"; senderId?: string; senderName?: string; agent?: string; requestedBy: "user" | "agent";
  delivery?: { state: "sending" | "done" | "failed"; status?: number; ms?: number; error?: string };
  /** The send's rows: an app, or app|account for one account of it. */
  apps: string[]; skipped: { app: PageApp; reason: string }[]; when: string | null; /** At each account's next free slot (when is then null). */ slot?: true; again: boolean;
  packVersion: number; approvalKey: string; exportId: string; payload: ReviewPayload;
  status: "waiting" | "approved" | "skipped" | "stale"; createdAt: string; approvedAt?: string;
  change?: Change; batch?: string;
};

/** Posts and reviews for one project, kept live from main-process events. */
export function usePublishing(projectId: string) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [reviews, setReviews] = useState<ReviewView[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => {
      void window.nami.call("posts", { projectId }).then((p: Post[]) => live && setPosts(p)).catch(() => {});
      void window.nami.call("reviewList").then((r: ReviewView[]) => live && setReviews(r)).catch(() => {});
    };
    load();
    const off = onApp((e: any) => {
      if (e.projectId !== projectId) return;
      if (e.type === "posts") load();
      if (e.type === "review") setReviews((list) => [...list.filter((r) => r.id !== e.review.id), e.review].filter((r) => r.status !== "skipped"));
    });
    return () => { live = false; off(); };
  }, [projectId]);
  return { posts, reviews };
}

export { AppIcon };
/** "Tue 22 Dec · 9:00" */
export const whenText = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "")} · ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});

/** A send's record for one of its posts: the same account, or (from before accounts) the app's only one. */
export const recordOf = (posts: Post[], reviewId: string, x: { app: PageApp; account?: string }) =>
  posts.find((r) => r.reviewId === reviewId && r.app === x.app && (r.account ?? "") === (x.account ?? "")) ?? posts.find((r) => r.reviewId === reviewId && r.app === x.app && !r.account);
/**
 * The badge a row shows once it has been sent for this video. `to` is where a row without an account posts now;
 * a record from before accounts counts for the row without one.
 */
export function sentBadge(posts: Post[], exportId: string | null, row: { app: PageApp; account?: string }, to?: string | null): React.ReactNode {
  // The newest record for this account and video, failed ones too, so a failed send shows.
  const account = row.account ?? to ?? undefined;
  const p = posts.filter((x) => x.exportId === exportId && x.app === row.app && ((!!account && x.account === account) || (!row.account && !x.account))).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).at(-1);
  if (!p) return null;
  if (p.status === "live") return p.url
    ? <button className="pack-badge ok" onClick={(e) => { e.stopPropagation(); openLink(p.url!); }}>Posted ↗</button>
    : <span className="pack-badge ok">Posted</span>;
  if (p.status === "failed") return <span className="pack-badge bad" title={p.error}>Failed</span>;
  if (p.status === "cancelled") return null;
  if (p.status === "scheduled") return <span className="pack-badge warn">{p.scheduledAt ? whenText(p.scheduledAt) : "Checking time"}</span>;
  return <span className="pack-badge">{p.status === "sending" ? "Sending…" : "Sent"}</span>;
}

/* ---------- After Post: how each app went, and the hand list ---------- */

const STATUS: Record<string, [string, string]> = {
  live: ["Live", "ok"], scheduled: ["Scheduled", "warn"], failed: ["Failed", "bad"], unknown: ["Unknown", ""], sending: ["Sending…", ""], cancelled: ["Unscheduled", ""],
};
const statusBadge = (rec: Post | undefined) => {
  if (!rec) return undefined;
  const [text, tone] = STATUS[rec.status] ?? ["Sent", ""];
  return <span className={`pack-badge ${tone}`}>{text}</span>;
};

/**
 * Opens after pressing Post. By hand: the hand list with every file and text, and Mark posted. Through a service:
 * each app's result, with what is left for you to add once it is live. Approving agents' posts lives on the Posts page.
 */
export function PostResultDialog({ review, posts, vertical, onClose, setError }: {
  review: ReviewView; posts: Post[]; vertical: boolean; onClose: () => void; setError: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [pack, setPack] = useState<Pack | null>(null);
  useEffect(() => {
    let live = true;
    void window.nami.call("pack", { projectId: review.projectId }).then((r: { pack: Pack }) => live && setPack(r.pack)).catch(() => {});
    return () => { live = false; };
  }, [review.projectId]);
  const p = review.payload;
  const manual = review.senderKind === "manual";
  const route: Route | null = review.senderKind === "agent" ? null : review.senderKind;
  const mark = (x: PayloadPost) => {
    setBusy(true);
    void window.nami.call("postManual", { reviewId: review.id, app: x.app, ...(x.account ? { account: x.account } : {}) })
      .catch((e) => setError(String(e).replace(/^Error: /, ""))).finally(() => setBusy(false));
  };
  // The list shows what really went out: the sent post, with the pack's titles and covers around it.
  const base: Pack = { ...(pack ?? { version: 0, updatedAt: "", covers: [], titles: [], apps: [], blocks: [], for: {} }), videoExportId: p.video.exportId };
  const sections: HandSection[] = p.posts.map((x) => {
    const rec = recordOf(posts, review.id, x);
    const items = route && pack && rec?.status !== "failed" && rec?.status !== "unknown" ? handItems(route, base, rowFromPost(base, x)) : [];
    const markButton = !rec && <button className="post-button" disabled={busy} onClick={() => mark(x)}>Mark posted</button>;
    return {
      key: `${x.app}|${x.account ?? ""}`, app: x.app, accountName: x.accountName, items,
      badge: manual ? (rec ? <span className="pack-badge ok">Posted</span> : undefined) : statusBadge(rec),
      error: rec?.error && (rec.status === "failed" || rec.status === "unknown") ? rec.error : undefined,
      actions: p.posts.length > 1 && (manual || items.length > 0) ? <><UploadButton app={x.app} />{manual && markButton}</> : undefined,
    };
  });
  const one = p.posts.length === 1 ? p.posts[0] : null;
  const oneRec = one ? recordOf(posts, review.id, one) : undefined;
  const finish = !manual && !!route && !!one && review.delivery?.state === "done" && sections[0].items.length > 0;
  const title = manual ? "Post by hand" : finish ? `Finish on ${appName(one!.app, vertical)}` : route
    ? (review.delivery?.state === "sending" || !review.delivery ? "Sending…" : review.delivery.state === "done" ? "Sent" : p.posts.some((x) => recordOf(posts, review.id, x)?.status === "failed") ? "Send failed" : "Not sure it sent")
    : "Approved";
  const done = <button className="post-button home-primary" onClick={onClose}>Done</button>;
  const footer = one && (manual || finish) ? (
    <><UploadButton app={one.app} /><span className="hl-sp" />
      {manual && !oneRec ? <button className="post-button home-primary" disabled={busy} onClick={() => mark(one)}>Mark posted</button> : done}</>
  ) : <><span className="hl-sp" />{done}</>;
  return (
    <HandListDialog projectId={review.projectId} title={title} vertical={vertical} sections={sections} footer={footer} setError={setError} onClose={onClose}
      badge={finish ? statusBadge(oneRec) : manual && one && oneRec ? <span className="pack-badge ok">Posted</span> : undefined}
      note={route && !manual && !sections.some(s => s.error) ? review.delivery?.error : undefined} />
  );
}

export { APP_RULES };
