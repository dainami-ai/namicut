import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PAGE_APPS, type PageApp } from "../../../packages/project-core/page";
import { APP_RULES } from "../../../packages/project-core/publish-pack";
import type { PayloadPost } from "../../../packages/project-core/posts";
import { addDays, groupItems, itemDate, monthDays, moveToDay, sameDay, weekStart, type PostItem } from "../../../packages/project-core/post-queue";
import { AppIcon } from "./app-logos";
import { HomePicture } from "./home-picture";
import { Player } from "./post-player";
import { whenText, type ReviewView } from "./publish-review";
import { UnscheduleDialog, editScheduled } from "./post-manage-ui";
import "./posts-page.css";
import { onApp } from "./app-events";

type View = "list" | "week" | "month";
const VIEWS: { id: View; label: string }[] = [{ id: "list", label: "List" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Week view rows: 8:00 to 21:00, 44 px an hour. Posts outside show at the top or bottom edge. */
const H0 = 8, H1 = 21, RH = 44;
const clean = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, "");
const live = (on: (e: any) => void) => onApp((e: any) => { if (e.type === "review" || e.type === "posts" || e.type === "stage" || e.type === "picture") on(e); });

/** Posts waiting for approval, for the sidebar count. */
export function usePostsWaiting() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => void window.nami.call("postsCount").then(setN).catch(() => {});
    load();
    return live(load);
  }, []);
  return n;
}

const Chev = ({ left }: { left?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={left ? "m14.5 6-6 6 6 6" : "m9.5 6 6 6-6 6"} />
  </svg>
);
const Clock = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
);
const timeText = (x: PostItem) => x.change
  ? (x.change.action === "cancel" ? "Unschedule" : `${x.change.from ? whenText(x.change.from) : "?"} → ${x.change.to ? whenText(x.change.to) : "?"}`)
  : x.when ? whenText(x.when) : x.state === "sending" ? "Sending" : x.state === "unconfirmed" ? "Awaiting confirmation" : "On approval";
/** The list row's narrow time column: a change shows only where it goes. */
const rowTime = (x: PostItem) => x.change?.action === "move" && x.change.to ? `→ ${whenText(x.change.to)}`
  : x.change?.action === "edit" ? "Edit" : timeText(x);
/** A chip that can be dragged to another day: a send waiting for approval, or a scheduled one its service can move. */
const movable = (x: PostItem) => (x.state === "waiting" && !x.change) || !!x.manage?.move;
const appsLabel = (x: PostItem) => x.apps.map((a) => `${APP_RULES[a].label}${x.counts?.[a] ? ` ×${x.counts[a]}` : ""}`).join(", ");
/** An app's icon, with ×2 when the post went to two of its accounts. */
const AppMark = ({ x, app }: { x: PostItem; app: PageApp }) => (
  <span className="posts-app"><AppIcon app={app} title={`${APP_RULES[app].label}${x.counts?.[app] ? ` ×${x.counts[app]}` : ""}`} />{x.counts?.[app] && <small>×{x.counts[app]}</small>}</span>
);

/** A post on the calendar: state dot, tiny picture, short title, up to 3 app icons then +N. */
function Chip({ x, style, busy, onPointerDown }: { x: PostItem; style?: React.CSSProperties; busy?: boolean; onPointerDown: (e: React.PointerEvent<HTMLElement>, x: PostItem) => void }) {
  const [pic, setPic] = useState(true);
  return (
    <div className={`posts-chip ${x.state} ${movable(x) && !busy ? "movable" : ""} ${busy ? "busy" : ""}`} style={style} data-post={x.id} role="button" tabIndex={0} aria-busy={busy || undefined}
      aria-label={`${x.projectName}, ${appsLabel(x)}, ${timeText(x)}`} title={`${x.projectName} · ${timeText(x)}`}
      onPointerDown={(e) => onPointerDown(e, x)}>
      <i className={`posts-dot ${x.state}`} />
      <span className="posts-chip-pic">{pic && <img src={`nami-media://thumbnail/${encodeURIComponent(x.projectId)}?v=${encodeURIComponent(x.picture ?? "")}`} alt="" draggable={false} onError={() => setPic(false)} />}</span>
      <span className="posts-chip-title">{x.projectName}</span>
      <span className="posts-chip-apps">{x.apps.slice(0, 3).map((a) => <AppMark key={a} x={x} app={a} />)}</span>
      {x.apps.length > 3 && <span className="posts-chip-more">+{x.apps.length - 3}</span>}
    </div>
  );
}

