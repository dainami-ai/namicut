import React, { useEffect, useState } from "react";
import type { PageApp } from "../../../packages/project-core/page";
import { APP_RULES, appName, LETTERS, type Pack } from "../../../packages/project-core/publish-pack";
import { latestByApp, sentApps, type Post, type ReviewPayload } from "../../../packages/project-core/posts";
import { AppIcon } from "./app-logos";

/* What the main process tells the screen about a review (no file paths). */
export type ReviewView = {
  id: string; projectId: string; projectName: string;
  senderKind: "agent" | "manual" | "custom" | "webhook" | "upload-post" | "blotato"; senderId?: string; senderName?: string; agent?: string; requestedBy: "user" | "agent";
  delivery?: { state: "sending" | "done" | "failed"; status?: number; ms?: number; error?: string };
  apps: PageApp[]; skipped: { app: PageApp; reason: string }[]; when: string | null; again: boolean;
  packVersion: number; exportId: string; payload: ReviewPayload;
  status: "waiting" | "approved" | "cancelled" | "stale"; createdAt: string; approvedAt?: string;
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
    const off = window.nami.subscribe((e: any) => {
      if (e.projectId !== projectId) return;
      if (e.type === "posts") load();
      if (e.type === "review") setReviews((list) => [...list.filter((r) => r.id !== e.review.id), e.review].filter((r) => r.status !== "cancelled"));
    });
    return () => { live = false; off(); };
  }, [projectId]);
  return { posts, reviews };
}

export { AppIcon };
export const whenText = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const copy = (text: string) => void navigator.clipboard?.writeText(text);
const openLink = (url: string) => void window.nami.call("pageOpenLink", { url }).catch(() => {});

/** The badge an app row shows instead of its count once it has been sent for this video. */
export function sentBadge(posts: Post[], exportId: string | null, app: PageApp): React.ReactNode {
  const p = sentApps(posts, exportId).get(app);
  if (!p) return null;
  if (p.status === "live") return <span className="pack-badge ok">Posted ✓</span>;
  if (p.status === "scheduled") return <span className="pack-badge warn">{p.scheduledAt ? whenText(p.scheduledAt) : "Scheduled"}</span>;
  return <span className="pack-badge">{p.status === "sending" ? "Sending…" : "Sent"}</span>;
}

/* ---------- Send card ---------- */

