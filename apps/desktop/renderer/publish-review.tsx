import React, { useEffect, useState } from "react";
import type { PageApp } from "../../../packages/project-core/page";
import { APP_RULES, appName } from "../../../packages/project-core/publish-pack";
import { type Post, type ReviewPayload } from "../../../packages/project-core/posts";
import type { Change } from "../../../packages/project-core/post-queue";
import { AppIcon } from "./app-logos";
import { Layer } from "./layer";
import { onApp } from "./app-events";

/* What the main process tells the screen about a review (no file paths). */
export type ReviewView = {
  id: string; projectId: string; projectName: string;
  senderKind: "agent" | "manual" | "custom" | "webhook" | "upload-post" | "blotato"; senderId?: string; senderName?: string; agent?: string; requestedBy: "user" | "agent";
  delivery?: { state: "sending" | "done" | "failed"; status?: number; ms?: number; error?: string };
  /** The send's rows: an app, or app|account for one account of it. */
  apps: string[]; skipped: { app: PageApp; reason: string }[]; when: string | null; again: boolean;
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
const copy = (text: string) => void navigator.clipboard?.writeText(text);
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
  if (p.status === "scheduled") return <span className="pack-badge warn">{p.scheduledAt ? whenText(p.scheduledAt) : "Scheduled"}</span>;
  return <span className="pack-badge">{p.status === "sending" ? "Sending…" : "Sent"}</span>;
}

/** Built-in senders post the first comment only on some apps (see providers.ts); there, and by hand, you post it. */
const COMMENT_APPS: Record<string, PageApp[]> = { "upload-post": ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads"], blotato: ["instagram", "facebook"] };
const commentByHand = (kind: string, app: PageApp) => kind === "manual" ? false : COMMENT_APPS[kind] ? !COMMENT_APPS[kind].includes(app) : false;

/* ---------- After Post: how each app went, or the by-hand steps ---------- */

/** Opens after pressing Post when an app goes by hand, and shows each app's result. Approving agents' posts lives on the Posts page. */
export function PostResultDialog({ review, posts, vertical, onClose, setError }: {
  review: ReviewView; posts: Post[]; vertical: boolean; onClose: () => void; setError: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const p = review.payload;
  const runs = review.senderKind !== "agent" && review.senderKind !== "manual";
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setError(String(e).replace(/^Error: /, "")); } finally { setBusy(false); }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const allPrivate = p.posts.length > 0 && p.posts.every((x) => /private|only me/i.test(x.privacy ?? ""));
  const goes = allPrivate ? "Posts as private" : "Goes public";
  const recorded = { get: (x: { app: PageApp; account?: string }) => recordOf(posts, review.id, x) };
  const title = review.senderKind === "manual" ? "Post by hand" : runs
    ? (review.delivery?.state === "sending" || !review.delivery ? "Sending…" : review.delivery.state === "done" ? "Sent" : p.posts.some((x) => recorded.get(x)?.status === "failed") ? "Send failed" : "Not sure it sent")
    : "Approved";
  return (
    <Layer>
    <div className="modal-backdrop layer-scrim pack-review-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pack-review" role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <div><h2>{title}</h2></div>
          <button className="pack-review-x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="pack-review-body">
          {p.posts.map((x) => {
            const rec = recorded.get(x);
            return (
              <div className="pack-review-row" key={`${x.app}|${x.account ?? ""}`}>
                <AppIcon app={x.app} />
                <span className="pack-review-app">
                  <b>{appName(x.app, vertical)}</b>
                  {x.accountName && <small>{x.accountName}</small>}
                  {review.senderKind === "manual" && x.privacy && <small>{x.privacy}</small>}
                  {x.aiLabel && <small>Made with AI</small>}
                </span>
                <span className="pack-review-text">
                  {x.title && <b>{x.title}</b>}
                  <span>{x.text || <i>No text</i>}</span>
                  {x.tags && <small>Tags: {x.tags}</small>}
                  {x.comment && <small>First comment: {x.comment}{commentByHand(review.senderKind, x.app) ? <em className="pack-review-yours"> · post it yourself once it's live</em> : null}</small>}
                  {x.notes?.map((note, i) => <small key={i}>Note: {note}</small>)}
                  {rec?.error && (rec.status === "failed" || rec.status === "unknown") && <small className="pack-review-why">{rec.error}</small>}
                </span>
                <span className="pack-review-side">
                  {review.senderKind === "manual" ? (
                    rec ? <span className="pack-badge ok">Posted ✓</span> : (
                      <span className="pack-review-copy">
                        {x.title && <button className="page-mini" onClick={() => copy(x.title!)}>Copy title</button>}
                        <button className="page-mini" onClick={() => copy([x.text, ...(x.notes ?? [])].join("\n\n"))}>Copy text</button>
                        {x.comment && <button className="page-mini" onClick={() => copy(x.comment!)}>Copy comment</button>}
                        <button className="pack-mark" disabled={busy} onClick={() => void act(() => window.nami.call("postManual", { reviewId: review.id, app: x.app, ...(x.account ? { account: x.account } : {}) }))}>Mark posted</button>
                      </span>
                    )
                  ) : rec ? (
                    <span className={`pack-badge ${rec.status === "live" ? "ok" : rec.status === "failed" ? "bad" : rec.status === "scheduled" ? "warn" : ""}`}>{rec.status === "live" ? "Live" : rec.status === "scheduled" ? "Scheduled" : rec.status === "failed" ? "Failed" : rec.status === "unknown" ? "Unknown" : rec.status === "sending" ? "Sending…" : rec.status === "cancelled" ? "Unscheduled" : "Sent"}</span>
                  ) : null}
                </span>
              </div>
            );
          })}
          {runs && review.delivery?.error && <p className="pack-review-note warn">{review.delivery.error}</p>}
          {review.senderKind === "manual" && (
            <p className="pack-review-note">
              <button className="page-mini" onClick={() => void window.nami.call("revealExport", { id: review.exportId })}>Show video file ↗</button>
            </p>
          )}
        </div>
        <footer>
          <span className="home-muted">{review.when ? `${goes} ${whenText(review.when)}.` : `${goes} as soon as it's posted.`}</span>
          <button onClick={onClose}>Done</button>
        </footer>
      </div>
    </div>
    </Layer>
  );
}

export { APP_RULES };