/** Calendar drag: a waiting post moves to another day at the same time of day; a tap opens it. */
function useChipDrag(open: (x: PostItem) => void, move: (x: PostItem, day: Date) => void) {
  const drag = useRef<{ x: PostItem; el: HTMLElement; x0: number; y0: number; ghost?: HTMLElement; under?: HTMLElement | null } | null>(null);
  return (e: React.PointerEvent<HTMLElement>, x: PostItem) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    drag.current = { x, el, x0: e.clientX, y0: e.clientY };
    const r = el.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || !movable(d.x)) return;
      if (!d.ghost) {
        if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < 5) return;
        d.ghost = el.cloneNode(true) as HTMLElement;
        d.ghost.classList.add("ghost");
        Object.assign(d.ghost.style, { width: `${r.width}px`, left: `${r.left}px`, top: `${r.top}px` });
        document.body.appendChild(d.ghost);
        el.classList.add("lifted");
      }
      d.ghost.style.left = `${r.left + ev.clientX - d.x0}px`;
      d.ghost.style.top = `${r.top + ev.clientY - d.y0}px`;
      d.under?.classList.remove("drop");
      d.ghost.style.display = "none";
      d.under = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-day]") ?? null;
      d.ghost.style.display = "";
      d.under?.classList.add("drop");
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      d.under?.classList.remove("drop");
      d.ghost?.remove();
      d.el.classList.remove("lifted");
      if (!d.ghost) return open(d.x);
      if (d.under?.dataset.day && !sameDay(new Date(d.under.dataset.day), itemDate(d.x))) move(d.x, new Date(d.under.dataset.day));
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
}

function Month({ items, month, busy, onChip }: { items: PostItem[]; month: Date; busy: Set<string>; onChip: (e: React.PointerEvent<HTMLElement>, x: PostItem) => void }) {
  const days = monthDays(month.getFullYear(), month.getMonth()), today = new Date(), last = days.length - 7;
  return (
    <div className="posts-month">
      {DOW.map((d) => <div key={d} className="posts-dow">{d}</div>)}
      {days.map((d, i) => (
        <div key={d.toISOString()} data-day={d.toISOString()}
          className={`posts-day ${d.getMonth() !== month.getMonth() ? "out" : ""} ${sameDay(d, today) ? "today" : ""} ${i >= last ? "last-row" : ""}`}>
          <span className="posts-day-n">{d.getDate()}</span>
          {items.filter((x) => sameDay(itemDate(x), d)).sort((a, b) => +itemDate(a) - +itemDate(b)).map((x) => <Chip key={x.id} x={x} busy={busy.has(x.id)} onPointerDown={onChip} />)}
        </div>
      ))}
    </div>
  );
}

function Week({ items, start, busy, onChip }: { items: PostItem[]; start: Date; busy: Set<string>; onChip: (e: React.PointerEvent<HTMLElement>, x: PostItem) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)), today = new Date();
  const top = (d: Date) => Math.min(Math.max((d.getHours() + d.getMinutes() / 60 - H0) * RH, 0), (H1 - H0) * RH - 26) + 2;
  /** Posts at the same time sit one under the other, never on top of each other. */
  const stack = (day: PostItem[]) => { let last = -26; return [...day].sort((a, b) => +itemDate(a) - +itemDate(b)).map((x) => [x, (last = Math.max(top(itemDate(x)), last + 26))] as const); };
  return (
    <div className="posts-week">
      <div className="posts-dow" />
      {days.map((d, i) => <div key={i} className={`posts-dow ${sameDay(d, today) ? "today" : ""}`}>{DOW[i]} <b>{d.getDate()}</b></div>)}
      <div className="posts-times" style={{ height: (H1 - H0) * RH }}>
        {Array.from({ length: H1 - H0 - 1 }, (_, h) => <span key={h} style={{ top: (h + 1) * RH }}>{H0 + h + 1}:00</span>)}
      </div>
      {days.map((d) => (
        <div key={d.toISOString()} className="posts-wcol" data-day={d.toISOString()} style={{ height: (H1 - H0) * RH }}>
          {Array.from({ length: H1 - H0 }, (_, h) => <i key={h} className="posts-hl" style={{ top: h * RH }} />)}
          {stack(items.filter((x) => sameDay(itemDate(x), d))).map(([x, y]) => <Chip key={x.id} x={x} busy={busy.has(x.id)} style={{ top: y }} onPointerDown={onChip} />)}
        </div>
      ))}
    </div>
  );
}

