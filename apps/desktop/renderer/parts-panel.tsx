import React, { useEffect, useMemo, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import type { Page } from "../../../packages/project-core/page";
import type { PartStatus, PartsFile } from "../../../packages/project-core/parts";
import {
  activePartAt,
  formatPartTime,
  formatPickSummary,
  partDisplay,
  partTimelinePieces,
  resolvePartGraphics,
  type PartPiece,
} from "../../../packages/project-core/parts-timeline";
import "./parts-editor.css";

const STATUS_LABEL: Record<PartStatus, string> = {
  waiting: "Waiting",
  working: "Working",
  placed: "Placed",
  "needs-user": "Needs you",
};

function formatDurationShort(us: number): string {
  const sec = Math.round(us / 100_000) / 10;
  return `${sec}s`;
}

/**
 * Playhead-following Parts view inside the editor's Page panel.
 * Read-only: highlights the active part with its Page note, picks and graphics; click jumps playhead.
 */
export function PagePartsView({
  project,
  page,
  partsFile,
  time,
  onJump,
}: {
  project: Project;
  page: Page | null;
  partsFile: PartsFile;
  time: number;
  onJump: (timelineUs: number) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const pieces = useMemo(() => partTimelinePieces(project, partsFile), [project, partsFile]);
  const piecesByPart = useMemo(() => {
    const map = new Map<string, PartPiece[]>();
    for (const piece of pieces) {
      const list = map.get(piece.part.id);
      if (list) list.push(piece);
      else map.set(piece.part.id, [piece]);
    }
    return map;
  }, [pieces]);

  const rows = useMemo(() => {
    let prevSection = "";
    return partsFile.parts.map((part) => {
      const display = partDisplay(part, page, prevSection);
      if (display.section) prevSection = display.section;
      const partPieces = piecesByPart.get(part.id) ?? [];
      const firstPiece = partPieces[0] ?? null;
      return { part, display, partPieces, firstPiece };
    });
  }, [partsFile.parts, page, piecesByPart]);

  const activePiece = activePartAt(pieces, time);
  const activePartId = activePiece?.part.id ?? "";

  useEffect(() => {
    if (!activePartId || !listRef.current) return;
    const node = [...listRef.current.querySelectorAll<HTMLElement>("[data-part-id]")].find(
      (el) => el.dataset.partId === activePartId,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [activePartId]);

  return (
    <div className="parts-list" ref={listRef} role="list" aria-label="Parts">
      {rows.map(({ part, display, partPieces, firstPiece }) => {
        const isActive = part.id === activePartId;
        const canJump = firstPiece !== null;
        const timeLabel = firstPiece
          ? formatPartTime(firstPiece.start)
          : part.source
            ? "Cut"
            : "—";
        const graphics = isActive ? resolvePartGraphics(part, project) : [];
        const hasDetails =
          isActive &&
          (display.pageNotes.length > 0 ||
            display.attachedFiles.length > 0 ||
            part.notes.length > 0 ||
            graphics.length > 0 ||
            part.picks.length > 0 ||
            partPieces.length > 1);

        return (
          <button
            key={part.id}
            type="button"
            role="listitem"
            className={"part-row" + (isActive ? " active" : "")}
            data-part-id={part.id}
            data-status={part.status}
            aria-current={isActive ? "true" : undefined}
            disabled={!canJump}
            title={
              canJump
                ? `Jump to ${timeLabel} · ${STATUS_LABEL[part.status]}`
                : part.source
                  ? `Cut from timeline · ${STATUS_LABEL[part.status]}`
                  : `Not matched in video · ${STATUS_LABEL[part.status]}`
            }
            onClick={() => {
              if (firstPiece) onJump(firstPiece.start);
            }}
          >
            <span className="part-row-head">
              <span className="part-row-time">{timeLabel}</span>
              <span className="part-row-summary">
                {display.showSection ? (
                  <>
                    <span className="part-row-section">{display.section}</span>
                    {display.snippet && (
                      <>
                        <span className="part-row-sep"> · </span>
                        <span>{display.snippet}</span>
                      </>
                    )}
                  </>
                ) : (
                  <span>{display.snippet || display.label}</span>
                )}
              </span>
              <i
                className={`part-row-dot status-${part.status}`}
                title={STATUS_LABEL[part.status]}
                aria-label={STATUS_LABEL[part.status]}
              />
            </span>

            {hasDetails && (
              <span className="part-row-body">
                {partPieces.length > 1 && (
                  <span className="part-row-card-meta">
                    Split into {partPieces.length} pieces on timeline
                  </span>
                )}

                {(display.pageNotes.length > 0 || display.attachedFiles.length > 0) && (
                  <span className="part-row-group">
                    <span className="part-row-group-label">Page note</span>
                    {display.pageNotes.map((line, i) => (
                      <span key={i} className="part-row-note">
                        {line}
                      </span>
                    ))}
                    {display.attachedFiles.length > 0 && (
                      <span className="part-row-files">
                        {display.attachedFiles.map((name, i) => (
                          <span key={i} className="part-row-file" title={name}>
                            {name}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                )}

                {part.notes.length > 0 && (
                  <span className="part-row-group">
                    <span className="part-row-group-label">
                      {part.status === "needs-user" ? "Needs you" : "Notes"}
                    </span>
                    {part.notes.map((note, i) => (
                      <span
                        key={i}
                        className={
                          "part-row-agent-note" +
                          (part.status === "needs-user" ? " needs-user" : "")
                        }
                      >
                        {note}
                      </span>
                    ))}
                  </span>
                )}

                {graphics.length > 0 && (
                  <span className="part-row-group">
                    <span className="part-row-group-label">Graphics</span>
                    {graphics.map((g) => (
                      <span key={g.id} className="part-row-card">
                        <span className="part-row-card-title">
                          <span>{g.name}</span>
                          {g.duration !== null && (
                            <span className="part-row-graphic-badge">
                              {formatDurationShort(g.duration)}
                            </span>
                          )}
                        </span>
                      </span>
                    ))}
                  </span>
                )}

                {part.picks.length > 0 && (
                  <span className="part-row-group">
                    <span className="part-row-group-label">Picks</span>
                    {part.picks.map((pick, i) => {
                      const info = formatPickSummary(pick, project.assets);
                      const meta = [info.range, ...info.details].join(" · ");
                      return (
                        <span key={`${pick.assetId}-${i}`} className="part-row-card">
                          <span className="part-row-card-title">
                            <span>{info.assetName}</span>
                          </span>
                          <span className="part-row-card-meta">{meta}</span>
                        </span>
                      );
                    })}
                  </span>
                )}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
