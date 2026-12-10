import React, { useEffect, useRef, useState } from "react";

export type LocalModel = { id: string; name: string; ready: boolean; mb: number };

export type TranscriptionQueueState = {
  active: {
    projectId: string;
    assetId: string;
    name: string;
    message: string;
    percent: number;
  } | null;
  queued: { projectId: string; assetId: string; name: string }[];
  errors: Record<string, string>;
};

export const EMPTY_QUEUE: TranscriptionQueueState = {
  active: null,
  queued: [],
  errors: {},
};

export function useTranscriptionState(
  projectId: string | undefined,
  send: (method: string, args?: any) => Promise<any>,
) {
  const [queue, setQueue] = useState<TranscriptionQueueState>(EMPTY_QUEUE);
  const [autoTranscribe, setAutoTranscribeState] = useState(true);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModelState] = useState(
    localStorage.getItem("transcription-model") || "small",
  );
  const [downloadProgress, setDownloadProgress] = useState<{
    id: string;
    message: string;
    percent?: number;
  } | null>(null);
  const mounted = useRef(true);
  const userPickedModel = useRef(false);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  async function refreshModels() {
    const v = await send("models");
    if (v && mounted.current) {
      const list: LocalModel[] = v.models || [];
      setModels(list);
      setDownloadProgress(v.progress || null);
      setModelState((current) => {
        const cur = list.find((m) => m.id === current);
        if (cur?.ready || (cur && userPickedModel.current)) return current;
        const bestReady = ["small.en", "small", "base.en", "base", "tiny.en"].find((id) =>
          list.some((m) => m.id === id && m.ready),
        );
        if (bestReady) return bestReady;
        return cur ? current : "small";
      });
    }
  }

  async function refreshQueue(pid = projectIdRef.current) {
    if (!pid) {
      setQueue(EMPTY_QUEUE);
      return;
    }
    const status = await send("transcriptionQueueStatus", { projectId: pid });
    if (status && mounted.current && projectIdRef.current === pid) {
      setQueue(status);
    }
  }

  async function refreshPrefs() {
    const prefs = await send("transcriptionPrefs");
    if (prefs && mounted.current && typeof prefs.autoTranscribe === "boolean") {
      setAutoTranscribeState(prefs.autoTranscribe);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refreshModels();
    void refreshPrefs();
    const unsubscribe = window.nami.subscribe((e: any) => {
      if (!mounted.current) return;
      if (e.type === "transcription") {
        setDownloadProgress(e.progress || null);
        if (!e.progress) void refreshModels();
      } else if (e.type === "transcriptionQueue") {
        if (!e.projectId || e.projectId === projectIdRef.current) {
          setQueue(e.queue || EMPTY_QUEUE);
        }
      } else if (e.type === "transcriptionPrefs" && typeof e.prefs?.autoTranscribe === "boolean") {
        setAutoTranscribeState(e.prefs.autoTranscribe);
      }
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    void refreshQueue(projectId);
  }, [projectId]);

  function setModel(next: string) {
    userPickedModel.current = true;
    setModelState(next);
    localStorage.setItem("transcription-model", next);
  }

  async function setAutoTranscribe(next: boolean) {
    setAutoTranscribeState(next);
    const updated = await send("transcriptionPrefs", { autoTranscribe: next });
    if (updated && mounted.current && typeof updated.autoTranscribe === "boolean") {
      setAutoTranscribeState(updated.autoTranscribe);
    }
  }

  async function downloadSelectedModel() {
    const result = await send("modelDownload", { id: model });
    if (result !== null && mounted.current) await refreshModels();
  }

  const selectedModel = models.find((m) => m.id === model);
  const bestInstalledModel =
    ["small.en", "small", "base.en", "base", "tiny.en"].find((id) =>
      models.some((m) => m.id === id && m.ready),
    ) ?? null;
  const modelReady = !!selectedModel?.ready || !!bestInstalledModel;

  async function enqueue(
    assetIds: string[],
    opts: { onlyMissing?: boolean; modelId?: string } = {},
  ) {
    const ids = [...new Set(assetIds.filter(Boolean))];
    if (!ids.length) return null;
    const chosen =
      opts.modelId ||
      (selectedModel?.ready ? model : bestInstalledModel || model);
    const result = await send("transcriptionEnqueue", {
      assetIds: ids,
      modelId: chosen,
      onlyMissing: opts.onlyMissing === true,
    });
    if (result?.snapshot && mounted.current) {
      setQueue(result.snapshot);
    }
    return result;
  }

  async function cancel(assetId?: string) {
    const result = await send("transcriptionQueueCancel", {
      projectId: projectIdRef.current,
      ...(assetId ? { assetId } : {}),
    });
    if (result && mounted.current) setQueue(result);
  }

  return {
    queue,
    autoTranscribe,
    setAutoTranscribe,
    models,
    model,
    setModel,
    selectedModel,
    modelReady,
    selectedModelReady: !!selectedModel?.ready,
    downloadProgress,
    downloadSelectedModel,
    enqueue,
    cancel,
    refreshModels,
  };
}

export function SpeechTimingCheck({
  assetIds,
  missing,
  busy,
  send,
}: {
  assetIds: string[];
  missing: boolean;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
}) {
  const [working, setWorking] = useState(false);
  return (
    <button
      className="speech-timing-action"
      title={
        missing
          ? "Detect speech and align words to the selected audio"
          : "Recheck word alignment; preserve your text corrections"
      }
      disabled={busy || working || !assetIds.length}
      onClick={async () => {
        setWorking(true);
        try {
          for (const assetId of assetIds)
            if (
              (await send("repairTranscript", {
                assetId,
                modelId: localStorage.getItem("transcription-model") || undefined,
              })) === null
            )
              break;
        } finally {
          setWorking(false);
        }
      }}
    >
      {working ? "Checking…" : "Check speech timing"}
    </button>
  );
}

export function TranscriptionTools({
  assetIds,
  speechIds,
  missingIds,
  busy,
  send,
  state,
  onStarted,
}: {
  assetIds: string[];
  speechIds?: string[];
  missingIds?: string[];
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
  state?: ReturnType<typeof useTranscriptionState>;
  onStarted?: () => void;
}) {
  const local = useTranscriptionState(undefined, send);
  const ctrl = state ?? local;
  const [downloading, setDownloading] = useState(false);

  const ids = [...new Set(assetIds.filter(Boolean))];
  const speech = [...new Set((speechIds ?? ids).filter(Boolean))];
  const missing = [...new Set((missingIds ?? speech).filter(Boolean))];
  const hasSeparateOtherAudio = ids.length > speech.length && speech.length > 0;
  const selected = ctrl.selectedModel;
  const ready = ctrl.selectedModelReady;
  const progress = ctrl.downloadProgress;
  const description = (m: LocalModel) =>
    `Whisper ${m.id} · ${m.id.endsWith(".en") ? "English only" : "Multilingual, automatically detects the spoken language"} · Runs locally on this Mac`;

  async function runDownload() {
    if (downloading) return;
    setDownloading(true);
    try {
      await ctrl.downloadSelectedModel();
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="transcription-models">
      <select
        aria-label="Local transcription model"
        title={selected ? description(selected) : "Choose a local Whisper model"}
        value={ctrl.model}
        onChange={(e) => ctrl.setModel(e.target.value)}
        disabled={busy || downloading || !!progress}
      >
        {[false, true].map((english) => (
          <optgroup
            key={String(english)}
            label={english ? "English only" : "Multilingual"}
          >
            {ctrl.models
              .filter((m) => m.id.endsWith(".en") === english)
              .map((m) => (
                <option key={m.id} value={m.id} title={description(m)}>
                  Whisper {m.id}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {selected && (
        <span className="model-installation" role="status">
          {ready ? "Installed · runs in background" : `Download: ${selected.mb} MB`}
        </span>
      )}
      <label className="transcript-check transcript-auto-toggle">
        <input
          type="checkbox"
          checked={ctrl.autoTranscribe}
          onChange={(e) => void ctrl.setAutoTranscribe(e.target.checked)}
        />
        <span>Auto-transcribe new takes</span>
      </label>
      {progress && (
        <div className="download-progress">
          <progress max="100" value={progress.percent || 0} />
          <span>
            {progress.message} {progress.percent ?? 0}%
          </span>
        </div>
      )}
      <div className="transcription-model-actions">
        {!ready ? (
          <button
            className="primary"
            disabled={!selected || busy || downloading || !!progress}
            onClick={() => void runDownload()}
          >
            Download model
          </button>
        ) : (
          <>
            {missing.length > 0 && (
              <button
                className="primary"
                disabled={!missing.length || !!progress}
                onClick={async () => {
                  await ctrl.enqueue(missing, { onlyMissing: true });
                  onStarted?.();
                }}
              >
                {missing.length > 1
                  ? `Transcribe missing (${missing.length})`
                  : "Transcribe missing (1)"}
              </button>
            )}
            {speech.length > 0 && (
              <button
                disabled={!speech.length || !!progress}
                title="Re-transcribe all camera/speech scenes in the background"
                onClick={async () => {
                  await ctrl.enqueue(speech, { onlyMissing: false });
                  onStarted?.();
                }}
              >
                {hasSeparateOtherAudio
                  ? `Transcribe all scenes (${speech.length})`
                  : speech.length > 1
                    ? `Transcribe all (${speech.length})`
                    : "Re-transcribe"}
              </button>
            )}
            {hasSeparateOtherAudio && (
              <button
                disabled={!ids.length || !!progress}
                title="Transcribe every selected audio source including B-roll and SFX"
                onClick={async () => {
                  await ctrl.enqueue(ids, { onlyMissing: false });
                  onStarted?.();
                }}
              >
                Transcribe all audio ({ids.length})
              </button>
            )}
          </>
        )}
        {(downloading || progress) && (
          <button
            onClick={() => void send("transcriptionCancel")}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
