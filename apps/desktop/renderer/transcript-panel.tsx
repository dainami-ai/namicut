import React, { useMemo, useEffect, useRef, useState } from "react";
import {
  Project,
  Command,
  timelineTranscript,
} from "../../../packages/project-core/index";
export function TranscriptWords({
  mode = "paragraph",
  project,
  assetIds,
  time,
  selected,
  onSelect,
  seek,
  edit,
  disabled,
}: {
  mode?: "paragraph" | "words";
  project: Project;
  assetIds: string[];
  time: number;
  selected: string[];
  onSelect: (ids: string[]) => void;
  seek: (t: number) => void;
  edit: (c: Command) => Promise<any>;
  disabled: boolean;
}) {
  const list = useMemo(
    () => timelineTranscript(project, assetIds),
    [project, assetIds.join(",")],
  );
  const active = list.findLast((w) => time >= w.start && time < w.end)?.key;
  const root = useRef<HTMLDivElement>(null),
    lastManual = useRef(0),
    anchor = useRef(0),
    drag = useRef<{ start: number; moved: boolean } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => {
    if (!active || Date.now() - lastManual.current < 2000) return;
    const node = root.current?.querySelector(`[data-word="${active}"]`) as
      | HTMLElement
      | undefined;
    if (node && root.current) {
      const box = root.current.getBoundingClientRect(),
        rect = node.getBoundingClientRect();
      if (rect.top < box.top + 25 || rect.bottom > box.bottom - 25)
        root.current.scrollTo({
          top: root.current.scrollTop + rect.top - box.top - box.height * 0.35,
          behavior: "smooth",
        });
    }
  }, [active]);
  useEffect(() => {
    const finish = () => {
      window.setTimeout(() => {
        drag.current = null;
      }, 0);
    };
    window.addEventListener("pointerup", finish);
    return () => window.removeEventListener("pointerup", finish);
  }, []);
  async function remove() {
    if (disabled || !selected.length) return;
    await edit({ type: "cutWords", ids: selected });
    onSelect([]);
  }
  return (
    <div
      ref={root}
      className={`transcript transcript-${mode}`}
      tabIndex={0}
      aria-label="Editable transcript"
      onWheel={() => (lastManual.current = Date.now())}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          e.stopPropagation();
          void remove();
        }
        if ((e.metaKey || e.ctrlKey) && e.key === "a") {
          e.preventDefault();
          e.stopPropagation();
          onSelect(list.map((w) => w.key));
        }
      }}
    >
      {list.map((w, i) => (
        <React.Fragment key={w.key}>
          {(!i || list[i - 1].assetId !== w.assetId) && (
            <span className="transcript-source">
              {project.assets
                .find((a) => a.id === w.assetId)
                ?.name.replace(/\.(m4a|mov|mp4|wav)$/i, "")}
            </span>
          )}
          {mode === "paragraph" &&
            i > 0 &&
            list[i - 1].assetId === w.assetId &&
            (w.start - list[i - 1].end > 1000000 ||
              (/[.!?]$/.test(list[i - 1].text) && i % 14 < 5)) && (
              <span className="transcript-paragraph-break" />
            )}
          {editing === w.key ? (
            <input
              autoFocus
              className="transcript-word-edit"
              key={w.key}
              defaultValue={w.text}
              aria-label="Correct transcript word"
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setEditing(null);
              }}
              onBlur={(e) => {
                setEditing(null);
                if (e.target.value.trim() && e.target.value !== w.text)
                  void edit({
                    type: "wordText",
                    id: w.id,
                    text: e.target.value,
                  });
              }}
            />
          ) : (
            <button
              data-word={w.key}
              key={w.key}
              className={`${selected.includes(w.key) ? "chosen" : ""} ${w.key === active ? "current-word" : ""}`}
              disabled={disabled}
              title="Click to seek · Drag or Shift-click to select · Double-click to correct"
              onPointerDown={(e) => {
                if (e.button === 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey)
                  drag.current = { start: i, moved: false };
              }}
              onPointerEnter={(e) => {
                if (drag.current && e.buttons === 1) {
                  drag.current.moved = true;
                  const a = Math.min(drag.current.start, i),
                    b = Math.max(drag.current.start, i);
                  onSelect(list.slice(a, b + 1).map((word) => word.key));
                }
              }}
              onDoubleClick={() => setEditing(w.key)}
              onClick={(e) => {
                if (drag.current?.moved) {
                  drag.current = null;
                  return;
                }
                if (e.shiftKey) {
                  const a = Math.min(anchor.current, i),
                    b = Math.max(anchor.current, i);
                  onSelect([
                    ...new Set(list.slice(a, b + 1).map((w) => w.key)),
                  ]);
                } else {
                  anchor.current = i;
                  onSelect(
                    e.metaKey || e.ctrlKey
                      ? selected.includes(w.key)
                        ? selected.filter((id) => id !== w.key)
                        : [...selected, w.key]
                      : [w.key],
                  );
                  seek(w.start);
                }
              }}
            >
              {w.text}
            </button>
          )}
        </React.Fragment>
      ))}
      {!list.length && (
        <div className="empty-library">
          Transcribe a source on your timeline to edit through its words.
        </div>
      )}
    </div>
  );
}
