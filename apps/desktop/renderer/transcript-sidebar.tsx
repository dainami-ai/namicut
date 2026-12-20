import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Project, Command } from "../../../packages/project-core/index";
import { TranscriptWords, type TranscriptRange } from "./transcript-panel";
import type { useTranscriptionState } from "./transcription-ui";
import {
  projectStatus,
  sourceStatus,
  statusLabels,
  transcriptSources,
  type SourceStatus,
} from "./transcript-status";
import { CaptionTools } from "./caption-tools";
import { LiveTime, type PlaybackClock } from "./playback-clock";

type Menu = "view" | "more" | "sources" | "captions" | "details";
type Action = "timing" | "redo" | "import" | "skip";

const paths = {
  paragraph: "M3 5h18M3 12h18M3 19h10",
  clips: "M3 4h18v6H3zM3 14h18v6H3z",
  timing: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2",
  redo: "M4 4v6h6M4 10a8 8 0 1 1 1 7",
  import: "M12 3v12M7 10l5 5 5-5M4 15v5h16v-5",
  settings:
    "M10 2h4l.7 2.6 2.3 1.3 2.6-.7 2 3.5-1.9 2v2.6l1.9 2-2 3.5-2.6-.7-2.3 1.3L14 22h-4l-.7-2.6L7 18.1l-2.6.7-2-3.5 1.9-2v-2.6l-1.9-2 2-3.5 2.6.7 2.3-1.3ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
};
function SymbolIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="reader-action-icon"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
function Chevron({ up = false }: { up?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      aria-hidden="true"
    >
      <path d={up ? "m2 8 4-4 4 4" : "m2 4 4 4 4-4"} />
    </svg>
  );
}
function stamp(us: number) {
  const t = Math.floor(us / 1e6);
  return [Math.floor(t / 60), t % 60].map((v) => String(v).padStart(2, "0")).join(":");
}
const actions = {
  timing: [
    "Check word timing?",
    "Align words with the audio. Your spelling corrections stay in place.",
    "Check timing",
  ],
  redo: [
    "Re-transcribe audio?",
    "New words will replace the selected transcripts and corrections. You can undo each replacement.",
    "Re-transcribe",
  ],
  import: [
    "Import transcript",
    "Select a source for the word-timed JSON file. Import replaces its words. You can undo it.",
    "Choose JSON file…",
  ],
  skip: [
    "Skip source?",
    "Hide this source and skip automatic transcription. Keep its words and include it again from Details.",
    "Skip source",
  ],
};

