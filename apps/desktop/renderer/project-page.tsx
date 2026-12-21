import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Project } from "../../../packages/project-core/index";
import { WORK_STAGES, type PublishDraft } from "../../../packages/project-core/home-types";
import { StageDot } from "./home-stage";
import { PAGE_APPS, APP_NAMES, type PageApp } from "../../../packages/project-core/page";
import { mapSourceRangeToTimeline } from "../../../packages/project-core/parts-timeline";
import { PageEditor, PageNotices, usePopup, type PageDoc, type MenuItem, type PageMatchView } from "./page-blocks";
import type { Block } from "../../../packages/project-core/page";
import { PageSources, useParts, useMaterials } from "./page-materials";
import { buildPartOverlays, usePartsView } from "./page-parts";
import { MaterialsGrid } from "./materials-grid";
import { PageMaterialsContext } from "./material-picker";
import { onPageRecord, openRecordMaterial, spotFromElement } from "./record-material";
import { spotName, type MaterialTarget } from "../../../packages/project-core/material-place";

/** Where the Page uses a file: media blocks ("Page") and table cells ("Scene board · row 3", named by the heading above). */
function pageUses(blocks: Block[] | undefined, assetId: string) {
  const ref = `asset:${assetId}`, out: string[] = [];
  let heading = "";
  for (const b of blocks ?? []) {
    if (b.type === "heading") heading = (b.text || "").trim();
    if (b.path === ref && !out.includes("Page")) out.push("Page");
    for (const f of b.files ?? []) if (f.paths.includes(ref)) out.push(`${heading || "Table"} · row ${b.header ? f.r : f.r + 1}`);
  }
  return out;
}

const DETAILS_HIDDEN_KEY = "nami-plan-details-hidden";
const DRAWER_BREAKPOINT = 960;
const COMPACT_DOC_BREAKPOINT = 540;

type PaneRect = { top: number; left: number; width: number; height: number };

