import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core/index";
import { STAGES, type PublishDraft } from "../../../packages/project-core/home-types";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import { PageEditor, PageNotices, type PageDoc } from "./page-blocks";

function format(p: Project) {
  const { width: w, height: h } = p.canvas;
  const r = w / h;
  if (Math.abs(r - 9 / 16) < 0.01) return "Short · 9:16";
  if (Math.abs(r - 16 / 9) < 0.01) return "Landscape · 16:9";
  if (Math.abs(r - 1) < 0.01) return "Square · 1:1";
  if (Math.abs(r - 4 / 5) < 0.01) return "Portrait · 4:5";
  return `${w} × ${h}`;
}
function ago(iso: string, now: number) {
  if (!iso) return "not yet";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

/** Overview → Page: the free-form page on the left, the Details card on the right. */
export function ProjectPage({ project, doc, draft, stageDisabled, onStage, busy, act, setDraft }: {
  project: Project;
  doc: PageDoc;
  draft: PublishDraft;
  stageDisabled: boolean;
  onStage: (stage: string) => void;
  busy: boolean;
  act: (fn: () => Promise<any>) => Promise<any>;
  setDraft: (v: PublishDraft) => void;
}) {
  const page = doc.page;
  const [adding, setAdding] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  const mine = page?.blocks.filter((b) => b.by === "user").length ?? 0;
  const madeFor = page?.madeFor ?? [];
  const setApps = (apps: PageApp[]) => doc.edit([{ op: "madeFor", apps }]);
  return (
    <div className="project-page-grid">
      <section className="project-page-doc" aria-label="Page">
        <PageNotices doc={doc} />
        <h2 className="page-title">{project.name}</h2>
        <p className="home-muted page-subtitle">Everything about this video. Type / for blocks.</p>
        <PageEditor
          doc={doc}
          emptyHint={<p className="home-muted page-agent-hint">Or ask your agent: “Write the script and a scene board on the NamiCut Page.”</p>}
        />
      </section>
      <aside className="project-summary page-details">
        <h2>Details</h2>
        <label className="home-label">
          Stage
          <select value={draft.stage} disabled={stageDisabled} onChange={(e) => onStage(e.target.value)}>
            {STAGES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <div className="home-label">
          Made for
          <div className="page-apps">
            {madeFor.map((a) => (
              <button key={a} className="page-app on" title={`Remove ${APP_NAMES[a]}`} disabled={!page} onClick={() => setApps(madeFor.filter((x) => x !== a))}>
                {APP_NAMES[a]}
              </button>
            ))}
            {madeFor.length < PAGE_APPS.length && (
              adding ? (
                <select autoFocus aria-label="Add an app" value="" onBlur={() => setAdding(false)} onChange={(e) => { setApps([...madeFor, e.target.value as PageApp]); setAdding(false); }}>
                  <option value="" disabled>Add an app…</option>
                  {PAGE_APPS.filter((a) => !madeFor.includes(a)).map((a) => <option key={a} value={a}>{APP_NAMES[a]}</option>)}
                </select>
              ) : (
                <button className="page-app add" aria-label="Add an app" title="Add an app" disabled={!page} onClick={() => setAdding(true)}>+</button>
              )
            )}
          </div>
        </div>
        <dl>
          <div><dt>Format</dt><dd>{format(project)}</dd></div>
          <div><dt>Blocks</dt><dd>{page ? `${page.blocks.length}${mine && mine !== page.blocks.length ? ` · ${mine} by you` : ""}` : "…"}</dd></div>
          <div><dt>Saved</dt><dd>{doc.status === "saving" ? "Saving…" : doc.status === "unsaved" ? "Unsaved" : ago(page?.updatedAt || "", now)}</dd></div>
        </dl>
        <hr />
        <span className="home-eyebrow">EXISTING OS BRIEF</span>
        <p className="file-path">{draft.brief || "Link your existing brief or script document."}</p>
        <div className="page-brief-actions">
          {draft.brief && (
            <button onClick={() => void act(() => window.nami.call("fileAction", { target: "brief", action: "open" }))}>Open brief ↗</button>
          )}
          <button disabled={busy || stageDisabled} onClick={() => void act(async () => { const v = await window.nami.call("chooseBrief"); if (v) setDraft(v); })}>
            {draft.brief ? "Change…" : "Link brief…"}
          </button>
        </div>
        <p className="home-muted">Linking never changes the file.</p>
      </aside>
    </div>
  );
}
