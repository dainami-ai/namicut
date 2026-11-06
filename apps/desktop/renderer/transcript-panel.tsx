import React, { useMemo, useEffect, useRef } from "react";
import { Project, timelineWords } from "../../../packages/project-core/index";
export function TranscriptWords({
  project,
  assetId,
  time,
  selected,
  onSelect,
  seek,
}: {
  project: Project;
  assetId: string;
  time: number;
  selected: string[];
  onSelect: (ids: string[]) => void;
  seek: (t: number) => void;
}) {
  const list = useMemo(
    () => timelineWords(project, assetId),
    [project, assetId],
  );
  const active = list.findLast((w) => time >= w.start && time < w.end)?.key;
  const root = useRef<HTMLDivElement>(null);
  const lastManual = useRef(0);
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
  return (
    <div
      ref={root}
      className="transcript"
      onWheel={() => (lastManual.current = Date.now())}
    >
      {list.map((w) => (
        <button
          data-word={w.key}
          key={w.key}
          className={`${selected.includes(w.id) ? "chosen" : ""} ${w.key === active ? "current-word" : ""}`}
          onClick={(e) => {
            onSelect(
              e.metaKey || e.ctrlKey || e.shiftKey
                ? selected.includes(w.id)
                  ? selected.filter((id) => id !== w.id)
                  : [...selected, w.id]
                : [w.id],
            );
            seek(w.start);
          }}
        >
          {w.text}
        </button>
      ))}
      {!list.length && (
        <div className="empty-library">
          Transcribe a source on your timeline to edit through its words.
        </div>
      )}
    </div>
  );
}