function readHiddenPref(): boolean {
  try {
    return localStorage.getItem(DETAILS_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeHiddenPref(hidden: boolean) {
  try {
    if (hidden) localStorage.setItem(DETAILS_HIDDEN_KEY, "1");
    else localStorage.removeItem(DETAILS_HIDDEN_KEY);
  } catch {}
}

function PanelIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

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

/** Overview → Page: the free-form page on the left, the Details card on the right (or slide-over drawer when narrow). */
export function ProjectPage({ project, doc, draft, stage, stageDisabled, onStage, busy, act, setDraft, extraMenu, onRecord, onSeek, onPlayAt, onEdit, beside }: {
  project: Project;
  doc: PageDoc;
  draft: PublishDraft;
  /** The stage Home shows (picked, or the automatic one). */
  stage?: string;
  stageDisabled: boolean;
  onStage: (stage: string) => void;
  busy: boolean;
  act: (fn: () => Promise<any>) => Promise<any>;
  setDraft: (v: PublishDraft) => void;
  extraMenu?: (b: Block) => MenuItem[];
  onRecord: () => void;
  onSeek?: (timeUs: number) => void;
  onPlayAt?: (timelineUs: number) => void;
  onEdit?: () => void;
  beside?: React.ReactNode;
}) {
  const page = doc.page;
  const parts = usePartsView(project.id, project.revision);
  const { partForCell, partForBlock } = buildPartOverlays(parts.view, onEdit);
  const [apps, setApps] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [scriptMode, setScriptMode] = useState<"draft" | "filmed">("draft");
  const [drawerMode, setDrawerMode] = useState(false);
  const [compactDoc, setCompactDoc] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wideHidden, setWideHidden] = useState(readHiddenPref);
  const [paneRect, setPaneRect] = useState<PaneRect | null>(null);
  const [side, setSide] = useState<"materials" | "details">("materials");
  const [materialQuery, setMaterialQuery] = useState("");
  const materials = useMaterials(project.id, project.revision);
  const runMaterials = (method: string, args: any = {}) =>
    window.nami.call(method, { projectId: project.id, ...args }).then((v: any) => { materials.refresh(); return v; },
      (e: unknown) => materials.setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")));
  const sideRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const partsDoc = useParts(project.id, project.revision);
  // The spot the user was last in: the top-bar Record on the Page records a Material onto it.
  const lastSpot = useRef<MaterialTarget | null>(null);
  const recordAt = (place: MaterialTarget | undefined) => { void doc.flush?.(); openRecordMaterial({ place, spot: spotName(page, place) }); };
  const recordRef = useRef(recordAt);
  recordRef.current = recordAt;
  useEffect(() => { lastSpot.current = null; }, [project.id]);
  useEffect(() => onPageRecord(() => {
    const blocks = page?.blocks;
    const spot = lastSpot.current && blocks?.some((b) => b.id === lastSpot.current!.blockId) ? lastSpot.current : null;
    // Never clicked (or that block is gone): after the last line, so the clip is still on the Page.
    const last = blocks?.at(-1);
    recordRef.current(spot ?? (last ? { kind: "line", blockId: last.id } : undefined));
  }), [page]);
  useEffect(() => {
    const el = docRef.current;
    if (!el) return;
    const note = (e: Event) => { const spot = spotFromElement(e.target as Element); if (spot) lastSpot.current = spot; };
    el.addEventListener("focusin", note);
    el.addEventListener("mousedown", note, true);
    return () => { el.removeEventListener("focusin", note); el.removeEventListener("mousedown", note, true); };
  }, []);
  useEffect(() => { setScriptMode("draft"); setDrawerOpen(false); setApps(false); setMaterialQuery(""); }, [project.id]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const host = (grid.closest(".project-home") as HTMLElement | null) ?? grid.parentElement ?? grid;
    const measure = () => {
      const rect = host.getBoundingClientRect();
      const nextDrawer = rect.width < DRAWER_BREAKPOINT;
      setDrawerMode(nextDrawer);
      if (!nextDrawer) setDrawerOpen(false);
      setPaneRect({
        top: Math.round(rect.top),
        left: Math.round(rect.left),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
      const dw = docRef.current?.getBoundingClientRect().width ?? rect.width;
      setCompactDoc(dw < COMPACT_DOC_BREAKPOINT);
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(host);
    if (docRef.current) ro?.observe(docRef.current);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    if (!drawerOpen || !drawerMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || apps) return;
      e.preventDefault();
      e.stopPropagation();
      setDrawerOpen(false);
      toggleRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, drawerMode, apps]);

  // The Materials tab fills the column to 20 px above the bottom and stays put while the Page scrolls,
  // so a card can be dragged onto any line of a long Page.
  useLayoutEffect(() => {
    const card = sideRef.current;
    if (!card || side !== "materials" || card.classList.contains("is-drawer-card")) return;
    let box: HTMLElement | null = card.parentElement;
    while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const scroller = box ?? document.documentElement;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bottom = scroller === document.documentElement ? window.innerHeight : scroller.getBoundingClientRect().bottom;
        card.style.height = `${Math.max(240, Math.round(bottom - card.getBoundingClientRect().top - 20))}px`;
      });
    };
    fit();
    scroller.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    return () => { cancelAnimationFrame(frame); scroller.removeEventListener("scroll", fit); window.removeEventListener("resize", fit); card.style.height = ""; };
  });

  const setWideDetailsHidden = (next: boolean) => {
    setWideHidden(next);
    writeHiddenPref(next);
    if (next) setApps(false);
  };

  const closeDrawer = () => {
    setDrawerOpen(false);
    setApps(false);
    toggleRef.current?.focus();
  };

  const mine = page?.blocks.filter((b) => b.by === "user").length ?? 0;
  const madeFor = page?.madeFor ?? [];
  const toggle = (a: PageApp) =>
    doc.edit([{ op: "madeFor", apps: madeFor.includes(a) ? madeFor.filter((x) => x !== a) : PAGE_APPS.filter((x) => x === a || madeFor.includes(x)) }]);
  const brief = draft.brief;
  const briefName = brief.split("/").at(-1);
  const briefFolder = brief.slice(0, brief.length - (briefName?.length ?? 0)).replace(/\/$/, "");
  const filmId = partsDoc.view?.film ?? null;
  const hasMatch = !!(filmId && partsDoc.view && partsDoc.view.parts.length > 0);
  const mapSource = (startUs: number, endUs?: number) =>
    filmId ? mapSourceRangeToTimeline(project, filmId, { start: startUs, end: Math.max(startUs + 1, endUs ?? startUs + 1_000_000) }) : null;
  const playSource = (startUs: number, endUs?: number) => {
    const mapped = mapSource(startUs, endUs);
    if (mapped && onPlayAt) onPlayAt(mapped.start);
  };
  const matchView: PageMatchView | null = hasMatch && partsDoc.view
    ? {
        view: partsDoc.view,
        mode: scriptMode,
        onMode: setScriptMode,
        onPlaySource: playSource,
        canPlaySource: (startUs, endUs) => !!onPlayAt && !!mapSource(startUs, endUs),
      }
    : null;
  const runMatch = async () => {
    await doc.flush?.();
    await partsDoc.match();
  };

  const docked = !drawerMode && !wideHidden;
  const showTrigger = drawerMode || wideHidden;

  const count = materials.view?.items.length ?? 0;
  const detailsCard = (inDrawer: boolean) => (
    <aside
      ref={inDrawer ? undefined : sideRef}
      className={`project-summary page-details page-side${side === "materials" ? " is-materials" : ""}${inDrawer ? " is-drawer-card" : ""}`}
      aria-label={side === "materials" ? "Materials" : "Details"}
    >
      <div className="page-details-head page-side-head">
        <div className="page-side-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={side === "materials"} onClick={() => setSide("materials")}>
            Materials{materials.view && <small>{count}</small>}
          </button>
          <button type="button" role="tab" aria-selected={side === "details"} onClick={() => setSide("details")}>Details</button>
        </div>
        {inDrawer ? (
          <button
            type="button"
            className="page-details-close"
            aria-label="Close"
            title="Close"
            onClick={closeDrawer}
          >
            ×
          </button>
        ) : (
          <button
            type="button"
            className="page-details-hide"
            aria-label="Hide"
            title="Hide"
            onClick={() => setWideDetailsHidden(true)}
          >
            <PanelIcon />
            <span>Hide</span>
          </button>
        )}
      </div>
      {side === "materials" ? (
        <>
          <MaterialsGrid
            projectId={project.id}
            where="page"
            view={materials.view}
            run={runMaterials}
            setError={materials.setError}
            usedIn={(id) => pageUses(page?.blocks, id)}
            onCapture={() => openRecordMaterial()}
            query={materialQuery}
            setQuery={setMaterialQuery}
          />
          {materials.error && <p className="page-source-error" role="alert">{materials.error}</p>}
        </>
      ) : (<>
      <dl>
        <div className="page-details-stage">
          <dt>Stage</dt>
          <dd>
            <select aria-label="Stage" value={draft.stageOverride ?? "Auto"} disabled={stageDisabled} onChange={(e) => onStage(e.target.value)}>
              {["Auto", ...WORK_STAGES].map((s) => <option key={s}>{s}</option>)}
            </select>
          </dd>
        </div>
        <div><dt>Format</dt><dd>{format(project)}</dd></div>
        {hasMatch && <div><dt>Script</dt><dd>{scriptMode === "filmed" ? "As filmed" : "Draft"}</dd></div>}
        <div><dt>Blocks</dt><dd>{page ? `${page.blocks.length}${mine && mine !== page.blocks.length ? ` · ${mine} by you` : ""}` : "…"}</dd></div>
        <div><dt>Saved</dt><dd>{doc.status === "saving" ? "Saving…" : doc.status === "unsaved" ? "Unsaved" : ago(page?.updatedAt || "", now)}</dd></div>
      </dl>
      <section className="page-details-part">
        <span className="home-eyebrow">MADE FOR</span>
        <div className="page-apps">
          {madeFor.map((a) => (
            <span key={a} className="page-app">
              {APP_NAMES[a]}
              <button type="button" aria-label={`Remove ${APP_NAMES[a]}`} title={`Remove ${APP_NAMES[a]}`} disabled={!page} onClick={() => toggle(a)}>×</button>
            </span>
          ))}
          <span className="page-app-add-wrap">
            <button type="button" className="page-app-add" disabled={!page} aria-haspopup="menu" aria-expanded={apps} onClick={() => setApps(!apps)}>
              {madeFor.length ? "+ Add" : "+ Add an app"}
            </button>
          </span>
          {apps && <AppMenu madeFor={madeFor} onToggle={toggle} onClose={() => setApps(false)} />}
        </div>
      </section>
      <section className="page-details-part">
        <span className="home-eyebrow">OS BRIEF</span>
        {brief && (
          <div className="page-brief" title={brief}>
            <strong>{briefName}</strong>
            {briefFolder && <small>{briefFolder}</small>}
          </div>
        )}
        <div className="page-brief-actions">
          {brief && (
            <button type="button" onClick={() => void act(() => window.nami.call("fileAction", { target: "brief", action: "open" }))}>Open ↗</button>
          )}
          <button type="button" disabled={busy || stageDisabled} onClick={() => void act(async () => { const v = await window.nami.call("chooseBrief"); if (v) setDraft(v); })}>
            {brief ? "Change…" : "Link brief…"}
          </button>
        </div>
      </section>
      <div className="page-folder-actions">
        <button type="button" onClick={() => void act(() => window.nami.call("fileAction", { target: "project" }))}>Show folder ↗</button>
        <button type="button" onClick={() => void act(() => window.nami.call("fileAction", { target: "project", action: "copy" }))}>Copy path</button>
        <button type="button" onClick={onEdit}>Open Edit →</button>
      </div>
      </>)}
    </aside>
  );

  return (
    <div
      ref={gridRef}
      className={`project-page-grid${docked ? " is-docked" : " is-single"}${drawerMode ? " is-narrow" : ""}${compactDoc ? " is-compact" : ""}`}
    >
      <section ref={docRef} className="project-page-doc" aria-label="Page">
        <PageNotices doc={doc} />
        <header className="page-head">
          <h2 className="page-title">{project.name}</h2>
          {beside}
          {showTrigger && (
            <button
              ref={toggleRef}
              type="button"
              className={`page-details-toggle${drawerMode && drawerOpen ? " is-open" : ""}`}
              aria-expanded={drawerMode ? drawerOpen : false}
              aria-label={drawerMode ? (drawerOpen ? "Close Materials" : "Open Materials") : "Show Materials"}
              onClick={() => {
                if (drawerMode) setDrawerOpen((open) => !open);
                else setWideDetailsHidden(false);
              }}
            >
              <StageDot stage={stage} />
              <span className="page-details-toggle-stage">{stage ?? "Planning"}</span>
              <span className="page-details-toggle-sep" aria-hidden="true">·</span>
              <span>Materials</span>
              <PanelIcon />
            </button>
          )}
        </header>
        <PageSources
          projectId={project.id}
          projectName={project.name}
          revision={project.revision}
          busy={busy}
          onRecord={onRecord}
          parts={partsDoc.view}
          matching={partsDoc.matching}
          matchError={partsDoc.error}
          onMatch={runMatch}
          onPlaySource={playSource}
          edit={parts}
          onOpenEditor={onEdit}
        />
        <PageMaterialsContext.Provider value={{ view: materials.view, assets: project.assets, record: recordAt }}>
          <PageEditor
            doc={doc}
            extraMenu={extraMenu}
            onSeek={onSeek}
            matchView={matchView}
            partForCell={partForCell}
            partForBlock={partForBlock}
          />
        </PageMaterialsContext.Provider>
      </section>
      {docked && detailsCard(false)}
      {drawerMode && drawerOpen && (
        <div
          className="page-drawer-layer"
          style={paneRect ? {
            top: paneRect.top,
            left: paneRect.left,
            width: paneRect.width,
            height: paneRect.height,
          } : undefined}
        >
          <div className="page-drawer-backdrop" onMouseDown={closeDrawer} aria-hidden="true" />
          <div className="page-drawer-sheet" role="dialog" aria-modal="false" aria-label="Materials and details">
            {detailsCard(true)}
          </div>
        </div>
      )}
    </div>
  );
}
