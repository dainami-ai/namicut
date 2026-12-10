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
  const [excluded, setExcluded] = useState<string[]>([]);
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
  const assetIds = sources.filter((a) => !excluded.includes(a.id)).map((a) => a.id);

  // Speech-eligible active timeline clips missing a transcript:
  // camera lane clips with audio (or video/audio lane clips when no camera lane exists).
  // Never count deleted/removedMedia clips, muted clips, or B-roll/SFX overlays.
  const transcribedSet = new Set((project?.transcript ?? []).map((w) => w.assetId));
  const activeClips = (project?.clips ?? []).filter(
    (c) =>
      c.assetId &&
      assetIds.includes(c.assetId) &&
      !c.muted &&
      c.volume !== 0 &&
      !project?.tracks.find((t) => t.id === c.trackId)?.muted,
  );
  const hasCameraSpeech = activeClips.some((c) => c.trackId === "camera");
  const speechAssetSet = new Set(
    activeClips
      .filter((c) =>
        hasCameraSpeech
          ? c.trackId === "camera"
          : c.trackId === "video" || c.trackId === "audio",
      )
      .map((c) => c.assetId!),
  );
  const speechIds = [...speechAssetSet];
  const missingIds = speechIds.filter((id) => {
    if (transcribedSet.has(id)) return false;
    const isActive = transcription.queue.active?.assetId === id;
    const isQueued = transcription.queue.queued.some((q) => q.assetId === id);
    return !isActive && !isQueued;
  });
  const speechSources = sources.filter(
    (a) => speechAssetSet.has(a.id) || transcribedSet.has(a.id),
  );
  const otherSources = sources.filter(
    (a) => !speechAssetSet.has(a.id) && !transcribedSet.has(a.id),
  );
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
            checked={!excluded.includes(a.id)}
            disabled={!excluded.includes(a.id) && assetIds.length === 1}
            onChange={(e) => {
              const value = e.target.checked
                ? excluded.filter((id) => id !== a.id)
                : [...excluded, a.id];
              setExcluded(value);
              localStorage.setItem(
                "transcriptSources:" + project?.id,
                JSON.stringify(value),
              );
              onSelect([]);
              onRangeSelect(null);
            }}
          />
          <span className="transcript-source-name" title={a.name}>
            {shortName}
          </span>
        </label>
        {(isRunning || isQueued || count > 0 || isSpeech) && (
          <span
            className={
              "transcript-source-status " +
              (isRunning || isQueued || count > 0 ? "ok" : "miss")
            }
          >
            {isRunning
              ? `${activeJob?.percent ?? 0}%`
              : isQueued
                ? "Queued"
                : count > 0
                  ? `${count}w`
                  : "None"}
          </span>
        )}
        {!isRunning && !isQueued && (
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
                return;
              }
              void transcription.enqueue([a.id], { onlyMissing: false });
            }}
          >
            {count > 0 ? "Redo" : "Transcribe"}
          </button>
        )}
      </div>
    );
  };

  useEffect(() => {
    let saved: string[] = [];
    try {
      const value = JSON.parse(
        localStorage.getItem("transcriptSources:" + project?.id) || "[]",
      );
      if (Array.isArray(value) && value.every((x) => typeof x === "string"))
        saved = value;
    } catch {}
    setExcluded(sources.every((a) => saved.includes(a.id)) ? [] : saved);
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

  async function handlePrimaryTranscribe() {
    if (!transcription.modelReady) {
      if (transcribeDetails.current) transcribeDetails.current.open = true;
      return;
    }
    if (missingIds.length > 0) {
      await transcription.enqueue(missingIds, { onlyMissing: true });
      return;
    }
    if (transcribeDetails.current) {
      transcribeDetails.current.open = !transcribeDetails.current.open;
    }
  }

  const activeJob = transcription.queue.active;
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
          <div className={"transcribe-split" + (missingIds.length > 0 ? " has-missing" : "")}>
            <button
              className={
                "transcribe-split-main" + (missingIds.length > 0 ? " primary" : "")
              }
              disabled={!assetIds.length}
              title={
                missingIds.length > 0
                  ? "Transcribe only the clips that do not have a transcript yet (runs in background)"
                  : "All clips transcribed · click for options"
              }
              onClick={() => void handlePrimaryTranscribe()}
            >
              <span className="transcribe-split-label">
                {activeJob && missingIds.length === 0
                  ? "Transcribing…"
                  : missingIds.length > 0
                    ? `Transcribe (${missingIds.length})`
                    : "Transcribe"}
              </span>
            </button>
            <details
              className="transcript-popover transcribe-popover transcribe-split-details"
              ref={transcribeDetails}
            >
              <summary
                aria-label="Transcription options"
                className={missingIds.length > 0 ? "primary" : ""}
              >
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
              </div>
            </details>
          </div>
          <SpeechTimingCheck
            assetIds={assetIds}
            missing={sources.some((a) => !a.speech)}
            busy={busy}
            send={send}
          />
        </div>
        <div className="transcript-secondary-actions">
          <details className="transcript-popover transcript-sources">
            <summary>
              <span className="transcript-source-label">
                {assetIds.length === sources.length
                  ? speechSources.length > 0 && otherSources.length > 0
                    ? `Speech (${speechSources.length})`
                    : `All audio${sources.length > 1 ? ` (${sources.length})` : ""}`
                  : assetIds.length === 1
                    ? sources
                        .find((a) => a.id === assetIds[0])
                        ?.name.replace(/\.[^.]+$/, "")
                    : "Selected audio"}
              </span>
              <svg
                className="transcript-source-chevron dd-chevron"
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m4 6 4 4 4-4" />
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
        {activeJob && (
          <div className="transcript-queue-banner" role="status">
            <div className="transcript-queue-info">
              <span className="transcript-queue-text">
                {activeJob.name.replace(/\.[^.]+$/, "")} · {activeJob.message}
                {queuedCount > 0 ? ` (+${queuedCount} queued)` : ""}
              </span>
              <div className="transcript-queue-bar">
                <i style={{ width: `${Math.max(4, activeJob.percent)}%` }} />
              </div>
            </div>
            <button
              className="transcript-queue-cancel"
              onClick={() => void transcription.cancel()}
            >
              Cancel
            </button>
          </div>
        )}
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
                queue={transcription.queue}
                onTranscribeAsset={(id) => {
                  if (!transcription.modelReady) {
                    if (transcribeDetails.current)
                      transcribeDetails.current.open = true;
                    return;
                  }
                  void transcription.enqueue([id], { onlyMissing: false });
                }}
              />
            )}
          </LiveTime>
        )}
      </div>
    </aside>
  );
}