export function TranscriptSidebar({
  project,
  clock,
  selected,
  onSelect,
  seek,
  edit,
  send,
  busy,
  collapsed,
  onCollapse,
  expandButton,
  onTogglePlayback,
  onPausePlayback,
  onRangeSelect,
  timelineRange,
  transcription,
  openSettings,
  redoSource,
  clearRedo,
}: {
  project: Project | null;
  clock: PlaybackClock;
  selected: string[];
  onSelect: (v: string[]) => void;
  seek: (t: number) => void;
  edit: (c: Command) => Promise<any>;
  send: (method: string, args?: any) => Promise<any>;
  busy: boolean;
  collapsed: boolean;
  onCollapse: (v: boolean) => void;
  expandButton?: React.ReactNode;
  onTogglePlayback: () => void;
  onPausePlayback: () => void;
  onRangeSelect: (r: TranscriptRange | null) => void;
  timelineRange: TranscriptRange | null;
  openSettings: () => void;
  redoSource?: string;
  clearRedo: () => void;
  transcription: ReturnType<typeof useTranscriptionState>;
}) {
  const { excluded, toggleSource } = transcription;
  const [formatting, setFormatting] = useState(false);
  const root = useRef<HTMLElement>(null);

  const latestEdit = useRef(edit),
    projectId = useRef(project?.id),
    editTail = useRef<Promise<any>>(Promise.resolve());
  latestEdit.current = edit;
  projectId.current = project?.id;

  function transcriptEdit(command: Command) {
    const id = projectId.current;
    const result = editTail.current.then(() =>
      id === projectId.current ? latestEdit.current(command) : null,
    );
    editTail.current = result.catch(() => null);
    return result;
  }

  const [menu, setMenu] = useState<Menu | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [clipsView, setClipsView] = useState(false);
  const [headings, setHeadings] = useState(() => localStorage.getItem("transcriptHeadings") !== "off");
  const [checking, setChecking] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const { queue, modelReady } = transcription;
  const sources = useMemo(() => (project ? transcriptSources(project) : []), [project]);
  const rows = sources.map((a) => ({ ...a, status: sourceStatus(a, queue, excluded, modelReady) }));
  const primary = rows.filter(
    (a) => a.eligible || a.transcribed || a.status === "working" || a.status === "queued",
  );
  const other = rows.filter((a) => !primary.includes(a));
  const choice = rows.find((a) => a.id === filter);
  const visible = (choice ? [choice] : primary).filter((a) => !excluded.includes(a.id));
  const assetIds = visible.map((a) => a.id);
  const count = visible.reduce((n, a) => n + a.count, 0);
  const scope = choice?.name || "All sources";
  const status = projectStatus(rows.map((a) => a.status));
  const missing = rows.filter((a) => a.status === "missing");
  const active = queue.active;
  const progress = active?.percent;
  const working = !!active || !!queue.queued.length || checking;
  const statusText = checking
    ? "Checking timing"
    : status === "working" && progress != null
      ? `Transcribing · ${progress}%`
      : status === "missing"
        ? missing.length + " to transcribe"
        : status
          ? statusLabels[status]
          : "No timeline audio";
  const canSelect = (a: (typeof rows)[number], mode: Action) =>
    mode === "skip" || (a.status !== "skipped" && a.start != null && (mode !== "timing" || a.count > 0));
  function closeMenu(restore = false) {
    if (restore) root.current?.querySelector<HTMLButtonElement>(`[data-popup="${menu}"]`)?.focus();
    setMenu(null);
  }
  useEffect(() => {
    if (!menu) return;
    function outside(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (!root.current?.contains(target) || !target.closest(".reader-menu,[data-popup]")) setMenu(null);
    }
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [menu]);
  useEffect(() => {
    if (action) dialog.current?.showModal();
  }, [action]);
  useEffect(() => {
    if (redoSource) {
      if (rows.some((a) => a.id === redoSource)) begin("redo", redoSource);
      clearRedo();
    }
  }, [redoSource]);
  useEffect(() => {
    if (filter && !choice) setFilter("");
  }, [filter, choice]);
  function changeFormatting(value: boolean) {
    if (value) onPausePlayback();
    setFormatting(value);
  }
  function settings() {
    closeMenu();
    openSettings();
  }
  function begin(mode: Action, id?: string) {
    closeMenu();
    if ((mode === "timing" || mode === "redo") && !modelReady) {
      openSettings();
      return;
    }
    const ids = id
      ? [id]
      : visible.filter((a) => canSelect(a, mode) && (mode !== "redo" || a.audible)).map((a) => a.id);
    setChecked(mode === "import" ? ids.slice(0, 1) : ids);
    setAction(mode);
    onPausePlayback();
  }
  async function confirm() {
    const mode = action;
    if (!mode || !checked.length || !project) return;
    setAction(null);
    if (mode === "skip") {
      toggleSource(checked[0]);
      onSelect([]);
      onRangeSelect(null);
      return;
    }
    if (mode === "import") {
      await send("transcriptImport", { assetId: checked[0], revision: project.revision });
      return;
    }
    if (mode === "redo") {
      await transcription.enqueue(checked);
      return;
    }
    setChecking(true);
    try {
      for (const assetId of checked) if ((await send("repairTranscript", { assetId })) === null) break;
    } finally {
      setChecking(false);
    }
  }
  function start(ids: string[], onlyMissing = true) {
    closeMenu();
    if (!modelReady) {
      openSettings();
      return;
    }
    void transcription.enqueue(ids, { onlyMissing });
  }
  function toggle(which: Menu) {
    return {
      "data-popup": which,
      "aria-expanded": menu === which,
      onClick: (e: React.MouseEvent) => {
        if (menu === which) {
          closeMenu();
          return;
        }
        setMenu(which);
        if (!e.detail)
          requestAnimationFrame(() =>
            root.current
              ?.querySelector<HTMLElement>(".reader-menu :is(button:not(:disabled),select)")
              ?.focus(),
          );
      },
    };
  }
  function choose(id: string) {
    setFilter(id);
    onSelect([]);
    onRangeSelect(null);
    closeMenu(true);
  }
  const mark = (v: boolean) => (v ? <span className="reader-check">✓</span> : null);
  const detail = (a: (typeof rows)[number]) =>
    a.status === "ready"
      ? a.count + " words"
      : a.status === "failed"
        ? queue.errors[a.id]
        : a.status === "working"
          ? statusText
          : statusLabels[a.status];
  function option(a: (typeof rows)[number]) {
    return (
      <button key={a.id} title={a.name} onClick={() => choose(a.id)}>
        <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.5">
          <path d="M2 6v4m3-7v10m3-12v14m3-11v8m3-6v4" />
        </svg>
        <span>
          {a.name}
          <small>
            {a.start != null && stamp(a.start) + " · "}
            {detail(a)}
          </small>
        </span>
        {mark(choice === a)}
      </button>
    );
  }
  function sourceButton(a: (typeof rows)[number]) {
    const state = a.status;
    if (state === "working" || state === "queued")
      return <button onClick={() => void transcription.cancel(a.id)}>Cancel</button>;
    if (state === "skipped") return <button onClick={() => toggleSource(a.id)}>Include</button>;
    if (state === "setup") return <button onClick={settings}>Set up</button>;
    if (state === "ready") return <button onClick={() => begin("skip", a.id)}>Skip</button>;
    if (state === "removed" || state === "muted" || state === "empty") return null;
    return (
      <button disabled={busy} onClick={() => start([a.id], state === "missing")}>
        {state === "failed" ? "Retry" : state === "silent" ? "Try anyway" : "Transcribe"}
      </button>
    );
  }
  function row(a: (typeof rows)[number]) {
    return (
      <div className="reader-source" key={a.id}>
        <i className={"reader-dot " + a.status} />
        <span title={a.name}>
          {a.name}
          <small title={detail(a)}>{detail(a)}</small>
        </span>
        {sourceButton(a)}
      </div>
    );
  }
  const emptyState = projectStatus(visible.map((a) => a.status)) ?? choice?.status ?? status;
  const showReader =
    count > 0 ||
    !!project?.removedMedia?.some(
      (m) => !m.parentId && m.clips.some((c) => c.assetId && assetIds.includes(c.assetId)),
    );
  const pending = visible.filter(
    (a) => !a.count && ["working", "queued", "failed", "missing", "setup"].includes(a.status),
  );
  const visibleMissing = visible.filter((a) => a.status === "missing");
  const dot = (value?: SourceStatus) => <i className={"reader-dot " + (value || "")} />;
  return (
    <aside
      ref={root}
      className={"library transcript-library" + (collapsed ? " collapsed" : "")}
      onKeyDown={(e) => {
        if (!menu) return;
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeMenu(true);
        }
        if (e.target instanceof HTMLSelectElement || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
        const items = [
          ...e.currentTarget.querySelectorAll<HTMLElement>(".reader-menu :is(button:not(:disabled),select)"),
        ];
        const i = items.indexOf(document.activeElement as HTMLElement);
        e.preventDefault();
        e.stopPropagation();
        items[(i + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length]?.focus();
      }}
    >
      <div className="transcript-collapsed-rail">
        <button aria-label="Open transcript" onClick={() => onCollapse(false)}>
          ⇤
        </button>
        <button
          className="transcript-cc"
          aria-label="Create captions"
          onClick={() => {
            onCollapse(false);
            setMenu("captions");
          }}
        >
          CC
        </button>
        <span className="transcript-strip-label" aria-hidden="true">
          Transcript <kbd>⌘T</kbd>
        </span>
      </div>
      <div className="transcript-expanded" hidden={collapsed}>
        <div className="transcript-heading">
          <h2>Transcript</h2>
          <button
            data-format-toggle
            aria-pressed={formatting}
            disabled={!count || busy}
            title={formatting ? "Finish spacing · Esc" : "Edit transcript spacing"}
            aria-label={formatting ? "Finish editing spacing" : "Edit transcript spacing"}
            onClick={() => changeFormatting(!formatting)}
          >
            {formatting ? (
              "Done"
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path d="M14 5l5 5M4 20l4.9-1L21 6.9a1.6 1.6 0 0 0 0-2.2L19.3 3a1.6 1.6 0 0 0-2.2 0L5 15.1Z" />
              </svg>
            )}
          </button>
          <button {...toggle("view")}>
            View <Chevron />
          </button>
          <button {...toggle("more")} title="More transcript actions" aria-label="More transcript actions">
            <i />
            <i />
            <i />
          </button>
          {expandButton}
          <button
            aria-label="Collapse transcript"
            title="Collapse transcript"
            onClick={() => {
              setFormatting(false);
              onCollapse(true);
            }}
          >
            ⇥
          </button>
        </div>
        <div className="reader-tools">
          <button {...toggle("sources")} title={scope}>
            <span>{scope}</span>
            <Chevron />
          </button>
          <button {...toggle("captions")}>
            <span className="reader-cc">CC</span>Captions <Chevron />
          </button>
        </div>
        {!collapsed && project && showReader && (
          <LiveTime clock={clock}>
            {(time) => (
              <TranscriptWords
                project={project}
                assetIds={assetIds}
                time={time}
                selected={selected}
                onSelect={onSelect}
                seek={seek}
                edit={transcriptEdit}
                disabled={busy}
                formatting={formatting}
                onFormattingChange={changeFormatting}
                onTogglePlayback={() => {
                  changeFormatting(false);
                  onTogglePlayback();
                }}
                onRangeSelect={onRangeSelect}
                timelineRange={timelineRange}
                clipsView={clipsView}
                showHeadings={headings}
              />
            )}
          </LiveTime>
        )}
        {queue.problem && (
          <div className="reader-pending">
            <div className="reader-source" role="alert">
              <i className="reader-dot failed" />
              <span>
                <small>{queue.problem}</small>
              </span>
              <button disabled={busy} onClick={() => start(missing.map((a) => a.id))}>
                Retry
              </button>
            </div>
          </div>
        )}
        {showReader ? (
          pending.length > 0 && <div className="reader-pending">{pending.map(row)}</div>
        ) : (
          <div className="reader-empty">
            <strong>{emptyState ? statusLabels[emptyState] : "No timeline audio"}</strong>
            <small>
              {!sources.length
                ? "Add a recording or timeline audio to get started."
                : choice?.name ||
                  visible
                    .slice(0, 2)
                    .map((a) => a.name)
                    .join(" and ")}
            </small>
            {emptyState === "setup" ? (
              <button onClick={settings}>Open transcription settings</button>
            ) : emptyState === "missing" ? (
              <button
                className="primary"
                disabled={busy}
                onClick={() => start(visibleMissing.map((a) => a.id))}
              >
                Transcribe
              </button>
            ) : emptyState === "working" || emptyState === "queued" ? (
              <>
                <progress max={100} value={emptyState === "working" ? progress : undefined} />
                <button
                  onClick={() => {
                    for (const a of pending)
                      if (a.status === "working" || a.status === "queued") void transcription.cancel(a.id);
                  }}
                >
                  Cancel
                </button>
              </>
            ) : (
              sources.length > 0 && <button {...toggle("details")}>Review sources</button>
            )}
          </div>
        )}
        <button className="reader-footer" {...toggle("details")}>
          {active && progress != null && <i className="reader-progress" style={{ width: progress + "%" }} />}
          {dot(checking ? "working" : status)}
          <span role="status">{statusText}</span>Details <Chevron up />
        </button>
        {menu && (
          <div className={"reader-menu reader-" + menu} role="group" aria-label={menu}>
            {menu === "view" &&
              [false, true].map((clips) => (
                <button
                  key={String(clips)}
                  onClick={() => {
                    setClipsView(clips);
                    closeMenu(true);
                  }}
                >
                  <SymbolIcon name={clips ? "clips" : "paragraph"} />
                  <span>
                    {clips ? "Clips" : "Paragraph"}
                    <small>{clips ? "One block per cut" : "Read continuously"}</small>
                  </span>
                  {mark(clips === clipsView)}
                </button>
              ))}
            {menu === "sources" && (
              <>
                <h3>Show in transcript</h3>
                <button onClick={() => choose("")}>
                  <SymbolIcon name="paragraph" />
                  <span>All sources</span>
                  {mark(!choice)}
                </button>
                <hr />
                {primary.map(option)}
                {!!other.length && (
                  <details>
                    <summary>Other audio &amp; SFX ({other.length})</summary>
                    {other.map(option)}
                  </details>
                )}
              </>
            )}
            {menu === "more" && (
              <>
                <button
                  role="switch"
                  aria-checked={headings}
                  onClick={() => {
                    setHeadings(!headings);
                    localStorage.setItem("transcriptHeadings", headings ? "off" : "on");
                    closeMenu(true);
                  }}
                >
                  Headings &amp; timestamps
                  <i className="reader-switch" />
                </button>
                <hr />
                <button disabled={!count || busy || working} onClick={() => begin("timing")}>
                  <SymbolIcon name="timing" />
                  Check word timing…
                </button>
                <button disabled={!assetIds.length || busy || working} onClick={() => begin("redo")}>
                  <SymbolIcon name="redo" />
                  Re-transcribe…
                </button>
                <button disabled={!assetIds.length || busy || working} onClick={() => begin("import")}>
                  <SymbolIcon name="import" />
                  Import transcript…
                </button>
              </>
            )}
            {menu === "captions" && project && (
              <CaptionTools
                project={project}
                assetIds={assetIds}
                busy={busy}
                edit={transcriptEdit}
                wordCount={count}
                scope={scope}
                onClose={() => closeMenu(true)}
              />
            )}
            {menu === "details" && (
              <>
                <h3>Transcription by source</h3>
                {primary.map(row)}
                {!!other.length && (
                  <details>
                    <summary>Other audio &amp; SFX ({other.length})</summary>
                    {other.map(row)}
                  </details>
                )}
                {!!missing.length && (
                  <button onClick={() => start(missing.map((a) => a.id))}>Transcribe missing speech</button>
                )}
              </>
            )}
            {(menu === "more" || menu === "details") && (
              <>
                <hr />
                <button onClick={settings}>
                  <SymbolIcon name="settings" />
                  Transcription settings…
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {action && (
        <dialog
          ref={dialog}
          className="reader-confirm"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setAction(null);
          }}
          aria-label={actions[action][0]}
          onCancel={() => setAction(null)}
        >
          <header>
            <strong>{actions[action][0]}</strong>
            <button aria-label="Close" onClick={() => setAction(null)}>
              ×
            </button>
          </header>
          <section>
            <p>{actions[action][1]}</p>
            {action === "skip" ? (
              <strong>{rows.find((a) => checked.includes(a.id))?.name}</strong>
            ) : action === "import" ? (
              <select
                aria-label="Import source"
                value={checked[0] || ""}
                onChange={(e) => setChecked([e.target.value])}
              >
                {rows
                  .filter((a) => canSelect(a, action))
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            ) : (
              <>
                {rows
                  .filter((a) => canSelect(a, action))
                  .map((a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        checked={checked.includes(a.id)}
                        onChange={(e) =>
                          setChecked(
                            e.target.checked ? [...checked, a.id] : checked.filter((id) => id !== a.id),
                          )
                        }
                      />
                      {a.name}
                    </label>
                  ))}
                <small>
                  {transcription.selectedModel?.name} · {transcription.language}
                </small>
              </>
            )}
          </section>
          <footer>
            <button onClick={() => setAction(null)}>Cancel</button>
            <button className="primary" disabled={!checked.length || busy} onClick={() => void confirm()}>
              {actions[action][2]}
            </button>
          </footer>
        </dialog>
      )}
    </aside>
  );
}
