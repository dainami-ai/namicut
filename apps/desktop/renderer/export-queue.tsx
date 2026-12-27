import { words } from "../../../packages/project-core/platform-words";
import { FileDrag } from "./file-drag";
import React, { useState, useEffect, useRef } from "react";
import {
  isExportTerminal,
  type ExportJob,
} from "../../../packages/export/types";
import { exportFraction } from "../../../packages/export/dock-status";
import "./export-queue.css";
const clock = (us: number) => {
  const s = us / 1e6;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
};
export function ExportQueue({
  jobs,
  open,
  setOpen,
  canExport,
  onNewExport,
}: {
  jobs: ExportJob[];
  open: boolean;
  setOpen: (v: boolean) => void;
  canExport: boolean;
  onNewExport: () => void;
}) {
  const [expanded, setExpanded] = useState<string[]>([]),
    [history, setHistory] = useState(false),
    [error, setError] = useState("");
  const anchor = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, setOpen]);
  const initialized = useRef(false);
  const previous = useRef(new Map<string, string>()),
    [notice, setNotice] = useState<ExportJob | null>(null);
  useEffect(() => {
    for (const j of jobs) {
      const before = previous.current.get(j.id);
      if (!before && initialized.current && !isExportTerminal(j.stage)) {
        if (j.initiator === "user") setExpanded((ids) => [...ids, j.id]);
        else setNotice(j);
      }
      if (
        before &&
        !isExportTerminal(before as any) &&
        isExportTerminal(j.stage)
      )
        setNotice(j);
    }
    previous.current = new Map(jobs.map((j) => [j.id, j.stage]));
    initialized.current = true;
  }, [jobs]);
  const active = jobs.filter((j) => !isExportTerminal(j.stage)),
    recent = jobs.filter(
      (j) => isExportTerminal(j.stage) && (!j.dismissed || history),
    );
  async function call(method: string, args: any = {}) {
    try {
      setError("");
      await window.nami.call(method, args);
    } catch (e) {
      setError(String(e));
    }
  }
  const toggle = (id: string) =>
    setExpanded((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  function row(j: ExportJob) {
    const expandedRow = expanded.includes(j.id),
      terminal = isExportTerminal(j.stage),
      percent =
        j.stage === "queued" ? null : Math.min(100, Math.floor(exportFraction(j) * 100));
    return (
      <article key={j.id} className={`export-job export-job-${j.stage}`}>
        <button
          className="export-job-summary"
          onClick={() => toggle(j.id)}
          aria-expanded={expandedRow}
        >
          <span className="export-job-chevron" aria-hidden="true">
            {expandedRow ? "⌄" : "›"}
          </span>
          <span className="export-job-title">
            <strong title={j.projectName}>{j.projectName}</strong>
            <span>
              {j.settings.kind === "video"
                ? `${j.settings.encodedWidth} × ${j.settings.encodedHeight}`
                : j.settings.format.toUpperCase()}{" "}
              · {clock(j.range.start)}–{clock(j.range.end)}
            </span>
          </span>
          <span className="export-job-status">
            {j.stage === "completed"
              ? "✓ Done"
              : j.stage === "animations"
                ? "Animation"
                : j.stage[0].toUpperCase() + j.stage.slice(1)}
            {!terminal && percent !== null ? ` ${percent}%` : ""}
          </span>
        </button>
        {!terminal && (
          <progress
            aria-label={`${j.projectName}: ${j.message}`}
            max={100}
            {...(percent === null ? {} : { value: percent })}
          />
        )}
        {expandedRow && (
          <div className="export-job-detail">
            <p>
              {j.message}
              {j.scene ? ` · ${j.scene}` : ""}
            </p>
            {j.total !== undefined && (
              <p>
                {Math.floor(j.completed || 0)} / {Math.round(j.total)} {j.unit}
              </p>
            )}
            <p>
              {j.settings.kind === "video"
                ? `${j.settings.fps} fps · ${j.settings.preset} · `
                : ""}
              {Math.max(
                0,
                Math.round(
                  ((j.finishedAt ? Date.parse(j.finishedAt) : now) -
                    Date.parse(j.startedAt || j.createdAt)) /
                    1000,
                ),
              )}
              s elapsed{j.cached ? " · Cached animation" : ""}
              {j.result ? ` · ${(j.result.bytes / 1048576).toFixed(1)} MB` : ""}
            </p>
            <p>
              Revision {j.revision} ·{" "}
              {j.initiator === "agent" ? "Agent request" : "Your export"}
            </p>
            {j.error && (
              <p className="export-job-error">
                {j.error.replace(/^(?:Error:\s*)+/, "")}
              </p>
            )}
            {j.result && (
              <>
                <p className="export-job-path">{j.result.file}</p>
                {j.result.copyError && (
                  <p className="export-job-error">
                    Delivery copy failed: {j.result.copyError}
                  </p>
                )}
              </>
            )}
            <div className="export-job-actions">
              {j.result ? (
                <>
                  <FileDrag source={{ projectId: j.projectId, kind: "job", id: j.id }} />
                  <button
                    onClick={() =>
                      void call("exportFile", { jobId: j.id, action: "open" })
                    }
                  >
                    {j.settings.kind === "video" ? "Open video" : "Open file"}
                  </button>
                  <button
                    onClick={() =>
                      void call("exportFile", { jobId: j.id, action: "reveal" })
                    }
                  >
                    Show in {words.files}
                  </button>
                  <button
                    onClick={() =>
                      void call("exportFile", {
                        jobId: j.id,
                        action: "copyPath",
                      })
                    }
                  >
                    Copy path
                  </button>
                  <button
                    onClick={() =>
                      void call("exportFile", { jobId: j.id, action: "copy" })
                    }
                  >
                    Save a copy…
                  </button>
                </>
              ) : terminal ? (
                <button
                  onClick={() => void call("exportRetry", { jobId: j.id })}
                >
                  Retry
                </button>
              ) : (
                <button
                  disabled={j.stage === "cancelling"}
                  onClick={() => void call("exportCancel", { jobId: j.id })}
                >
                  Cancel
                </button>
              )}
              {terminal && (
                <button
                  onClick={() => void call("exportDismiss", { jobId: j.id })}
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  }
  return (
    <div
      ref={anchor}
      className="export-queue-anchor"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
          e.stopPropagation();
        }
      }}
    >
      <button
        ref={trigger}
        className="export export-queue-trigger"
        title="Export"
        aria-label={`Export${active.length ? `, ${active.length} active` : ""}${jobs.some((j) => !j.dismissed && ["failed", "interrupted"].includes(j.stage)) ? ", needs attention" : ""}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <path d="M12 3v11m-4-4 4 4 4-4M4 14v6h16v-6" />
        </svg>
        <span className="export-queue-label">Export</span>
        {active.length > 0 ? (
          <span className="export-queue-badge">{active.length}</span>
        ) : jobs.some(
            (j) => !j.dismissed && ["failed", "interrupted"].includes(j.stage),
          ) ? (
          <span
            className="export-queue-badge"
            aria-label="Export needs attention"
          >
            !
          </span>
        ) : null}
      </button>
      {!open && notice && (
        <div className="export-notice" role="status">
          <span>
            {notice.stage === "completed"
              ? "Export ready"
              : notice.stage === "failed"
                ? "Export failed"
                : !isExportTerminal(notice.stage)
                  ? "Export queued"
                  : "Export stopped"}{" "}
            · {notice.projectName}
          </span>
          <button
            onClick={() => {
              setOpen(true);
              setExpanded((ids) => [...ids, notice.id]);
              setNotice(null);
            }}
          >
            View
          </button>
          <button
            aria-label="Dismiss export notification"
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </div>
      )}
      {open && (
        <aside className="export-queue" aria-label="Export queue">
          <header>
            <strong>Export queue</strong>
            <button
              title="Collapse export queue"
              aria-label="Collapse export queue"
              onClick={() => setOpen(false)}
            >
              −
            </button>
          </header>
          <div className="export-queue-new">
            <button
              disabled={!canExport}
              title={
                canExport
                  ? "Choose export settings"
                  : "Open a project with clips to start an export"
              }
              onClick={() => {
                setOpen(false);
                onNewExport();
              }}
            >
              <span aria-hidden="true">+</span> New export…
            </button>
          </div>
          <div className="export-queue-scroll">
            {active.length > 0 && (
              <>
                <h3>In progress</h3>
                {active.map(row)}
              </>
            )}
            <div className="export-queue-section">
              <h3>{history ? "History" : "Recent"}</h3>
              {recent.length > 0 && (
                <button onClick={() => void call("exportClear")}>
                  Clear finished
                </button>
              )}
            </div>
            {recent.map(row)}
            {jobs.length === 0 && (
              <p className="export-queue-empty">
                Your exports will appear here. You can keep editing while they
                run.
              </p>
            )}
            {!history && recent.length === 0 && jobs.length > 0 && (
              <p className="export-queue-empty">No recent exports.</p>
            )}
            {error && (
              <p role="alert" className="export-job-error">
                {error}
              </p>
            )}
          </div>
          <footer>
            <button onClick={() => setHistory(!history)}>
              {history ? "Show recent" : "View history"}
            </button>
            <span>Files stay saved when dismissed</span>
          </footer>
        </aside>
      )}
    </div>
  );
}
