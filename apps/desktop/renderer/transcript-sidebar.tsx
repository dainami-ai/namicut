import { speechSources as dialogue, noSpeech } from "../../../packages/project-core/speech-policy";
import React, { useEffect, useRef, useState } from "react";
import type { Project, Command } from "../../../packages/project-core/index";
import { TranscriptWords, type TranscriptRange } from "./transcript-panel";
import {
  SpeechTimingCheck,
  TranscriptionTools,
  type useTranscriptionState,
} from "./transcription-ui";
import { CaptionTools } from "./caption-tools";
import { LiveTime, type PlaybackClock } from "./playback-clock";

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
  transcription: ReturnType<typeof useTranscriptionState>;
}) {
  const { excluded, toggleSource } = transcription;
  const [formatting, setFormatting] = useState(false);
  const root = useRef<HTMLElement>(null);
  const transcribeDetails = useRef<HTMLDetailsElement>(null);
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

  const sources =
    project?.assets.filter(
      (a) =>
        a.hasAudio &&
        (project.clips.some((c) => c.assetId === a.id) ||
          project.removedMedia?.some((r) =>
            r.clips.some((c) => c.assetId === a.id),
          )),
    ) || [];
  const [clipsView, setClipsView] = useState(false);
  const transcribedSet = new Set(project?.transcript.map(w => w.assetId));
  const eligible = new Set(project ? dialogue(project) : []);
  const speechSources = sources.filter(a => eligible.has(a.id) || transcribedSet.has(a.id));
  const otherSources = sources.filter(a => !eligible.has(a.id) && !transcribedSet.has(a.id));
  const assetIds = speechSources.filter(a => !excluded.includes(a.id)).map(a => a.id);
  const speechIds = assetIds.filter(id => eligible.has(id));
  const { active: activeJob, queued, errors } = transcription.queue;
  const pending = (id:string) => activeJob?.assetId === id || queued.some(q => q.assetId === id);
  const missingIds = speechSources.filter(a => speechIds.includes(a.id) &&
    !transcribedSet.has(a.id) && !pending(a.id) && !errors[a.id] && !noSpeech(a)).map(a => a.id);
  const problems = assetIds.filter(id => errors[id] && !pending(id));
  const sourceDetails = useRef<HTMLDetailsElement>(null);
  const renderSourceRow = (a: (typeof sources)[number], isSpeech: boolean) => {
    const count = wordCounts.get(a.id) ?? 0;
    const isRunning = activeJob?.assetId === a.id;
    const isQueued =
      !isRunning && transcription.queue.queued.some((q) => q.assetId === a.id);
    const shortName = a.name.replace(/\.[^.]+$/, "");
    return (
      <div key={a.id} className="transcript-source-row">
        <label className="transcript-check">
          <input
            type="checkbox"
            aria-label={"Include " + shortName}
            checked={!excluded.includes(a.id)}
            onChange={(e) => {
              toggleSource(a.id);
              onSelect([]);
              onRangeSelect(null);
            }}
          />
          <span className="transcript-source-name" title={a.name}>
            {shortName}
          </span>
        </label>
        {isSpeech && (
          <span
            title={errors[a.id]}
            className={
              "transcript-source-status " +
              (isRunning || isQueued || count > 0 ? "ok" : "miss")
            }
          >
            {isRunning
              ? `${activeJob?.percent ?? 0}%`
              : isQueued
                ? "Queued"
                : excluded.includes(a.id) ? "Skipped" : errors[a.id] ? "Review" : count > 0
                  ? `${count}w`
                  : noSpeech(a) ? "No speech" : "Unchecked"}
          </span>
        )}
        {isRunning || isQueued ? (
          <button className="transcript-source-btn" onClick={() => void transcription.cancel(a.id)}>Cancel</button>
        ) : !excluded.includes(a.id) && (
          <button
            className="transcript-source-btn"
            title={
              count > 0
                ? `Re-transcribe ${shortName}`
                : `Transcribe ${shortName}`
            }
            onClick={() => {
              if (!transcription.modelReady) {
                if (transcribeDetails.current)
                  transcribeDetails.current.open = true;
                if (sourceDetails.current) sourceDetails.current.open = false;
                return;
              }
              void transcription.enqueue([a.id], { onlyMissing: false });
            }}
          >
            {errors[a.id] ? "Retry" : count > 0 ? "Redo" : noSpeech(a) ? "Try anyway" : "Transcribe"}
          </button>
        )}
      </div>
    );
  };

  useEffect(() => {
    setFormatting(false);
  }, [project?.id]);

  function changeFormatting(value: boolean) {
    if (value) onPausePlayback();
    setFormatting(value);
  }

  useEffect(() => {
    const close = (e: MouseEvent) => {
      for (const d of root.current?.querySelectorAll<HTMLDetailsElement>(
        "details[open]",
      ) || [])
        if (!d.contains(e.target as Node)) d.open = false;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape")
        for (const d of root.current?.querySelectorAll<HTMLDetailsElement>(
          "details[open]",
        ) || [])
          d.open = false;
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key);
    };
  }, []);

  const [captionsRequest, setCaptionsRequest] = useState(0);
  function finishFormatting() {
    const active = document.activeElement as HTMLElement;
    if (active?.isContentEditable) active.blur();
    setFormatting(false);
  }

  const queuedCount = transcription.queue.queued.length;
  const wordCounts = new Map<string, number>();
  for (const w of project?.transcript ?? []) {
    wordCounts.set(w.assetId, (wordCounts.get(w.assetId) ?? 0) + 1);
  }

  return (
    <aside
      className={"library transcript-library" + (collapsed ? " collapsed" : "")}
      ref={root}
    >
      <div className="transcript-collapsed-rail">
        <button
          aria-label="Open transcript"
          title="Open transcript (⌘T)"
          onClick={() => onCollapse(false)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden="true"
          >
            <rect x="1.5" y="2" width="11" height="10" rx="1.5" />
            <path d="M8.5 2v10" />
            <path
              d="M8.5 2h2.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H8.5z"
              fill="currentColor"
            />
          </svg>
        </button>
        <button
          className="transcript-cc"
          aria-label="Create captions"
          title="Create captions — opens the transcript with the captions menu"
          onClick={() => {
            onCollapse(false);
            setCaptionsRequest((n) => n + 1);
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
            title={formatting ? "Finish spacing · Esc" : "Edit transcript spacing"}
            aria-label={
              formatting ? "Finish editing spacing" : "Edit transcript spacing"
            }
            onClick={() =>
              formatting ? finishFormatting() : changeFormatting(true)
            }
          >
            {formatting ? "Done" : "✎"}
          </button>
          <button
            aria-label="Collapse transcript"
            title="Collapse to the right"
            onClick={() => {
              finishFormatting();
              onCollapse(true);
            }}
          >
            ⇥
          </button>
          {expandButton}
        </div>
        <div className="transcript-actions">
          <details
            className="transcript-popover transcribe-popover"
            ref={transcribeDetails}
          >
            <summary>
              <span>{transcription.modelReady ? "Speech setup" : "Set up model"}</span>
              <svg
                className="dd-chevron"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </summary>
            <div className="transcript-popover-body">
              <TranscriptionTools
                assetIds={assetIds}
                speechIds={speechIds}
                missingIds={missingIds}
                busy={busy}
                send={send}
                state={transcription}
                onStarted={() => {
                  if (transcribeDetails.current)
                    transcribeDetails.current.open = false;
                }}
              />
              {activeJob && (
                <button
                  className="transcript-cancel-menu-btn"
                  onClick={() => {
                    void transcription.cancel();
                    if (transcribeDetails.current)
                      transcribeDetails.current.open = false;
                  }}
                >
                  Cancel transcription
                </button>
              )}
              {assetIds.length === 1 && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void send("transcriptImport", {
                      assetId: assetIds[0],
                      revision: project?.revision,
                    })
                  }
                >
                  Import transcript JSON
                </button>
              )}
              {assetIds.some(id => transcribedSet.has(id)) && <SpeechTimingCheck
                assetIds={assetIds.filter(id => transcribedSet.has(id))}
                missing={speechSources.some(a => !a.speech && transcribedSet.has(a.id))}
                busy={busy} send={send}
              />}
            </div>
          </details>
          {project && (
            <CaptionTools
              project={project}
              assetIds={assetIds}
              busy={busy}
              edit={transcriptEdit}
              openRequest={captionsRequest}
            />
          )}
        </div>
        <div className={"transcript-secondary-actions" + (activeJob ? " is-transcribing" : "")}>
          <details ref={sourceDetails} className="transcript-popover transcript-sources">
            <summary>
              <span className="transcript-source-label">
                {assetIds.length === speechSources.length ? "All dialogue" : assetIds.length + " selected"}
              </span>
              <svg
                className="transcript-source-chevron dd-chevron"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </summary>
            <div className="transcript-popover-body transcript-sources-list">
              {speechSources.map((a) => renderSourceRow(a, true))}
              {otherSources.length > 0 && (
                <details
                  className="transcript-other-audio"
                  open={speechSources.length === 0}
                >
                  <summary>
                    Other audio &amp; SFX ({otherSources.length})
                  </summary>
                  <div className="transcript-other-audio-list">
                    {otherSources.map((a) => renderSourceRow(a, false))}
                  </div>
                </details>
              )}
              {!sources.length && <span>No timeline audio</span>}
            </div>
          </details>
          <div className="reading-modes">
            {["Paragraph", "Clips"].map((mode,i) => <button key={mode} aria-pressed={clipsView === !!i}
              onClick={() => setClipsView(!!i)}>{mode}</button>)}
          </div>
          {activeJob && (
            <div
              className="transcript-hairline-progress"
              role="progressbar"
              aria-valuenow={activeJob.percent}
              aria-valuemin={0}
              aria-valuemax={100}
              title={`${activeJob.name.replace(/\.[^.]+$/, "")} · ${activeJob.message}${queuedCount > 0 ? ` (+${queuedCount} queued)` : ""}`}
            >
              <i style={{ width: `${Math.max(8, activeJob.percent)}%` }} />
            </div>
          )}
        </div>
        {!collapsed && project && (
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
                  finishFormatting();
                  onTogglePlayback();
                }}
                onRangeSelect={onRangeSelect}
                timelineRange={timelineRange}
                clipsView={clipsView}
              />
            )}
          </LiveTime>
        )}
        <div className="speech-status" role="status">
          {activeJob ? activeJob.message + (queued.length ? " · " + queued.length + " queued" : "") :
            queued.length ? queued.length + " queued" :
            problems.length ? <button title={errors[problems[0]]} onClick={()=>{if(sourceDetails.current) sourceDetails.current.open=true;}}>
              {problems.length} to review · {errors[problems[0]]}
            </button> : missingIds.length && transcription.modelReady ?
              <button onClick={()=>void transcription.enqueue(missingIds,{onlyMissing:true})}>Check missing speech ({missingIds.length})</button> :
              missingIds.length ? "Choose a local model to start" : !assetIds.length ? "No dialogue selected" :
              speechSources.filter(a=>assetIds.includes(a.id)).every(a=>noSpeech(a)&&!transcribedSet.has(a.id)) ? "No speech detected" : "Up to date"}
        </div>
      </div>
    </aside>
  );
}
