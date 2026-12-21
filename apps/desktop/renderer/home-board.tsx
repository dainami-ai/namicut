import React, { useEffect, useRef, useState } from "react";
import { WORK_STAGES, type WorkStage } from "../../../packages/project-core/home-types";
import { APP_RULES } from "../../../packages/project-core/publish-pack";
import { ActionIcon, type MenuAnchor } from "./project-menu";
import { HomePicture } from "./home-picture";
import { AppIcon } from "./app-logos";
import { StageDot, shortDate } from "./home-stage";
import type { ProjectRow } from "./workspace-home";
import "./home-board.css";

/** "Tue 22 Dec · 9:00" */
function when(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-GB", { weekday: "short" }), date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${day} ${date} · ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const Clock = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>
);

type Drag = { id: string; from: string; x: number; y: number; dx: number; dy: number; card: HTMLElement; ghost?: HTMLElement };

/**
 * Board view: one column per stage. Dragging a card to another column picks that stage (it stays until Auto).
 * Ready cards show the scheduled time, Approve for an agent's send waiting on the user, or Mark posted on hover.
 */
export function HomeBoard({ rows, busy, menuId, open, approve, setStage, markPosted, onMenu }: {
  rows: ProjectRow[];
  busy: boolean;
  /** The project whose ⋯ menu is open. */
  menuId?: string;
  open: (id: string) => void;
  /** Approves the project's waiting posts (the Posts queue). */
  approve: (id: string) => void;
  setStage: (id: string, stage: WorkStage) => Promise<unknown>;
  markPosted: (id: string) => Promise<unknown>;
  onMenu: (project: ProjectRow, anchor: MenuAnchor) => void;
}) {
  // A dropped card shows in its new column right away; the next list from the app replaces this.
  const [moved, setMoved] = useState<Record<string, string>>({});
  useEffect(() => setMoved({}), [rows]);
  const [over, setOver] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const stageOf = (p: ProjectRow) => moved[p.id] ?? p.stage ?? "Planning";

  function begin(e: React.PointerEvent<HTMLElement>, p: ProjectRow) {
    if (e.button !== 0 || busy || p.unavailable || (e.target as HTMLElement).closest("button")) return;
    const card = e.currentTarget, r = card.getBoundingClientRect();
    drag.current = { id: p.id, from: stageOf(p), x: e.clientX, y: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, card };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.ghost) {
        if (Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
        const ghost = d.card.cloneNode(true) as HTMLElement;
        ghost.classList.add("ghost");
        ghost.style.width = `${d.card.offsetWidth}px`;
        document.body.appendChild(ghost);
        d.ghost = ghost;
        d.card.classList.add("lifted");
        document.body.classList.add("board-dragging");
      }
      d.ghost.style.left = `${ev.clientX - d.dx}px`;
      d.ghost.style.top = `${ev.clientY - d.dy}px`;
      const col = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(".board-col");
      setOver(col?.dataset.stage ?? null);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const d = drag.current;
      drag.current = null;
      setOver(null);
      if (!d) return;
      if (!d.ghost) return open(d.id);
      d.ghost.remove();
      d.card.classList.remove("lifted");
      document.body.classList.remove("board-dragging");
      if (ev.type === "pointercancel") return;
      const col = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>(".board-col");
      const to = col?.dataset.stage as WorkStage | undefined;
      if (!to || to === d.from) return;
      setMoved((m) => ({ ...m, [d.id]: to }));
      void setStage(d.id, to).catch(() => setMoved((m) => { const { [d.id]: _, ...rest } = m; return rest; }));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return (
    <div className="home-board">
      {WORK_STAGES.map((stage) => {
        const cards = rows.filter((p) => stageOf(p) === stage);
        return (
          <section key={stage} className={`board-col ${over === stage ? "drop" : ""}`} data-stage={stage} aria-label={stage}>
            <header className="board-col-head">
              <StageDot stage={stage} />
              <span>{stage}</span>
              <span className="count-pill">{cards.length}</span>
            </header>
            <div className="board-cards">
              {cards.map((p) => (
                <article key={p.id} className={`board-card ${menuId === p.id ? "menu-open" : ""}`} data-id={p.id}
                  onPointerDown={(e) => begin(e, p)}
                  onContextMenu={(e) => { if (busy) return; e.preventDefault(); onMenu(p, { x: e.clientX, y: e.clientY }); }}>
                  <HomePicture id={p.id} has={p.hasPreview && !p.unavailable} kind={p.kind} version={`${p.updatedAt ?? ""}|${p.picture ?? ""}`} />
                  <div className="board-card-body">
                    <div className="board-card-row">
                      <span className="board-card-title" title={p.name}>{p.name}</span>
                      <button className={`home-project-more ${menuId === p.id ? "on" : ""}`} aria-label={`More actions for ${p.name}`}
                        aria-haspopup="menu" aria-expanded={menuId === p.id} title="More" disabled={busy}
                        onClick={(e) => onMenu(p, { rect: e.currentTarget.getBoundingClientRect(), align: "right" })}>
                        <ActionIcon name="more" size={16} />
                      </button>
                    </div>
                    <div className="board-card-date">{p.unavailable ? "Unavailable" : p.updatedAt ? shortDate(p.updatedAt) : ""}</div>
                    {stage === "Ready" && !p.unavailable && (
                      <div className={`board-card-ready ${p.waitingApprovals?.length ? "waiting" : p.scheduledAt ? "" : "on-hover"}`}>
                        {p.waitingApprovals?.length ? (
                          <>
                            {p.waitingApprovals.map((send) => (
                              <div key={send.reviewId} className="board-approval">
                                <span className="board-when">{send.when ? when(send.when) : "Now"}</span>
                                {send.destinations.map(({ app, label }, index) => (
                                  <span className="board-wait-apps" key={index}><AppIcon app={app} />{APP_RULES[app].label}{label && ` · ${label}`}</span>
                                ))}
                              </div>
                            ))}
                            <button className="home-primary board-approve" disabled={busy} onClick={() => approve(p.id)}>
                              {p.waitingApprovals.length === 1 ? "Approve" : `Approve all (${p.waitingApprovals.length})`}
                            </button>
                          </>
                        ) : p.scheduledAt ? (
                          <span className="board-when"><Clock />{when(p.scheduledAt)}</span>
                        ) : (
                          <button className="board-mark-posted" disabled={busy} onClick={() => {
                            setMoved((m) => ({ ...m, [p.id]: "Posted" }));
                            void markPosted(p.id).catch(() => setMoved((m) => { const { [p.id]: _, ...rest } = m; return rest; }));
                          }}>Mark posted</button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