function List({ items, busy, onOpen, onApprove }: { items: PostItem[]; busy: boolean; onOpen: (x: PostItem) => void; onApprove: (x: PostItem) => void }) {
  const g = groupItems(items);
  const section = (title: string, list: PostItem[]) => list.length > 0 && (
    <section>
      <h2>{title}<span className="count-pill">{list.length}</span></h2>
      {list.map((x) => (
        <div className="posts-row" key={x.id} data-post={x.id}>
          <span className="posts-row-pic"><HomePicture id={x.projectId} has version={x.picture} /></span>
          <span className="posts-row-title"><span>{x.projectName}</span>{x.byHand && <span className="posts-tag">By hand</span>}{x.change && <span className="posts-tag">Change</span>}</span>
          <span className="posts-row-apps">{x.apps.map((a) => <AppMark key={a} x={x} app={a} />)}</span>
          <span className="posts-row-time" title={timeText(x)}>{rowTime(x)}</span>
          <span className="posts-row-acts">
            <button disabled={busy} onClick={() => onOpen(x)}>Open</button>
            {x.state === "waiting" && !x.change && <button className="home-primary" disabled={busy || x.stale} onClick={() => onApprove(x)}>Approve</button>}
          </span>
        </div>
      ))}
    </section>
  );
  return (
    <div className="posts-list">
      {section("To approve", g.waiting)}
      {section("Scheduled", g.scheduled)}
      {section("Sending", g.sending)}
      {section("Awaiting confirmation", g.unconfirmed)}
      {section("Posted", g.posted)}
      {section("Unscheduled", g.cancelled)}
    </div>
  );
}

