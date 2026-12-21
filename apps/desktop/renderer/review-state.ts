import {
  reviewDone,
  type ReviewNote,
} from "../../../packages/project-core/review";
import type { AgentRow } from "./agents-ui";

type Worker = Pick<AgentRow, "task" | "closed" | "stopped" | "client">;

/** A changed result or version must be explicitly selected again. */
export function reviewRow(note: ReviewNote, agents: Worker[]) {
  // Agent rows can arrive a tick later than the committed project or its undo.
  const worker = note.status === "prepared" ? agents.find(
    (a) =>
      !a.stopped &&
      !a.closed &&
      a.task?.projectId === note.evidence.projectId &&
      a.task.noteIds.includes(note.id),
  ) : undefined;
  const done = reviewDone(note);
  const missing = note.current.issue === "target-missing";
  const ready = note.status === "needs-review";
  const stale =
    ready &&
    (note.stale ||
      note.current.issue ||
      !note.result ||
      note.result.time !== note.current.time);
  const action =
    done || missing || worker || stale ? null : ready ? "approve" : "prepare";
  const label = done
    ? "Done"
    : missing
      ? "Needs location"
      : worker
        ? "Working"
        : stale
          ? "Needs refresh"
          : ready
            ? "Ready"
            : note.report?.outcome === "blocked"
              ? "Blocked"
              : note.status === "prepared"
                ? "Prepared"
                : "Open";
  return {
    note,
    done,
    label,
    worker,
    action,
    batchKey: JSON.stringify([
      note.id,
      note.version,
      note.status,
      label,
      note.result?.id,
    ]),
    selection: action
      ? JSON.stringify([note.id, note.version, action, note.result?.id])
      : null,
  };
}

export function reviewRows(notes: ReviewNote[], agents: Worker[]) {
  return notes
    .map((n) => reviewRow(n, agents))
    .sort((a, b) => a.note.current.time - b.note.current.time);
}

type Marker = Pick<ReviewNote, "id" | "text" | "current"> & { draft?: boolean };
export function markerGroups(
  notes: ReviewNote[],
  zoom: number,
  drafts: { time: number; text: string }[] = [],
) {
  const groups: { left: number; notes: Marker[] }[] = [];
  const active: Marker[] = notes.filter(
    (n) => !reviewDone(n) && n.current.issue !== "target-missing",
  );
  drafts.forEach((n, i) =>
    active.push({
      id: "draft:" + i,
      text: n.text || "Add a description",
      current: { time: n.time },
      draft: true,
    }),
  );
  for (const note of active.sort((a, b) => a.current.time - b.current.time)) {
    const left = (note.current.time * zoom) / 1e6;
    const last = groups.at(-1);
    if (last && left - last.left < 26) last.notes.push(note);
    else groups.push({ left, notes: [note] });
  }
  // A marker at frame zero must fit to the right of Tracks. A badge
  // shifted right can cover the next group, so fold it in if needed.
  const first = groups[0];
  if (first) {
    const radius = (count: number) => (count > 1 ? 12 : 6);
    first.left = Math.max(first.left, radius(first.notes.length));
    const next = groups[1];
    if (
      next &&
      next.left - first.left <
        radius(first.notes.length) + radius(next.notes.length) + 2
    ) {
      first.notes.push(...next.notes);
      first.left = Math.max(first.left, radius(first.notes.length));
      groups.splice(1, 1);
    }
  }
  return groups;
}
