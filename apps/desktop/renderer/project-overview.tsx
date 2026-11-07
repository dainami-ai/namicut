import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core/index";
import type {
  DeliveryManifest,
  ExportRecord,
} from "../../../packages/project-core/delivery";
import "./project-overview.css";
export type ProjectOverviewProps = {
  project: Project;
  delivery: DeliveryManifest;
  busy?: boolean;
  previewURL: (record: ExportRecord) => string;
  onEdit: () => void;
  onExport: () => void;
  onMarkFinal: (id: string) => Promise<void>;
  onReveal: (record: ExportRecord) => void;
};
const duration = (value: number) => {
  const seconds = Math.floor(value / 1_000_000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function MovieIcon() {
  return (
    <svg
      width="34"
      height="34"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="15" rx="3" />
      <path d="m3 10 18-1M7 5l3 4m3-4 3 4m-6 4 5 3-5 3Z" />
    </svg>
  );
}
export function ProjectOverview({
  project,
  delivery,
  busy = false,
  previewURL,
  onEdit,
  onExport,
  onMarkFinal,
  onReveal,
}: ProjectOverviewProps) {
  const [selected, setSelected] = useState<string | null>(null),
    [saving, setSaving] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setSelected(null);
    setError("");
  }, [project.id]);
  const final = delivery.exports.find(
    (item) => item.id === delivery.finalExportId,
  );
  const preview =
    delivery.exports.find((item) => item.id === selected) ||
    final ||
    delivery.exports.at(-1);
  const exports = [...delivery.exports].reverse();
  const changed = final && project.revision > final.revision;
  async function mark(id: string) {
    if (saving || busy) return;
    setSaving(true);
    setError("");
    try {
      await onMarkFinal(id);
      setSelected(id);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not select the final export.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <main className="nami-project-overview">
      <div className="overview-heading">
        <div>
          <span className="overview-eyebrow">Project overview</span>
          <h1>{project.name}</h1>
          <p>
            {project.scenes?.length || 0} scenes · {project.assets.length}{" "}
            source files
          </p>
        </div>
        <div className="overview-heading-actions">
          <button onClick={onEdit}>Open editor</button>
          <button
            className="overview-primary"
            disabled={busy || !project.clips.length}
            onClick={onExport}
          >
            Export video
          </button>
        </div>
      </div>
      <div className="overview-content">
        <section className="overview-preview-section">
          <div className="overview-section-heading">
            <h2>
              {preview?.id === final?.id && preview
                ? "Final video"
                : preview
                  ? "Export preview"
                  : "Final video"}
            </h2>
            {final && (
              <button
                className="overview-final-link"
                onClick={() => setSelected(final.id)}
              >
                {preview?.id === final.id ? "Selected final" : "View final"}
              </button>
            )}
          </div>
          {preview ? (
            <>
              <div className="overview-video-frame">
                <video
                  key={preview.id}
                  controls
                  preload="metadata"
                  src={previewURL(preview)}
                  onError={() =>
                    setError(
                      "This export could not be played. Use Show file to check whether it was moved or removed.",
                    )
                  }
                />
              </div>
              <div className="overview-preview-details">
                <span>
                  {preview.width} × {preview.height} ·{" "}
                  {duration(preview.duration)} · {preview.fps} fps
                </span>
                <button disabled={busy} onClick={() => onReveal(preview)}>
                  Show file
                </button>
                {preview.id !== delivery.finalExportId && (
                  <button
                    className="overview-primary"
                    disabled={busy || saving}
                    onClick={() => void mark(preview.id)}
                  >
                    Set as final
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="overview-empty-preview">
              <MovieIcon />
              <h3>Your finished video belongs here</h3>
              <p>
                Edit your project, export a version, then choose the final
                video.
              </p>
              <button onClick={onEdit}>Continue editing</button>
            </div>
          )}
          {changed && (
            <div className="overview-status">
              <span className="overview-status-dot" />
              <div>
                <strong>Newer edits in this project</strong>
                <p>
                  Your final is from revision {final.revision}. Export again
                  when the latest changes are ready.
                </p>
              </div>
            </div>
          )}
          {!final && !!delivery.exports.length && (
            <p className="overview-final-hint">
              No final selected. Choose an export below or mark this preview as
              final.
            </p>
          )}
          {error && (
            <div className="overview-error" role="alert">
              {error}
              <button aria-label="Dismiss error" onClick={() => setError("")}>
                ×
              </button>
            </div>
          )}
        </section>
        <aside className="overview-exports">
          <div className="overview-section-heading">
            <h2>Export history</h2>
            <span>{exports.length}</span>
          </div>
          {!exports.length ? (
            <div className="overview-history-empty">
              <p>No exports yet</p>
              <span>Completed exports appear here.</span>
            </div>
          ) : (
            <div className="overview-export-list">
              {exports.map((record) => (
                <div
                  className={`overview-export-row ${preview?.id === record.id ? "is-previewed" : ""}`}
                  key={record.id}
                >
                  <button
                    className="overview-export-select"
                    onClick={() => {
                      setSelected(record.id);
                      setError("");
                    }}
                  >
                    <span className="overview-export-name">
                      Revision {record.revision}
                      {record.id === final?.id && (
                        <span className="overview-final-badge">Final</span>
                      )}
                    </span>
                    <span className="overview-export-date">
                      {date(record.createdAt)}
                    </span>
                    <span className="overview-export-meta">
                      {record.width} × {record.height} ·{" "}
                      {duration(record.duration)}
                    </span>
                  </button>
                  <div className="overview-export-actions">
                    <button onClick={() => onReveal(record)} disabled={busy}>
                      Show file
                    </button>
                    {record.id !== final?.id && (
                      <button
                        onClick={() => void mark(record.id)}
                        disabled={busy || saving}
                      >
                        Set as final
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </main>
  );
}