/** Review sheet: what goes out (video, cover, title, captions per app, time), with Skip · Edit · Approve while it waits. */
function ReviewSheet({ item, review, busy, onClose, onSkip, onEdit, onApprove, onUnschedule }: {
  item: PostItem; review: ReviewView | null; busy: boolean;
  onClose: () => void; onSkip: () => void; onEdit: () => void; onApprove: () => void; onUnschedule: () => void;
}) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  const [shape, setShape] = useState<{ w: number; h: number } | null>(null);
  const p = review?.payload;
  const waiting = item.state === "waiting";
  // Drawn on the body like Settings, so the scrim covers the whole window (Home caps its children at 1200 px).
  return createPortal(
    <div className="modal-backdrop posts-sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="posts-sheet" role="dialog" aria-modal="true" aria-label={item.projectName}>
        <header>
          <h2>{item.projectName}</h2>
          <button className="posts-sheet-x" aria-label="Close" onClick={onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div className="posts-sheet-body">
          <div className="posts-sheet-stage" style={shape ? { height: Math.min(300, Math.round(220 * shape.h / shape.w)) } : undefined}>
            {review ? <Player src={`nami-media://queue/${encodeURIComponent(review.id)}/video`}
              poster={p?.cover ? `nami-media://queue/${encodeURIComponent(review.id)}/cover` : undefined}
              onShape={(w, h) => setShape({ w, h })} />
              : <HomePicture id={item.projectId} has version={item.picture} />}
          </div>
          <div className="posts-sheet-info">
            {p?.cover && <div className="posts-sheet-block"><h3>Cover</h3><img className="posts-sheet-cover" src={`nami-media://queue/${encodeURIComponent(review!.id)}/cover`} alt="" /></div>}
            {(!p || p.posts.length > 0) && <div className="posts-sheet-block">
              <h3>Accounts</h3>
              {(p?.posts ?? item.apps.map((app): PayloadPost => ({ app, text: "" }))).map((x) => (
                <div className="posts-cap" key={`${x.app}|${x.account ?? ""}`}><AppIcon app={x.app} title={APP_RULES[x.app].label} />
                  <span>
                    <b className="posts-cap-acct">{APP_RULES[x.app].label}{(x.accountName || x.account) && ` · ${x.accountName || x.account}`}</b>
                    {x.title && <span className="posts-cap-detail"><strong>Title</strong> {x.title}</span>}
                    {x.text && <span className="posts-cap-detail">{x.text}</span>}
                    {x.privacy && <span className="posts-cap-detail"><strong>Privacy</strong> {x.privacy}</span>}
                    {x.comment && <span className="posts-cap-detail"><strong>First comment</strong> {x.comment}</span>}
                    {x.tags && <span className="posts-cap-detail"><strong>Tags</strong> {x.tags}</span>}
                    {x.link && <span className="posts-cap-detail"><strong>Link</strong> {x.link}</span>}
                    {x.aiLabel !== undefined && <span className="posts-cap-detail"><strong>AI label</strong> {x.aiLabel ? "On" : "Off"}</span>}
                    {!!x.notes?.length && <span className="posts-cap-detail"><strong>Notes</strong> {x.notes.join("\n")}</span>}
                  </span></div>
              ))}
            </div>}
            <div className="posts-sheet-block"><h3>{item.change?.action === "cancel" ? "Scheduled time" : "Time"}</h3>
              <span className="posts-sheet-when"><Clock />{item.change?.action === "cancel" && item.change.from ? whenText(item.change.from) : timeText(item)}</span>
            </div>
          </div>
        </div>
        <footer>
          {waiting && <button disabled={busy} onClick={onSkip}>Skip</button>}
          {item.manage?.cancel && <button disabled={busy} onClick={onUnschedule}>Unschedule</button>}
          {!item.change && (!item.manage || item.manage.edit) && <button disabled={busy} onClick={onEdit}>Edit</button>}
          {waiting && <button className="home-primary" disabled={busy || item.stale || !review || review.approvalKey !== item.approvalKey} onClick={onApprove}>
            {item.change ? { move: "Approve move", edit: "Approve edit", cancel: "Approve unschedule" }[item.change.action] : "Approve"}
          </button>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Posts: every post across the workspace. List groups (To approve · Scheduled · Posted), or Week and Month calendars.
 * A person's click approves an agent's post; Approve all shows only while something waits.
 */
export function PostsPage({ busy: appBusy, shown, setShown, edit }: {
  busy: boolean;
  /** A post to open in the review sheet (from the notification's Review). */
  shown: string | null;
  setShown: (id: string | null) => void;
  /** Opens the project's Post tab. */
  edit: (projectId: string) => Promise<void>;
}) {
  const [items, setItems] = useState<PostItem[]>([]), [error, setError] = useState(""), [working, setWorking] = useState(false);
  const [view, setView] = useState<View>(() => (["list", "week", "month"].includes(localStorage.getItem("postsView") || "") ? localStorage.getItem("postsView") as View : "list"));
  const [anchor, setAnchor] = useState(() => new Date());
  // What the open post sends: every part's captions in one view (a post can go through several connections).
  const [review, setReview] = useState<{ of: string; view: ReviewView } | null>(null);
  // Scheduled chips dropped on another day, waiting for the service to confirm: shown there, busy.
  const [moving, setMoving] = useState<Map<string, string>>(new Map());
  const [unscheduling, setUnscheduling] = useState<PostItem | null>(null);
  const busy = appBusy || working;
  useEffect(() => {
    let on = true;
    const load = () => void window.nami.call("postsAll").then((v: PostItem[]) => on && setItems(v)).catch((e) => on && setError(clean(e)));
    load();
    const off = live(load);
    // What the services say about NamiCut's scheduled posts: on opening, then every 10 minutes while Posts is open.
    // A failed sync changes nothing and shows its reason once.
    let told = false;
    const sync = () => void window.nami.call("postsSync").then((r: { error?: string }) => { if (on && r?.error && !told) { told = true; setError(r.error); } }).catch(() => {});
    sync();
    const timer = setInterval(sync, 10 * 60_000);
    return () => { on = false; off(); clearInterval(timer); };
  }, []);
  const item = items.find((x) => x.id === shown) ?? null;
  useEffect(() => {
    setReview(null);
    if (!shown) return;
    let on = true;
    void Promise.all((item?.parts ?? [shown]).map((id) => window.nami.call("reviewGet", { reviewId: id }).catch(() => null))).then((got: (ReviewView | null)[]) => {
      const list = got.filter((r): r is ReviewView => !!r);
      const posts = list.flatMap((r) => r.payload.posts);
      if (on && list.length) setReview({ of: shown, view: { ...list[0], payload: { ...list[0].payload, posts: PAGE_APPS.flatMap((a) => posts.filter((x) => x.app === a)) } } });
    });
    return () => { on = false; };
  }, [shown, item?.approvalKey, item?.packVersion, item?.parts?.join()]);
  const act = async (fn: () => Promise<unknown>) => {
    setError(""); setWorking(true);
    try { await fn(); } catch (e) { setError(clean(e)); } finally { setWorking(false); }
  };
  const approve = (list: PostItem[]) => act(async () => {
    const out = await window.nami.call("reviewApprove", { items: list.map((x) => ({ reviewId: x.id, approvalKey: x.approvalKey })) });
    if (out?.error) setError(out.error);
  });
  const pick = (v: View) => { setView(v); localStorage.setItem("postsView", v); };
  const open = (x: PostItem) => setShown(x.id);
  const moveScheduled = async (x: PostItem, day: Date) => {
    const to = moveToDay(x.when!, day);
    setMoving((m) => new Map(m).set(x.id, to));
    setError("");
    try { await window.nami.call("postMove", { projectId: x.projectId, reviewId: x.id, day: day.toISOString() }); }
    catch (e) { setError(clean(e)); }
    finally { setMoving((m) => { const n = new Map(m); n.delete(x.id); return n; }); }
  };
  const onChip = useChipDrag(open, (x, day) => x.state === "scheduled" ? void moveScheduled(x, day) : void act(() => window.nami.call("reviewMove", { reviewId: x.id, day: day.toISOString() })));
  const shownItems = items.filter((x) => x.state !== "cancelled").map((x) => (moving.has(x.id) ? { ...x, when: moving.get(x.id)! } : x));
  const busyIds = new Set(moving.keys());
  const waiting = items.filter((x) => x.state === "waiting" && !x.stale && !x.change);
  const week = weekStart(anchor), month = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const step = (n: number) => setAnchor(view === "month" ? new Date(month.getFullYear(), month.getMonth() + n, 1) : addDays(week, 7 * n));
  const end = addDays(week, 6);
  const label = view === "month" ? `${MONTHS[month.getMonth()]} ${month.getFullYear()}`
    : week.getMonth() === end.getMonth() ? `${week.getDate()} – ${end.getDate()} ${MONTHS[end.getMonth()]} ${end.getFullYear()}`
    : `${week.getDate()} ${MONTHS[week.getMonth()].slice(0, 3)} – ${end.getDate()} ${MONTHS[end.getMonth()].slice(0, 3)} ${end.getFullYear()}`;
  return (
    <main className="workspace-home posts-page">
      <div className="posts-head">
        <h1>Posts</h1>
        {waiting.length > 0 && <button className="posts-button" disabled={busy} onClick={() => void approve(waiting)}>Approve all ({waiting.length})</button>}
        <div className="posts-switch" role="tablist" aria-label="View">
          {VIEWS.map((v) => <button key={v.id} role="tab" aria-selected={view === v.id} className={view === v.id ? "on" : ""} onClick={() => pick(v.id)}>{v.label}</button>)}
        </div>
      </div>
      {error && <div role="alert" className="home-error">{error}<button onClick={() => setError("")}>Dismiss</button></div>}
      {items.some(x => x.needsScheduleCheck) && <div role="status" className="home-error">
        A Blotato schedule is unconfirmed. It may still publish. Check Blotato before posting again.
        <button disabled={busy} onClick={() => void act(async () => {
          const result = await window.nami.call("postsSync");
          if (result?.error) setError(result.error);
          setItems(await window.nami.call("postsAll"));
        })}>Refresh</button>
      </div>}
      {view !== "list" && (
        <div className="posts-cal-head">
          <button className="posts-icon-button" aria-label="Previous" onClick={() => step(-1)}><Chev left /></button>
          <strong>{label}</strong>
          <button className="posts-icon-button" aria-label="Next" onClick={() => step(1)}><Chev /></button>
          <button className="posts-button" onClick={() => setAnchor(new Date())}>Today</button>
        </div>
      )}
      {view === "list" ? <List items={items} busy={busy} onOpen={open} onApprove={(x) => void approve([x])} />
        : view === "week" ? <Week items={shownItems} start={week} busy={busyIds} onChip={onChip} />
        : <Month items={shownItems} month={month} busy={busyIds} onChip={onChip} />}
      {item && (
        <ReviewSheet item={item} review={review?.of === item.id ? review.view : null} busy={busy} onClose={() => setShown(null)}
          onSkip={() => void act(async () => { await window.nami.call("reviewSkip", { reviewId: item.id }); setShown(null); })}
          onEdit={() => { setShown(null); if (item.manage?.edit) editScheduled(item.projectId, item.id, item.parts); void act(() => edit(item.projectId)); }}
          onUnschedule={() => setUnscheduling(item)}
          onApprove={() => void act(async () => {
            if (review?.of !== item.id) return;
            const out = await window.nami.call("reviewApprove", { items: [{ reviewId: item.id, approvalKey: review.view.approvalKey }] });
            if (out?.approved) setShown(null);
          })} />
      )}
      {unscheduling && (
        <UnscheduleDialog service={unscheduling.service} apps={unscheduling.apps}
          onClose={() => setUnscheduling(null)}
          onConfirm={() => act(async () => { await window.nami.call("postCancel", { projectId: unscheduling.projectId, reviewId: unscheduling.id }); setUnscheduling(null); setShown(null); })} />
      )}
    </main>
  );
}