export function SendCard({ pack, busy, waiting, onReview }: {
  pack: Pack; busy: boolean; waiting: ReviewView | undefined;
  onReview: (sender: string, when: string | null) => void;
}) {
  // Your agent, By hand, and every sender saved in Settings → Publishing.
  const [saved, setSaved] = useState<{ id: string; name: string; kind: "custom" | "webhook" | "upload-post" | "blotato"; apps: PageApp[] }[]>([]);
  useEffect(() => {
    const load = () => void window.nami.call("publishingList").then(setSaved).catch(() => {});
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);
  const [pick, setSender] = useState<string>(() => localStorage.getItem("namicut.sendWith") || "agent");
  const sender = pick === "agent" || pick === "manual" || saved.some((s) => s.id === pick) ? pick : "agent";
  const chosen = saved.find((s) => s.id === sender);
  const [mode, setMode] = useState<"now" | "later">("now");
  const [at, setAt] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const later = mode === "later";
  const badTime = later && !(Date.parse(at) > Date.now());
  return (
    <aside className="project-summary pack-send">
      <h2>Send</h2>
      <label className="pack-field">
        <span>Send with</span>
        <select value={sender} onChange={(e) => { setSender(e.target.value); localStorage.setItem("namicut.sendWith", e.target.value); }}>
          <option value="agent">Your agent</option>
          {saved.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          <option value="manual">By hand</option>
        </select>
        <small className="pack-hint">
          {chosen ? `NamiCut sends it to ${chosen.name} after you approve.` : sender === "agent" ? "It posts with its own tools after you approve." : "You copy each part and post it yourself."}
          {" "}<button className="pack-inline-link" onClick={() => window.dispatchEvent(new CustomEvent("namicut:open-settings", { detail: "publishing" }))}>Add a sender…</button>
        </small>
      </label>
      <label className="pack-field">
        <span>When</span>
        <select value={mode} onChange={(e) => setMode(e.target.value as "now" | "later")}>
          <option value="now">Now</option>
          <option value="later">Pick a time…</option>
        </select>
      </label>
      {later && (
        <label className="pack-field">
          <span>Goes public at</span>
          <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
          {badTime && <small className="warn">Pick a time in the future</small>}
        </label>
      )}
      <button className="home-primary" disabled={busy || !pack.videoExportId || badTime} onClick={() => onReview(sender, later ? new Date(at).toISOString() : null)}>
        Review and send…
      </button>
      <p className="home-muted">
        {!pack.videoExportId ? "Pick the pack's video first." : waiting ? `${waiting.agent || "Your agent"} is waiting for your review.` : "You always see what goes out before it's sent."}
      </p>
    </aside>
  );
}

/** Built-in senders post the first comment only on some apps (see providers.ts); there, and by hand, you post it. */
const COMMENT_APPS: Record<string, PageApp[]> = { "upload-post": ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads"], blotato: ["instagram", "facebook"] };
const commentByHand = (kind: string, app: PageApp) => kind === "manual" ? false : COMMENT_APPS[kind] ? !COMMENT_APPS[kind].includes(app) : false;

/** "Sent by A and B", "Sent by A and by hand", or "Posted by hand". */
const footer = (senders: string[]) => {
  const named = senders.filter((x) => x !== "by hand");
  if (!named.length) return "Posted by hand";
  const parts = [...named, ...(named.length < senders.length ? ["by hand"] : [])];
  return `Sent by ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}`;
};

/* ---------- Posted card ---------- */

export function PostedCard({ posts, vertical, onRetry }: { posts: Post[]; vertical: boolean; onRetry: (app: PageApp) => void }) {
  const rows = latestByApp(posts);
  if (!rows.length) return null;
  // Who sent what: from each app's latest record. Apps sent by different senders each say which one.
  const who = (p: Post) => (p.senderKind === "manual" ? "by hand" : p.senderName || p.agent || "your agent");
  const senders = [...new Set(rows.map(who))];
  const last = [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return (
    <aside className="project-summary pack-posted">
      <h2>Posted</h2>
      <div className="pack-posted-list">
        {rows.map((p) => (
          <div className="pack-posted-row" key={p.id}>
            <AppIcon app={p.app} />
            <span className="pack-posted-text">
              <b>{appName(p.app, vertical)}</b>
              <small className={p.status === "failed" ? "bad" : ""}>
                {p.status === "live" ? (p.senderKind === "manual" ? "Posted by hand" : "Posted") : p.status === "scheduled" ? (p.scheduledAt ? whenText(p.scheduledAt) : "Time not reported") : p.status === "failed" ? p.error || "Failed" : p.status === "sending" ? "Sending…" : "Sent · status unknown"}
                {senders.length > 1 && p.status !== "failed" ? ` · ${p.senderKind === "manual" ? "by hand" : who(p)}` : ""}
              </small>
            </span>
            {p.status === "live" && p.url ? <button className="pack-posted-act ok" onClick={() => openLink(p.url!)}>Open ↗</button>
              : p.status === "failed" ? <button className="pack-posted-act" onClick={() => onRetry(p.app)}>Retry</button>
              : p.status === "scheduled" ? <span className="pack-posted-state warn">Scheduled</span>
              : p.status === "live" ? <span className="pack-posted-state ok">Live</span> : null}
          </div>
        ))}
      </div>
      <p className="home-muted pack-posted-foot">
        {footer(senders)} · {whenText(last.updatedAt)}
      </p>
    </aside>
  );
}

/* ---------- Review and send ---------- */

export function ReviewDialog({ review, pack, posts, vertical, onClose, onAgain, setError }: {
  review: ReviewView; pack: Pack; posts: Post[]; vertical: boolean;
  onClose: () => void; onAgain: () => void; setError: (s: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const p = review.payload;
  const coverIndex = pack.covers.findIndex((c) => c.path === p.cover);
  const n = p.posts.length;
  const who = review.senderKind === "manual" ? "by hand" : review.senderName ? `with ${review.senderName}` : `with ${review.agent || "your agent"}`;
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
  const approved = review.status === "approved";
  // A schedule whose time has passed can't be approved; the clock ticks so the button turns off on time.
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);
  const late = !approved && !!review.when && Date.parse(review.when) < now + 60_000;
  const allPrivate = p.posts.length > 0 && p.posts.every((x) => /private|only me/i.test(x.privacy ?? ""));
  const goes = allPrivate ? "Posts as private" : "Goes public";
  const recorded = new Map(posts.filter((x) => x.reviewId === review.id).map((x) => [x.app, x]));
  return (
    <div className="modal-backdrop pack-review-backdrop" onClick={onClose}>
      <div className="pack-review" role="dialog" aria-modal="true" aria-label="Review and send" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <h2>{approved ? (review.senderKind === "manual" ? "Post by hand" : runs ? (review.delivery?.state === "sending" || !review.delivery ? "Sending…" : review.delivery.state === "done" ? "Sent" : p.posts.some((x) => recorded.get(x.app)?.status === "failed") ? "Send failed" : "Not sure it sent") : "Approved") : "Review and send"}</h2>
            <p className="mono" title={p.video.file}>{p.video.file}</p>
            <p>
              {[coverIndex >= 0 ? `Cover ${LETTERS[coverIndex]}` : "No cover", who.replace(/^w/, "W").replace(/^b/, "B"),
                review.requestedBy === "agent" && !approved ? `asked by ${review.agent || "your agent"}` : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button className="pack-review-x" aria-label="Close" onClick={onClose}>×</button>
        </header>
        <div className="pack-review-body">
          {p.posts.map((x) => {
            const rec = recorded.get(x.app);
            return (
              <div className="pack-review-row" key={x.app}>
                <AppIcon app={x.app} />
                <span className="pack-review-app">
                  <b>{appName(x.app, vertical)}</b>
                  {approved && review.senderKind === "manual" && x.privacy && <small>{x.privacy}</small>}
                  {x.aiLabel && <small>Made with AI</small>}
                </span>
                <span className="pack-review-text">
                  {x.title && <b>{x.title}</b>}
                  <span>{x.text || <i>No text</i>}</span>
                  {x.tags && <small>Tags: {x.tags}</small>}
                  {x.comment && <small>First comment: {x.comment}{commentByHand(review.senderKind, x.app) ? <em className="pack-review-yours"> · post it yourself once it's live</em> : null}</small>}
                  {x.notes?.map((note, i) => <small key={i}>Note: {note}</small>)}
                  {approved && rec?.error && (rec.status === "failed" || rec.status === "unknown") && <small className="pack-review-why">{rec.error}</small>}
                </span>
                <span className="pack-review-side">
                  {approved && review.senderKind === "manual" ? (
                    rec ? <span className="pack-badge ok">Posted ✓</span> : (
                      <span className="pack-review-copy">
                        {x.title && <button className="page-mini" onClick={() => copy(x.title!)}>Copy title</button>}
                        <button className="page-mini" onClick={() => copy([x.text, ...(x.notes ?? [])].join("\n\n"))}>Copy text</button>
                        {x.comment && <button className="page-mini" onClick={() => copy(x.comment!)}>Copy comment</button>}
                        <button className="pack-mark" disabled={busy} onClick={() => void act(() => window.nami.call("postManual", { reviewId: review.id, app: x.app }))}>Mark posted</button>
                      </span>
                    )
                  ) : approved && rec ? (
                    <span className={`pack-badge ${rec.status === "live" ? "ok" : rec.status === "failed" ? "bad" : rec.status === "scheduled" ? "warn" : ""}`}>{rec.status === "live" ? "Live" : rec.status === "scheduled" ? "Scheduled" : rec.status === "failed" ? "Failed" : rec.status === "unknown" ? "Unknown" : rec.status === "sending" ? "Sending…" : "Sent"}</span>
                  ) : x.privacy ? <span className="pack-badge">{x.privacy}</span> : null}
                </span>
              </div>
            );
          })}
          {review.skipped.map((s) => (
            <div className="pack-review-row off" key={s.app}>
              <AppIcon app={s.app} />
              <span className="pack-review-app"><b>{appName(s.app, vertical)}</b><small>{s.reason}</small></span>
              <span className="pack-review-text"><span>Not sent.</span></span>
              <span className="pack-review-side">
                {s.reason.startsWith("Already") && !approved && <button className="page-mini" onClick={onAgain}>Post again…</button>}
              </span>
            </div>
          ))}
          {!approved && review.status === "waiting" && review.senderKind === "agent" && (
            <p className="pack-review-note">{review.agent || "Your agent"} posts this with its own tools after you approve, then reports back here. Nothing goes out before your click.</p>
          )}
          {late && review.status === "waiting" && (
            <p className="pack-review-note warn">This was set for {whenText(review.when!)}, which has passed (or is less than a minute away), so it can't be approved. {review.requestedBy === "agent" ? `Ask ${review.agent || "your agent"} for a new time, or cancel.` : "Cancel and pick a new time."}</p>
          )}
          {review.status === "stale" && <p className="pack-review-note warn">The pack changed after this review opened, so it can't be approved. Review again to see the new version.</p>}
          {!approved && review.status === "waiting" && runs && (
            <p className="pack-review-note">NamiCut sends this to {review.senderName} as soon as you approve: {review.senderKind === "blotato" || review.senderKind === "upload-post" ? `it uploads the video to ${review.senderKind === "blotato" ? "Blotato" : "Upload-Post"}, which posts to each app. NamiCut checks back while it's open, until each one is live.` : "one request with the text, the video and the cover."} Each app's result shows here.</p>
          )}
          {approved && runs && review.delivery?.error && <p className="pack-review-note warn">{review.delivery.error}</p>}
          {approved && review.senderKind === "agent" && (
            <p className="pack-review-note">
              Approved. {review.agent || "Your agent"} can now post it.{review.requestedBy === "user" ? " Tell it: “Post the approved NamiCut pack.”" : ""} Each app shows here as it reports back.
            </p>
          )}
          {approved && review.senderKind === "manual" && (
            <p className="pack-review-note">
              Post each one yourself, then press Mark posted.{" "}
              <button className="page-mini" onClick={() => void window.nami.call("revealExport", { id: review.exportId })}>Show video file ↗</button>
            </p>
          )}
        </div>
        <footer>
          <span className="home-muted">
            {approved ? (review.when ? `${goes} ${whenText(review.when)}.` : `${goes} as soon as it's posted.`) : review.when ? <>{goes} <b>{whenText(review.when)}</b>. This can't be undone.</> : <>{goes} <b>now</b>. This can't be undone.</>}
          </span>
          {approved ? (
            <button onClick={onClose}>Done</button>
          ) : review.status === "stale" ? (
            <>
              <button onClick={onClose}>Cancel</button>
              <button className="home-primary" onClick={onAgain}>Review again</button>
            </>
          ) : (
            <>
              <button disabled={busy} onClick={() => void act(async () => { await window.nami.call("reviewCancel", { reviewId: review.id }); onClose(); })}>Cancel</button>
              <button className="home-primary" disabled={busy || !n || late} onClick={() => void act(() => window.nami.call("reviewApprove", { reviewId: review.id }))}>
                {review.senderKind === "manual" ? `Post ${n} by hand` : review.when ? `Schedule ${n} post${n === 1 ? "" : "s"}` : `Post ${n} now`}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

export { APP_RULES };
