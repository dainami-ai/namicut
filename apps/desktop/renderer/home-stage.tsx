import React from "react";
import { WORK_STAGES, type WorkStage } from "../../../packages/project-core/home-types";
import { SubmenuItem } from "./project-menu";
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
  return (
    <SubmenuItem icon="stage" label="Change stage" disabled={disabled}>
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
    </SubmenuItem>
  );
}

/** "18 Dec" (the year only when it is not this year). */
export function shortDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
