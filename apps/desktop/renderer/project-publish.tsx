import React from "react";
import type { PublishDraft } from "../../../packages/project-core/home-types";
import type { ExportRecord } from "../../../packages/project-core/delivery";
export function ProjectPublish({
  draft,
  dirty,
  saving,
  busy,
  info,
  change,
  save,
  act,
  final,
  onReveal,
  setDraft,
}: {
  draft: PublishDraft;
  dirty: boolean;
  saving: boolean;
  busy: boolean;
  info: any;
  change: (v: Partial<PublishDraft>) => void;
  save: () => Promise<any>;
  act: (fn: () => Promise<any>) => Promise<any>;
  final: ExportRecord | undefined;
  onReveal: (r: ExportRecord) => void;
  setDraft: (v: PublishDraft) => void;
}) {
  return (
    <section className="project-publish">
      <div className="home-section-heading">
        <div>
          <h2>Publishing pack</h2>
          <p className="home-muted">
            Prepare locally, then copy into your OS or publishing tools.
          </p>
        </div>
        <button
          className="home-primary"
          disabled={!info || busy || saving || !dirty}
          onClick={() => void save()}
        >
          {saving ? "Saving…" : dirty ? "Save publishing draft" : "Draft saved"}
        </button>
      </div>
      <div className="publish-grid">
        <div>
          {(
            [
              ["title", "Video title"],
              ["description", "Description"],
              ["caption", "Social post caption"],
              ["tags", "Tags"],
            ] as const
          ).map(([key, label]) => (
            <label className="home-label" key={key}>
              {label}
              {key === "description" || key === "caption" ? (
                <textarea
                  disabled={saving || busy || !info}
                  rows={key === "description" ? 7 : 4}
                  value={draft[key]}
                  onChange={(e) => change({ [key]: e.target.value })}
                />
              ) : (
                <input
                  disabled={saving || busy || !info}
                  value={draft[key]}
                  onChange={(e) => change({ [key]: e.target.value })}
                />
              )}
            </label>
          ))}
          <div className="home-actions">
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("copyPublish", {
                    text: `${draft.title}\n\n${draft.description}\n\n${draft.caption}\n\n${draft.tags}`,
                  }),
                )
              }
            >
              Copy publishing text
            </button>
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("exportPublish", {
                    text: `${draft.title}\n\n${draft.description}\n\n${draft.caption}\n\n${draft.tags}`,
                  }),
                )
              }
            >
              Save text file…
            </button>
          </div>
        </div>
        <aside className="project-summary">
          <h2>Delivery checklist</h2>
          {[
            "Final video reviewed",
            "Subtitles checked",
            "Thumbnail ready",
            "Description ready",
          ].map((t) => (
            <label className="home-check" key={t}>
              <input
                disabled={saving || busy || !info}
                type="checkbox"
                checked={draft.checklist.includes(t)}
                onChange={(e) =>
                  change({
                    checklist: e.target.checked
                      ? [...draft.checklist, t]
                      : draft.checklist.filter((s) => s !== t),
                  })
                }
              />
              {t}
            </label>
          ))}
          <hr />
          <span className="home-eyebrow">FINAL FILE</span>
          <p className="file-path">
            {final?.path || "No final video selected"}
          </p>
          {final && (
            <button onClick={() => onReveal(final)}>Show final video ↗</button>
          )}
          <hr />
          <span className="home-eyebrow">EXISTING OS BRIEF</span>
          <p className="file-path">
            {draft.brief || "Link your existing brief or publishing document."}
          </p>
          <button
            disabled={busy || saving || !info}
            onClick={() =>
              void act(async () => {
                if (dirty && !(await save())) return;
                const v = await window.nami.call("chooseBrief");
                if (v) setDraft(v);
              })
            }
          >
            {draft.brief ? "Change linked brief…" : "Link brief…"}
          </button>
          {draft.brief && (
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("fileAction", {
                    target: "brief",
                    action: "open",
                  }),
                )
              }
            >
              Open brief ↗
            </button>
          )}
          <p className="home-muted">
            Linking a brief does not modify it. Publishing and scheduling stay
            in your existing tools.
          </p>
        </aside>
      </div>
    </section>
  );
}
