import React, { useEffect, useState } from "react";
import type { Project } from "../../../packages/project-core/index";
import { STAGES, type PublishDraft } from "../../../packages/project-core/home-types";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import { PageEditor, PageNotices, usePopup, type PageDoc, type MenuItem } from "./page-blocks";
import type { Block } from "../../../packages/project-core/page";
import { PageSources } from "./page-materials";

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

/** "+ Add" next to the app chips: a small menu with a tick for each app. */
function AppMenu({ madeFor, onToggle, onClose }: { madeFor: PageApp[]; onToggle: (a: PageApp) => void; onClose: () => void }) {
  const ref = usePopup(true, onClose);
  return (
    <div className="page-popup page-app-menu" ref={ref} role="menu">
      {PAGE_APPS.map((a) => (
        <button key={a} role="menuitemcheckbox" aria-checked={madeFor.includes(a)} onClick={() => onToggle(a)}>
          <span>{APP_NAMES[a]}</span>
          {madeFor.includes(a) && <span className="page-menu-key">✓</span>}
        </button>
      ))}
    </div>
  );
}

/** Overview → Page: the free-form page on the left, the Details card on the right. */
export function ProjectPage({ project, doc, draft, stageDisabled, onStage, busy, act, setDraft, extraMenu, onRecord, onSeek }: {
  project: Project;
  doc: PageDoc;
  draft: PublishDraft;
  stageDisabled: boolean;
  onStage: (stage: string) => void;
  busy: boolean;
  act: (fn: () => Promise<any>) => Promise<any>;
  setDraft: (v: PublishDraft) => void;
  extraMenu?: (b: Block) => MenuItem[];
  onRecord: () => void;
  onSeek?: (timeUs: number) => void;
}) {
  const page = doc.page;
  const [apps, setApps] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  const mine = page?.blocks.filter((b) => b.by === "user").length ?? 0;
  const madeFor = page?.madeFor ?? [];
  const toggle = (a: PageApp) =>
    doc.edit([{ op: "madeFor", apps: madeFor.includes(a) ? madeFor.filter((x) => x !== a) : PAGE_APPS.filter((x) => x === a || madeFor.includes(x)) }]);
  const brief = draft.brief;
  const briefName = brief.split("/").at(-1);
  const briefFolder = brief.slice(0, brief.length - (briefName?.length ?? 0)).replace(/\/$/, "");
  return (
    <div className="project-page-grid">
      <section className="project-page-doc" aria-label="Page">
        <PageNotices doc={doc} />
        <h2 className="page-title">{project.name}</h2>
        <p className="home-muted page-subtitle">Everything about this video. Type / for blocks.</p>
        <PageSources projectId={project.id} projectName={project.name} revision={project.revision} busy={busy} onRecord={onRecord} />
        <PageEditor
          doc={doc}
          extraMenu={extraMenu}
          onSeek={onSeek}
          emptyHint={<p className="home-muted page-agent-hint">Or ask your agent: “Write the script and a scene board on the NamiCut Page.”</p>}
        />
      </section>
      <aside className="project-summary page-details">
        <h2>Details</h2>
        <dl>
          <div className="page-details-stage">
            <dt>Stage</dt>
            <dd>
              <select aria-label="Stage" value={draft.stage} disabled={stageDisabled} onChange={(e) => onStage(e.target.value)}>
                {STAGES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </dd>
          </div>
          <div><dt>Format</dt><dd>{format(project)}</dd></div>
          <div><dt>Blocks</dt><dd>{page ? `${page.blocks.length}${mine && mine !== page.blocks.length ? ` · ${mine} by you` : ""}` : "…"}</dd></div>
          <div><dt>Saved</dt><dd>{doc.status === "saving" ? "Saving…" : doc.status === "unsaved" ? "Unsaved" : ago(page?.updatedAt || "", now)}</dd></div>
        </dl>
        <section className="page-details-part">
          <span className="home-eyebrow">MADE FOR</span>
          <div className="page-apps">
            {madeFor.map((a) => (
              <span key={a} className="page-app">
                {APP_NAMES[a]}
                <button aria-label={`Remove ${APP_NAMES[a]}`} title={`Remove ${APP_NAMES[a]}`} disabled={!page} onClick={() => toggle(a)}>×</button>
              </span>
            ))}
            <span className="page-app-add-wrap">
              <button className="page-app-add" disabled={!page} aria-haspopup="menu" aria-expanded={apps} onClick={() => setApps(!apps)}>
                {madeFor.length ? "+ Add" : "+ Add an app"}
              </button>
              {apps && <AppMenu madeFor={madeFor} onToggle={toggle} onClose={() => setApps(false)} />}
            </span>
          </div>
        </section>
        <section className="page-details-part">
          <span className="home-eyebrow">OS BRIEF</span>
          {brief ? (
            <div className="page-brief" title={brief}>
              <strong>{briefName}</strong>
              {briefFolder && <small>{briefFolder}</small>}
            </div>
          ) : (
            <p className="home-muted page-brief-empty">Link the brief or script doc this video comes from. NamiCut never changes it.</p>
          )}
          <div className="page-brief-actions">
            {brief && (
              <button onClick={() => void act(() => window.nami.call("fileAction", { target: "brief", action: "open" }))}>Open ↗</button>
            )}
            <button disabled={busy || stageDisabled} onClick={() => void act(async () => { const v = await window.nami.call("chooseBrief"); if (v) setDraft(v); })}>
              {brief ? "Change…" : "Link brief…"}
            </button>
          </div>
        </section>
      </aside>
    </div>
  );
}
