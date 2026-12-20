import React, { useLayoutEffect, useRef, useState } from "react";
import { WORK_STAGES, type WorkStage } from "../../../packages/project-core/home-types";
import { ActionIcon } from "./project-menu";
import "./home-stage.css";

/** The 8 px stage dot: on card chips, Board column headers and sidebar project rows. */
export function StageDot({ stage }: { stage?: string }) {
  return <i className={`stage-dot ${(stage || "Planning").toLowerCase()}`} aria-hidden="true" />;
}

/** The stage chip on a card: dot + name. */
export function StageChip({ stage, unavailable, className = "" }: { stage?: string; unavailable?: boolean; className?: string }) {
  return (
    <span className={`home-stage-badge ${className}`}>
      {!unavailable && <StageDot stage={stage} />}
      {unavailable ? "Unavailable" : stage || "Planning"}
    </span>
  );
}

const Check = () => (
  <svg className="home-pick-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
);

/**
 * "Change stage ▸" in a project's menu: Auto (the stage moves on its own) or one stage, which then stays until Auto.
 * `picked` is the stage someone set, or undefined when it is on Auto.
 */
export function ChangeStageItem({ picked, disabled, onPick }: { picked?: string; disabled?: boolean; onPick: (stage: WorkStage | "Auto") => void }) {
  const [open, setOpen] = useState(false);
  const item = useRef<HTMLButtonElement>(null), sub = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    if (!open) return;
    const r = item.current!.getBoundingClientRect(), m = sub.current!.getBoundingClientRect();
    // Beside the menu (5 px past its edge), flipped left when there is no room; top row lines up with this row.
    const left = r.right + 9 + m.width <= window.innerWidth - 8 ? r.right + 9 : Math.max(8, r.left - m.width - 9);
    const top = Math.max(8, Math.min(r.top - 5, window.innerHeight - m.height - 8));
    setPlace({ left, top });
  }, [open]);
  return (
    <div className="stage-menu-item" onMouseEnter={() => !disabled && setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button ref={item} role="menuitem" aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); setOpen(true); requestAnimationFrame(() => sub.current?.querySelector("button")?.focus()); } }}>
        <ActionIcon name="stage" /><span>Change stage</span>
        <svg className="stage-menu-arrow" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4.5 3 3 3-3 3" /></svg>
      </button>
      {open && (
        <div ref={sub} className="project-menu stage-submenu" role="menu" aria-label="Change stage" style={place}
          onKeyDown={(e) => { if (e.key === "ArrowLeft") { e.preventDefault(); e.stopPropagation(); setOpen(false); item.current?.focus(); } }}>
          <button role="menuitemradio" aria-checked={!picked} onClick={() => onPick("Auto")}>
            <span className="stage-auto-icon" aria-hidden="true" />
            <span>Auto</span>
            {!picked && <Check />}
          </button>
          <hr />
          {WORK_STAGES.map((s) => (
            <button key={s} role="menuitemradio" aria-checked={picked === s} onClick={() => onPick(s)}>
              <StageDot stage={s} />
              <span>{s}</span>
              {picked === s && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "18 Dec" (the year only when it is not this year). */
export function shortDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
