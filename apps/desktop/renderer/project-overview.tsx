import { ProjectPublish, usePack } from "./project-publish";
import { ProjectPage } from "./project-page";
import { usePage } from "./page-blocks";
import type { Block } from "../../../packages/project-core/page";
import React, { useEffect, useState, type ReactNode } from "react";
import type { Project } from "../../../packages/project-core/index";
import type { DeliveryManifest, ExportRecord } from "../../../packages/project-core/delivery";
import { emptyDraft, type PublishDraft } from "../../../packages/project-core/home-types";
import "./delivery-home.css";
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
  onRecord: () => void;
  onSeek?: (timeUs: number) => void;
  send: (m: string, a?: any) => Promise<any>;
  /** The beside-a-chat menu; shown in the page head (Page) or the top row (Post). */
  beside?: ReactNode;
}) {
  const [error, setError] = useState(""),
    [info, setInfo] = useState<any>(null),
    [draft, setDraft] = useState<PublishDraft>(emptyDraft());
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
  /** "Move to Post" on a Page block: it moves into the pack's Notes. */
  function moveToPublish(b: Block) {
    if (!packDoc.pack) return;
    const { id: _i, by: _b, agent: _a, editedBy: _e, updatedAt: _u, ...rest } = b;
    if (packDoc.edit([{ op: "add", block: rest }])) doc.edit([{ op: "remove", id: b.id }]);
  }
  /** A saved change from elsewhere (the linked brief). */
  function savedElsewhere(v: PublishDraft) {
    setDraft(v);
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
          stageDisabled={!info || busy}
          onStage={(stage) => void setStage(stage)}
          busy={busy}
          act={act}
          setDraft={savedElsewhere}
          extraMenu={(b) => (packDoc.pack ? [{ label: "Move to Post", run: () => moveToPublish(b) }] : [])}
          onRecord={onRecord}
          onSeek={onSeek}
          onPlayAt={onPlayAt}
          onEdit={onEdit}
          beside={beside}
        />
      )}
      {tab === "publish" && beside && <div className="publish-beside">{beside}</div>}
      {tab === "publish" && (
        <ProjectPublish
          doc={packDoc}
          project={project}
          delivery={delivery}
          madeFor={doc.page?.madeFor ?? []}
          busy={busy || !info}
          previewURL={previewURL}
          onExport={onExport}
          onMarkFinal={async (id) => {
            try {
              await onMarkFinal(id);
            } catch (e) {
              setError(String(e));
            }
          }}
        />
      )}
    </main>
  );
}
