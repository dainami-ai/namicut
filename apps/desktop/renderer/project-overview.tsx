import { ProjectFiles } from "./project-files";
import { ProjectPublish } from "./project-publish";
import { ProjectPage } from "./project-page";
import { usePage } from "./page-blocks";
import React, { useEffect, useState, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import type {
  DeliveryManifest,
  ExportRecord,
} from "../../../packages/project-core/delivery";
import {
  STAGES,
  emptyDraft,
  type PublishDraft,
} from "../../../packages/project-core/home-types";
import "./delivery-home.css";
const bytes = (n: number) =>
  n > 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n > 1e6
      ? `${(n / 1e6).toFixed(1)} MB`
      : `${Math.ceil(n / 1000)} KB`;
const duration = (n: number) =>
  `${Math.floor(n / 6e7)}:${String(Math.floor(n / 1e6) % 60).padStart(2, "0")}`;
const video = (r: ExportRecord) => !r.kind || r.kind === "video";
export function ProjectOverview({
  project,
  exportRequest,
  pageRequest,
  delivery,
  busy = false,
  previewURL,
  onEdit,
  onExport,
  onMarkFinal,
  onReveal,
  onRecord,
  directory,
  send,
}: {
  project: Project;
  exportRequest?: string;
  /** "<projectId>:<n>" from the editor's Page panel: open the Page tab. */
  pageRequest?: string;
  delivery: DeliveryManifest;
  busy?: boolean;
  previewURL: (r: ExportRecord) => string;
  onEdit: () => void;
  onExport: () => void;
  onMarkFinal: (id: string) => Promise<void>;
  onReveal: (r: ExportRecord) => void;
  onRecord: () => void;
  directory: string;
  send: (m: string, a?: any) => Promise<any>;
}) {
  // A new project opens on Page until its first export; after that, on Overview.
  const [picked, setTab] = useState<string | null>(null),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [info, setInfo] = useState<any>(null),
    [draft, setDraft] = useState<PublishDraft>(emptyDraft()),
    [dirty, setDirty] = useState(false),
    [saving, setSaving] = useState(false),
    [renaming, setRenaming] = useState(false),
    [name, setName] = useState(project.name);
  const tab = picked ?? (delivery.exports.length ? "Overview" : "Page");
  const doc = usePage(project.id);
  const dirtyRef = useRef(false);
  const savedDraft = useRef<PublishDraft | null>(null);
  useEffect(() => {
    dirtyRef.current = false;
    setDirty(false);
    setDraft(emptyDraft());
  }, [project.id]);
  useEffect(() => {
    let active = true;
    setInfo(null);
    setError("");
    void window.nami
      .call("homeInfo")
      .then((v) => {
        if (active) {
          setInfo(v);
          if (!dirtyRef.current) {
            setDraft(v.draft);
            savedDraft.current = v.draft;
            setDirty(false);
          } else {
            const keys = [
              "title",
              "description",
              "caption",
              "tags",
              "stage",
              "checklist",
            ] as const;
            if (
              savedDraft.current &&
              keys.every(
                (key) =>
                  JSON.stringify(savedDraft.current![key]) ===
                  JSON.stringify(v.draft[key]),
              )
            ) {
              setDraft((local) => ({
                ...local,
                version: v.draft.version,
                brief: v.draft.brief,
                copyFolder: v.draft.copyFolder,
              }));
              savedDraft.current = v.draft;
            } else
              setError(
                "The saved publishing draft changed elsewhere. Your unsaved text is retained; copy it before reloading.",
              );
          }
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [project.id, project.revision, delivery.exports.length]);
  useEffect(() => {
    setSelected("");
    setTab(null);
    setRenaming(false);
    setName(project.name);
  }, [project.id]);
  useEffect(() => {
    if (exportRequest?.startsWith(project.id + ":")) setTab("Exports");
  }, [exportRequest, project.id]);
  useEffect(() => {
    if (pageRequest?.startsWith(project.id + ":")) setTab("Page");
  }, [pageRequest, project.id]);
  const final = delivery.exports.find((r) => r.id === delivery.finalExportId),
    preview =
      delivery.exports.find((r) => r.id === selected) ||
      final ||
      [...delivery.exports].reverse().find(video);
  const stale =
    final &&
    (final.contentHash && info
      ? final.contentHash !== info.contentHash
      : project.revision > final.revision);
  async function act(fn: () => Promise<any>) {
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(String(e));
      return null;
    }
  }
  async function save() {
    setSaving(true);
    try {
      const v = await window.nami.call("saveDraft", {
        projectId: project.id,
        version: draft.version,
        changes: draft,
      });
      setDraft(v);
      savedDraft.current = v;
      dirtyRef.current = false;
      setDirty(false);
      void send("projects");
      return v;
    } catch (e) {
      setError(String(e));
      return null;
    } finally {
      setSaving(false);
    }
  }
  /** Stage is shared by Overview and the Page's Details card. */
  async function setStage(stage: string) {
    await act(async () => {
      const v = await window.nami.call("saveDraft", {
        projectId: project.id,
        version: draft.version,
        changes: { stage },
      });
      setDraft((local) =>
        dirtyRef.current
          ? { ...local, stage: v.stage, version: v.version, updatedAt: v.updatedAt }
          : v,
      );
      savedDraft.current = v;
      void send("projects");
    });
  }
  /** A saved change from outside the Publish form (the linked brief) without losing unsaved Publish text. */
  function savedElsewhere(v: PublishDraft) {
    setDraft((local) =>
      dirtyRef.current
        ? { ...local, version: v.version, brief: v.brief, copyFolder: v.copyFolder, updatedAt: v.updatedAt }
        : v,
    );
    savedDraft.current = v;
  }
  function change(v: Partial<PublishDraft>) {
    setDraft((d) => ({ ...d, ...v }));
    dirtyRef.current = true;
    setDirty(true);
  }
  async function mark(id: string) {
    setSaving(true);
    try {
      await onMarkFinal(id);
      setSelected(id);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  function player(r: ExportRecord) {
    return video(r) ? (
      <video
        key={r.id}
        controls
        preload="metadata"
        src={previewURL(r)}
        onError={() =>
          setError(
            "This export is unavailable. Show it in Finder to check its location.",
          )
        }
      />
    ) : r.kind === "audio" ? (
      <div className="project-audio-preview">
        <span>♫</span>
        <audio key={r.id} controls preload="metadata" src={previewURL(r)} />
      </div>
    ) : (
      <div className="project-text-preview">
        <span>≡</span>
        <h3>
          {r.kind === "subtitles" ? "Timed subtitles" : "Edited transcript"}
        </h3>
        <p>{r.path.split("/").at(-1)}</p>
        <button onClick={() => onReveal(r)}>Show file</button>
      </div>
    );
  }
  return (
    <main className="project-home">
      <header className="project-home-heading">
        <div>
          <span className="home-eyebrow">PROJECT</span>
          {renaming ? (
            <div className="project-rename">
              <input
                aria-label="Project name"
                autoFocus
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenaming(false);
                  if (e.key === "Enter")
                    void act(async () => {
                      if (
                        await send("projectAction", {
                          type: "rename",
                          id: project.id,
                          name: name.trim(),
                        })
                      )
                        setRenaming(false);
                    });
                }}
              />
              <button
                disabled={!name.trim() || busy}
                onClick={() =>
                  void act(async () => {
                    if (
                      await send("projectAction", {
                        type: "rename",
                        id: project.id,
                        name: name.trim(),
                      })
                    )
                      setRenaming(false);
                  })
                }
              >
                Save
              </button>
              <button onClick={() => setRenaming(false)}>Cancel</button>
            </div>
          ) : (
            <h1>
              {project.name}
              <button
                aria-label="Rename project"
                title="Rename project"
                disabled={busy}
                onClick={() => {
                  setName(project.name);
                  setRenaming(true);
                }}
              >
                ✎
              </button>
            </h1>
          )}
          <div className="project-location">
            <span className="file-path" title={directory}>
              {directory}
            </span>
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("fileAction", { target: "project" }),
                )
              }
            >
              Show folder ↗
            </button>
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("fileAction", {
                    target: "project",
                    action: "copy",
                  }),
                )
              }
            >
              Copy path
            </button>
          </div>
        </div>
        <div className="home-actions">
          <button disabled={busy} onClick={onRecord}>
            ◉ Record
          </button>
          <button disabled={busy} onClick={onEdit}>
            Open editor
          </button>
          <button
            className="home-primary"
            disabled={busy || !project.clips.length}
            onClick={onExport}
          >
            Export…
          </button>
        </div>
      </header>
      <nav className="project-home-tabs" aria-label="Project sections">
        {["Overview", "Page", "Exports", "Files", "Publish"].map((t) => (
          <button
            className={tab === t ? "active" : ""}
            key={t}
            onClick={() => setTab(t)}
          >
            {t}
            {t === "Exports" && <span>{delivery.exports.length}</span>}
            {t === "Files" && (
              <span>{info?.files?.length ?? project.assets.length}</span>
            )}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className="home-error">
          {error}
          <button onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
      {tab === "Overview" && (
        <div className="project-overview-grid">
          <section className="project-final">
            <div className="home-section-heading">
              <h2>
                {preview?.id === final?.id && preview
                  ? "Final video"
                  : preview
                    ? "Latest export"
                    : "Your finished video"}
              </h2>
              {final && (
                <span className="home-stage-badge">Final selected</span>
              )}
            </div>
            <div className="project-preview-frame">
              {preview ? (
                player(preview)
              ) : (
                <div className="home-empty-state">
                  <span>▣</span>
                  <h2>Your finished video belongs here</h2>
                  <p>
                    Record or import footage, edit your video, then export a
                    version.
                  </p>
                  <button onClick={onEdit}>Continue editing →</button>
                </div>
              )}
            </div>
            {preview && (
              <div className="project-preview-meta">
                <span>
                  {preview.width} × {preview.height} ·{" "}
                  {duration(preview.duration)} · {preview.fps} fps
                </span>
                <button disabled={busy} onClick={() => onReveal(preview)}>
                  Show file ↗
                </button>
                {preview.id !== final?.id && (
                  <button
                    disabled={busy || saving}
                    onClick={() => void mark(preview.id)}
                  >
                    Set as final
                  </button>
                )}
              </div>
            )}
            {stale && (
              <div className="project-stale">
                <strong>Newer edits are ready to export</strong>
                <p>
                  Your selected final remains safe. Export again to include the
                  latest changes.
                </p>
              </div>
            )}
          </section>
          <aside className="project-summary">
            <h2>Working project</h2>
            <dl>
              <div>
                <dt>Scenes</dt>
                <dd>{project.scenes?.length || 0}</dd>
              </div>
              <div>
                <dt>Takes</dt>
                <dd>{project.takes.length}</dd>
              </div>
              <div>
                <dt>Source files</dt>
                <dd>{project.assets.length}</dd>
              </div>
              <div>
                <dt>Canvas</dt>
                <dd>
                  {project.canvas.width} × {project.canvas.height}
                </dd>
              </div>
              <div>
                <dt>Exports</dt>
                <dd>{delivery.exports.length}</dd>
              </div>
            </dl>
            <label className="home-label">
              Project stage
              <select
                value={draft.stage}
                disabled={!info || busy || saving}
                onChange={(e) => void setStage(e.target.value)}
              >
                {STAGES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <p className="home-muted">
              Stage is your workflow label. Exporting does not mark a video as
              published.
            </p>
            <button onClick={() => setTab("Page")}>
              Open the page →
            </button>
            <button onClick={() => setTab("Files")}>
              Browse project files →
            </button>
            <button onClick={() => setTab("Publish")}>
              Prepare publishing text →
            </button>
          </aside>
        </div>
      )}
      {tab === "Page" && (
        <ProjectPage
          project={project}
          doc={doc}
          draft={draft}
          stageDisabled={!info || busy || saving}
          onStage={(stage) => void setStage(stage)}
          busy={busy}
          act={act}
          setDraft={savedElsewhere}
        />
      )}
      {tab === "Exports" && (
        <div className="project-exports-page">
          <div className="home-section-heading">
            <div>
              <h2>Export history</h2>
              <p className="home-muted">
                Completed versions · your original edit stays editable
              </p>
            </div>
            <button
              className="home-primary"
              disabled={busy || !project.clips.length}
              onClick={onExport}
            >
              New export…
            </button>
          </div>
          {!delivery.exports.length ? (
            <div className="home-empty-state">
              <h2>No exports yet</h2>
              <p>
                Your completed video, audio and subtitle files will appear here.
              </p>
            </div>
          ) : (
            <div className="project-exports-grid">
              <div className="project-export-list">
                {[...delivery.exports].reverse().map((r) => (
                  <article
                    className={selected === r.id ? "active" : ""}
                    key={r.id}
                  >
                    <button onClick={() => setSelected(r.id)}>
                      <span className="export-kind">
                        {(r.kind || "video").toUpperCase()}
                      </span>
                      <strong>{r.path.split("/").at(-1)}</strong>
                      <span>
                        {video(r)
                          ? `${r.width} × ${r.height} · ${r.fps} fps`
                          : r.format?.toUpperCase()}{" "}
                        · {bytes(r.bytes || 0)} · Revision {r.revision}
                      </span>
                      <small>
                        {new Date(r.createdAt).toLocaleString()}
                        {r.id === final?.id ? " · Final video" : ""}
                      </small>
                    </button>
                    <div className="home-actions">
                      <button disabled={busy} onClick={() => onReveal(r)}>
                        Show file
                      </button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            window.nami.call("fileAction", {
                              action: "copy",
                              path: r.path,
                            }),
                          )
                        }
                      >
                        Copy path
                      </button>
                      {video(r) && r.id !== final?.id && (
                        <button
                          disabled={busy || saving}
                          onClick={() => void mark(r.id)}
                        >
                          Set final
                        </button>
                      )}
                      <button
                        disabled={busy}
                        onClick={() =>
                          void act(() =>
                            window.nami.call("copyExport", {
                              id: r.id,
                              final: r.id === final?.id,
                            }),
                          )
                        }
                      >
                        Save copy…
                      </button>
                    </div>
                    {r.copyPath && (
                      <p className="home-muted">Copy: {r.copyPath}</p>
                    )}
                    {r.copyError && (
                      <p className="home-error">
                        Delivery copy failed. The completed project export is
                        safe. Use Save copy to retry.
                      </p>
                    )}
                  </article>
                ))}
              </div>
              <div className="project-export-viewer">
                {(delivery.exports.find((r) => r.id === selected) ||
                  preview ||
                  delivery.exports.at(-1)) &&
                  player(
                    (delivery.exports.find((r) => r.id === selected) ||
                      preview ||
                      delivery.exports.at(-1))!,
                  )}
              </div>
            </div>
          )}
        </div>
      )}
      {tab === "Files" && (
        <ProjectFiles
          info={info}
          busy={busy}
          act={act}
          refresh={async () => setInfo(await window.nami.call("homeInfo"))}
        />
      )}
      {tab === "Publish" && (
        <ProjectPublish
          draft={draft}
          dirty={dirty}
          saving={saving}
          busy={busy}
          info={info}
          change={change}
          save={save}
          act={act}
          final={final}
          onReveal={onReveal}
          setDraft={setDraft}
        />
      )}
    </main>
  );
}
