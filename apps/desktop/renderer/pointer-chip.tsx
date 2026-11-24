import React, { useEffect, useMemo, useState } from "react";
import type { Project } from "../../../packages/project-core/index";
import { resolvePointer, pointerLabel, clock, type PointerParts } from "../pointer";

const PART_LABELS: [keyof PointerParts, string][] = [
  ["clips", "Selected clips"],
  ["time", "Their time range"],
  ["words", "Selected transcript words"],
  ["notes", "Ticked review notes (with drawings)"],
  ["frame", "A picture of the playhead frame"],
];

/**
 * "⌖ Codex sees: …" in the timeline toolbar: exactly what an agent gets from editor_pointer when
 * the user says "fix this". The popover lets the user switch any part off.
 */
export function PointerChip({
  project, clipIds, wordKeys, noteIds, playhead, parts, setParts, agent, onClear,
}: {
  project: Project;
  clipIds: string[];
  wordKeys: string[];
  noteIds: string[];
  playhead: number;
  parts: PointerParts;
  setParts: (p: PointerParts) => void;
  agent: string;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const all = { clips: true, time: true, words: true, notes: true, frame: parts.frame };
  const pointer = { projectId: project.id, clipIds, wordKeys, noteIds, playhead, at: 0 };
  const everything = useMemo(() => resolvePointer(project, { ...pointer, parts: all }), [project, clipIds, wordKeys, noteIds, playhead, parts.frame]);
  const shared = useMemo(() => resolvePointer(project, { ...pointer, parts }), [project, clipIds, wordKeys, noteIds, playhead, parts]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(".pointer-chip")) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  if (everything.empty && !parts.frame) return null;
  const label = shared.empty ? "nothing (all parts off)" : pointerLabel(shared);
  const detail: Record<keyof PointerParts, string> = {
    clips: everything.clips?.map((c) => c.name).join(", ") || "none selected",
    time: everything.range ? `${clock(everything.range.start)}–${clock(everything.range.end)}` : "—",
    words: everything.words ? `“${everything.words.text.slice(0, 60)}${everything.words.text.length > 60 ? "…" : ""}”` : "none selected",
    notes: everything.notes?.map((n) => n.text).join(" · ").slice(0, 80) || "none ticked in Review",
    frame: clock(playhead),
  };
  return (
    <span className="pointer-chip">
      <button className="pointer-chip-button" aria-expanded={open} onClick={() => setOpen(!open)} title={`What ${agent} reads when you say “fix this”`}>
        ⌖ {agent} sees: {label}
      </button>
      <button className="pointer-chip-clear" aria-label="Clear what the agent sees" onClick={onClear}>✕</button>
      {open && (
        <div className="pointer-pop" role="dialog" aria-label={`What ${agent} sees`}>
          <strong>What {agent} sees right now</strong>
          <p>Exactly what the agent gets when you say “fix this”. Turn off anything you don't want to share. Nothing is sent until the agent asks.</p>
          {PART_LABELS.map(([k, text]) => (
            <label key={k} className="pointer-part">
              <input type="checkbox" checked={parts[k]} onChange={(e) => setParts({ ...parts, [k]: e.target.checked })} />
              <span>
                {text}
                <small>{detail[k]}</small>
              </span>
            </label>
          ))}
        </div>
      )}
    </span>
  );
}
