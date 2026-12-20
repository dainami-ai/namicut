import { FileDrag } from "./file-drag";
import { ProjectPublish, usePack } from "./project-publish";
import { ProjectPage } from "./project-page";
import { usePage } from "./page-blocks";
import type { Block } from "../../../packages/project-core/page";
import React, { useEffect, useState, type ReactNode } from "react";
import type { Project } from "../../../packages/project-core/index";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { emptyDraft, type PublishDraft } from "../../../packages/project-core/home-types";
import "./delivery-home.css";
const bytes = (n: number) =>
  n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`;
const duration = (n: number) => `${Math.floor(n / 6e7)}:${String(Math.floor(n / 1e6) % 60).padStart(2, "0")}`;
const video = (r: ExportRecord) => !r.kind || r.kind === "video";
export function ProjectOverview({
  project,
  tab,
  delivery,
  busy = false,
  previewURL,
  onEdit,
  onPlayAt,
  onExport,
  onMarkFinal,
  onReveal,
  onRecord,
  onSeek,
  send,
  beside,
  stage,
}: {
  /** The stage Home shows for this project. */
  stage?: string;
  project: Project;
  tab: "page" | "publish";
  delivery: DeliveryManifest;
  busy?: boolean;
  previewURL: (r: ExportRecord) => string;
  onEdit: () => void;
  onPlayAt?: (timelineUs: number) => void;
  onExport: () => void;
  onMarkFinal: (id: string) => Promise<void>;
  onReveal: (r: ExportRecord) => void;
  onRecord: () => void;
  onSeek?: (timeUs: number) => void;
  send: (m: string, a?: any) => Promise<any>;
  /** The beside-a-chat menu; shown in the page head (Page) or the top row (Publish). */
  beside?: ReactNode;
}) {
  const [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [info, setInfo] = useState<any>(null),
    [draft, setDraft] = useState<PublishDraft>(emptyDraft()),
    [saving, setSaving] = useState(false);
  const doc = usePage(project.id);
  const packDoc = usePack(project.id);
  useEffect(() => {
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
          setDraft(v.draft);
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
  }, [project.id]);
  const final = delivery.exports.find((r) => r.id === delivery.finalExportId),
    preview =
      delivery.exports.find((r) => r.id === selected) ||
      final ||
      [...delivery.exports].reverse().find(video) ||
      delivery.exports.at(-1);
  const stale =
    final &&
    (final.contentHash && info ? final.contentHash !== info.contentHash : project.revision > final.revision);
  async function act(fn: () => Promise<any>) {
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(String(e));
      return null;
    }
  }
  /** The Page's Details card picks a stage (or Auto); Home's list says which stage that shows. */
  async function setStage(stage: string) {
    await act(async () => {
      setDraft(await window.nami.call("projectStage", { id: project.id, stage }));
      void send("projects");
    });
  }
  /** The Delivery checklist saves as soon as you tick it. */
  async function setChecklist(checklist: string[]) {
    await act(async () => {
      setDraft(
        await window.nami.call("saveDraft", {
          projectId: project.id,
          version: draft.version,
          changes: { checklist },
        }),
      );
    });
  }
  /** "Move to Publish" on a Page block: it moves into the pack's More section. */
  function moveToPublish(b: Block) {
    if (!packDoc.pack) return;
    const { id: _i, by: _b, agent: _a, editedBy: _e, updatedAt: _u, ...rest } = b;
    if (packDoc.edit([{ op: "add", block: rest }])) doc.edit([{ op: "remove", id: b.id }]);
  }
  /** A saved change from elsewhere (the linked brief). */
  function savedElsewhere(v: PublishDraft) {
    setDraft(v);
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
        onError={() => setError("This export is unavailable. Show it in Finder to check its location.")}
      />
    ) : r.kind === "audio" ? (
      <div className="project-audio-preview">
        <span>♫</span>
        <audio key={r.id} controls preload="metadata" src={previewURL(r)} />
      </div>
    ) : (
      <div className="project-text-preview">
        <span>≡</span>
        <h3>{r.kind === "subtitles" ? "Timed subtitles" : "Edited transcript"}</h3>
        <p>{r.path.split("/").at(-1)}</p>
        <button onClick={() => onReveal(r)}>Show file</button>
      </div>
    );
  }
  return (
    <main className="project-home flat-page">
      {error && (
        <div role="alert" className="home-error">
          {error}
          <button onClick={() => setError("")}>Dismiss</button>
        </div>
      )}
      {tab === "page" && (
        <ProjectPage
          project={project}
          doc={doc}
          draft={draft}
          stage={stage}
          stageDisabled={!info || busy || saving}
          onStage={(stage) => void setStage(stage)}
          busy={busy}
          act={act}
          setDraft={savedElsewhere}
          extraMenu={(b) => (packDoc.pack ? [{ label: "Move to Publish", run: () => moveToPublish(b) }] : [])}
          onRecord={onRecord}
          onSeek={onSeek}
          onPlayAt={onPlayAt}
          onEdit={onEdit}
          beside={beside}
        />
      )}
      {tab === "publish" && beside && <div className="publish-beside">{beside}</div>}
      {tab === "publish" && !!delivery.exports.length && (
        <div className="flow-exports">
          <section className="project-final">
            <div className="home-section-heading">
              <h2>
                {preview?.id === final?.id && preview
                  ? "Final video"
                  : preview
                    ? "Latest export"
                    : "Your finished video"}
              </h2>
              {final && <span className="home-stage-badge">Final selected</span>}
            </div>
            <div className="project-preview-frame">{preview && player(preview)}</div>
            {preview && (
              <div className="project-preview-meta">
                <span>
                  {video(preview)
                    ? `${preview.width} × ${preview.height} · ${duration(preview.duration)} · ${preview.fps} fps`
                    : preview.format?.toUpperCase()}
                </span>
                <button disabled={busy} onClick={() => onReveal(preview)}>
                  Show file ↗
                </button>
                {video(preview) && preview.id !== final?.id && (
                  <button disabled={busy || saving} onClick={() => void mark(preview.id)}>
                    Set as final
                  </button>
                )}
              </div>
            )}
            {stale && (
              <div className="project-stale">
                <strong>Newer edits are ready to export</strong>
                <p>Your selected final remains safe. Export again to include the latest changes.</p>
              </div>
            )}
          </section>
          <div className="project-exports-page">
            <div className="home-section-heading">
              <div>
                <h2>Export history</h2>
              </div>
              <button className="home-primary" disabled={busy || !project.clips.length} onClick={onExport}>
                New export…
              </button>
            </div>
            <div className="project-exports-grid">
              <div className="project-export-list">
                {[...delivery.exports].reverse().map((r) => (
                  <article className={selected === r.id ? "active" : ""} key={r.id}>
                    <button onClick={() => setSelected(r.id)}>
                      <span className="export-kind">{(r.kind || "video").toUpperCase()}</span>
                      <strong>{r.path.split("/").at(-1)}</strong>
                      <span>
                        {video(r) ? `${r.width} × ${r.height} · ${r.fps} fps` : r.format?.toUpperCase()} ·{" "}
                        {bytes(r.bytes || 0)} · Revision {r.revision}
                      </span>
                      <small>
                        {new Date(r.createdAt).toLocaleString()}
                        {r.id === final?.id ? " · Final video" : ""}
                      </small>
                    </button>
                    <div className="home-actions">
                      <FileDrag source={{ projectId: project.id, kind: "export", id: r.id }} />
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
                        <button disabled={busy || saving} onClick={() => void mark(r.id)}>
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
                    {r.copyPath && <p className="home-muted">Copy: {r.copyPath}</p>}
                    {r.copyError && (
                      <p className="home-error">
                        Delivery copy failed. The completed project export is safe. Use Save copy to retry.
                      </p>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
      {tab === "publish" && !delivery.exports.length && (
        <p className="home-muted">No exports yet — click Export in the top bar.</p>
      )}
      {tab === "publish" && (
        <ProjectPublish
          doc={packDoc}
          project={project}
          delivery={delivery}
          draft={draft}
          madeFor={doc.page?.madeFor ?? []}
          busy={busy || !info}
          onChecklist={(list) => void setChecklist(list)}
          previewURL={previewURL}
        />
      )}
    </main>
  );
}
