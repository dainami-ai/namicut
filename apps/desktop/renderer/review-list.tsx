import React, { memo } from "react";
import type { ReviewNote } from "../../../packages/project-core/review";
import type { reviewRow } from "./review-state";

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
  return rows.map(({ note: n, worker, label, selection: key }) => {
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
            <span className="review-state" data-state={label}>
              {label}
            </span>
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
      <article key={n.id} className="review-card">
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
