import { Menu } from "./materials-grid";
import React, { memo, useState } from "react";
import type { ReviewNote } from "../../../packages/project-core/review";
import { markerGroups, type reviewRow } from "./review-state";

export const imageURL = (p: string, id: string, kind = "clean") =>
  `nami-media://review/${p}/${id}/${kind}`;
export const stamp = (t: number) =>
  `${Math.floor(t / 60e6)
    .toString()
    .padStart(2, "0")}:${((t / 1e6) % 60).toFixed(2).padStart(5, "0")}`;

export type ReviewMenu = { id: string; anchor: HTMLElement } | null;

type Props = {
  rows: ReturnType<typeof reviewRow>[];
  busy: boolean;
  selection: string[] | null;
  setSelection: (selection: string[]) => void;
  menu: ReviewMenu;
  setMenu: (menu: ReviewMenu) => void;
  openNote: (note: ReviewNote) => void;
};

// Keep the list out of playback ticks. Menu actions use the current project in ReviewWorkspace.
export const ReviewCards = memo(function ReviewCards({
  rows,
  busy,
  selection,
  setSelection,
  menu,
  setMenu,
  openNote,
}: Props) {
  return rows.map(({ note: n, worker, label, batchKey: key }) => {
    const checked = !!key && !!selection?.includes(key);
    const content = (
      <>
        <img
          loading="lazy"
          alt=""
          src={imageURL(n.evidence.projectId, n.evidence.id, "marked")}
        />
        <span className="review-copy">
          <span className="review-meta">
            <time>{stamp(n.current.time)}</time>
            {label !== "Open" && (
              <span className="review-state" data-state={label}>
                {label}
              </span>
            )}
          </span>
          <span className="review-text">{n.text}</span>
          {worker && <small>{worker.client}</small>}
          {n.report?.reason && <small>{n.report.reason}</small>}
          {n.stale && n.status === "accepted" && (
            <small>Video changed since approval</small>
          )}
        </span>
      </>
    );
    return (
      <article key={n.id} data-note-id={n.id} className="review-card">
        {selection ? (
          <label className="review-select">
            {key && (
              <input
                type="checkbox"
                aria-label={`Select feedback ${stamp(n.current.time)}`}
                checked={checked}
                disabled={busy || (!checked && selection.length >= 100)}
                onChange={() =>
                  setSelection(
                    checked
                      ? selection.filter((v) => v !== key)
                      : [...selection, key],
                  )
                }
              />
            )}
            {content}
          </label>
        ) : (
          <>
            <button
              className="review-open-note"
              disabled={busy}
              onClick={() => openNote(n)}
            >
              {content}
            </button>
            <button
              className="review-more"
              aria-label={`Options for ${stamp(n.current.time)}`}
              aria-haspopup="menu"
              aria-expanded={menu?.id === n.id}
              disabled={busy}
              onClick={(e) =>
                setMenu(
                  menu?.id === n.id
                    ? null
                    : { id: n.id, anchor: e.currentTarget },
                )
              }
            >
              •••
            </button>
          </>
        )}
      </article>
    );
  });
});

export const ReviewMarkers = memo(function ReviewMarkers({
  notes,
  drafts,
  zoom,
  onJump,
}: {
  notes: ReviewNote[];
  drafts: { time: number; text: string }[];
  zoom: number;
  onJump: React.RefObject<((id: string) => void) | null>;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return markerGroups(notes, zoom, drafts).map(({ left, notes }) => {
    const first = notes[0],
      count = notes.length,
      draft = notes.some((n) => n.draft);
    const label =
      count > 1
        ? count + " review notes" + (draft ? " including drafts" : "")
        : (draft ? "Draft: " : "Feedback: ") + first.text;
    const open = anchor?.dataset.noteId === first.id && count > 1;
    return (
      <span
        key={first.id}
        data-review-ui="true"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          className="review-marker"
          data-draft={draft || undefined}
          style={{ left: 144 + left }}
          data-note-id={first.id}
          title={label}
          aria-label={label}
          aria-haspopup={count > 1 ? "menu" : undefined}
          onClick={(e) =>
            count === 1
              ? onJump.current?.(first.id)
              : setAnchor(open ? null : e.currentTarget)
          }
        >
          {count > 1 && (count > 99 ? "99+" : count)}
        </button>
        {open && anchor && (
          <Menu anchor={anchor} onClose={() => setAnchor(null)}>
            {notes.map((note, i) => (
              <button
                key={note.id}
                role="menuitem"
                autoFocus={!i}
                className="review-jump"
                onClick={() => {
                  setAnchor(null);
                  onJump.current?.(note.id);
                }}
              >
                {stamp(note.current.time)} · {note.draft && "Draft · "}
                {note.text}
              </button>
            ))}
          </Menu>
        )}
      </span>
    );
  });
});
