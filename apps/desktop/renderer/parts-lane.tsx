import React, { useEffect, useMemo, useRef, useState } from "react";
import { seconds, ticks, type Project } from "../../../packages/project-core/index";
import type { Page } from "../../../packages/project-core/page";
import type { PartsFile } from "../../../packages/project-core/parts";
import { useClockValue, type PlaybackClock } from "./playback-clock";
import {
  activePartAt,
  formatPartTime,
  partDisplay,
  partTimelinePieces,
  type PartPiece,
} from "../../../packages/project-core/parts-timeline";
import "./parts-editor.css";
import { onApp } from "./app-events";

const EMPTY_PARTS: PartsFile = { schemaVersion: 1, version: 0, updatedAt: "", film: null, parts: [] };

function unwrapParts(raw: any): PartsFile {
  if (!raw || typeof raw !== "object") return EMPTY_PARTS;
  if (Array.isArray(raw.parts)) return raw as PartsFile;
  if (raw.file && Array.isArray(raw.file.parts)) return raw.file as PartsFile;
  if (raw.partsFile && Array.isArray(raw.partsFile.parts)) return raw.partsFile as PartsFile;
  return EMPTY_PARTS;
}

/**
 * Loads `parts.nami.json` read-only for the open project.
 * Updates on the app's own save notifications (`type: "parts"`) and on window focus
 * (never file watching: NFS mounts send no file-change events).
 */
export function useParts(projectId: string): PartsFile {
  const [partsFile, setPartsFile] = useState<PartsFile>(EMPTY_PARTS);
  const currentId = useRef(projectId);
  currentId.current = projectId;

  useEffect(() => {
    setPartsFile(EMPTY_PARTS);
    if (!projectId) return;
    let live = true;
    const refresh = () => {
      void window.nami
        .call("parts", { projectId })
        .then((raw: unknown) => {
          if (live && currentId.current === projectId) setPartsFile(unwrapParts(raw));
        })
        .catch(() => {});
    };
    refresh();
    const off = onApp((e: any) => {
      if (e.type === "parts" && e.projectId === projectId) refresh();
    });
    const onFocus = () => refresh();
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      off();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [projectId]);

  return partsFile;
}

export function PartsIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <line x1="6" y1="3" x2="6" y2="13" />
      <line x1="10.5" y1="3" x2="10.5" y2="13" />
    </svg>
  );
}

/**
 * Read-only Parts lane placed directly below the timeline ruler and above the clip lanes.
 * Hidden completely when the project has no parts, so projects without parts look identical to today.
 */
export function PartsLane({
  project,
  partsFile,
  page,
  zoom,
  clock,
  selectedPartId,
  lit,
  onSelectPiece,
  onSeek,
}: {
  project: Project;
  partsFile: PartsFile;
  page: Page | null;
  zoom: number;
  clock: PlaybackClock;
  selectedPartId: string;
  lit: boolean;
  onSelectPiece: (piece: PartPiece) => void;
  onSeek: (t: number) => void;
}) {
  const pieces = useMemo(() => partTimelinePieces(project, partsFile), [project, partsFile]);
  const displays = useMemo(() => {
    const map = new Map<string, ReturnType<typeof partDisplay>>();
    let prevSection = "";
    for (const part of partsFile.parts) {
      const info = partDisplay(part, page, prevSection);
      map.set(part.id, info);
      if (info.section) prevSection = info.section;
    }
    return map;
  }, [partsFile.parts, page]);

  // Redraws only when the playhead moves into another part, not on every tick.
  const active = useClockValue(clock, (time) => activePartAt(pieces, time));

  if (!partsFile.parts.length) return null;

  return (
    <div
      className={"track track-parts" + (lit ? " lane-lit" : "")}
      data-track-id="parts"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onSeek(ticks((e.clientX - e.currentTarget.getBoundingClientRect().left - 144) / zoom));
        }
      }}
    >
      <div className="track-label">
        <PartsIcon size={14} />
        <span>Parts</span>
      </div>
      {pieces.map((piece) => {
        const info = displays.get(piece.part.id);
        const label = info?.label || piece.part.section || piece.part.name || "Part";
        const needsUser = piece.part.status === "needs-user";
        const isActive =
          active?.part.id === piece.part.id && active.pieceIndex === piece.pieceIndex;
        const isSelected = selectedPartId === piece.part.id;
        const width = Math.max(8, seconds(piece.end - piece.start) * zoom);
        const rangeText = `${formatPartTime(piece.start)}–${formatPartTime(piece.end)}`;
        const tip = [
          info?.section && info.section !== label ? `${info.section} · ${label}` : label,
          piece.pieceCount > 1 ? `(${piece.pieceIndex + 1}/${piece.pieceCount})` : "",
          rangeText,
          needsUser ? "Needs you" : "",
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <button
            key={`${piece.part.id}:${piece.clipId}:${piece.pieceIndex}`}
            type="button"
            className={
              "part-segment" +
              (isActive ? " active" : "") +
              (isSelected ? " selected" : "") +
              (needsUser ? " needs-user" : "")
            }
            data-part-id={piece.part.id}
            data-piece-index={piece.pieceIndex}
            data-start={piece.start}
            data-end={piece.end}
            aria-pressed={isSelected}
            title={tip}
            style={{
              left: 144 + seconds(piece.start) * zoom,
              width,
            }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectPiece(piece);
            }}
          >
            <span className="part-segment-label">{label}</span>
            {needsUser && <i className="part-needs-dot" aria-label="Needs you" />}
          </button>
        );
      })}
    </div>
  );
}
