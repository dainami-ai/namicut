import type { ReviewNote } from "../../../packages/project-core/review";
import type { AgentRow } from "./agents-ui";

type Worker = Pick<AgentRow, "task" | "closed" | "stopped" | "client">;

/** A changed result or version must be explicitly selected again. */
export function reviewRow(note: ReviewNote, agents: Worker[]) {
  const worker = agents.find(
    (a) =>
      !a.stopped &&
      !a.closed &&
      a.task?.projectId === note.evidence.projectId &&
      a.task.noteIds.includes(note.id),
  );
  const done = note.status === "accepted";
  const missing = note.current.issue === "target-missing";
  const ready = note.status === "needs-review";
  const stale = ready && (note.stale || note.current.issue || !note.result);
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
              : "Open";
  return {
    note,
    done,
    label,
    worker,
    action,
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
