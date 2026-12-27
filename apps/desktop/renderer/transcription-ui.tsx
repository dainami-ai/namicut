import React, { useEffect, useRef, useState } from "react";

import { chooseModel, speechLanguages, turbo } from "../../../packages/project-core/speech-policy";
import { onApp } from "./app-events";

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
  problem?: string;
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
  const [excluded, setExcluded] = useState<string[]>([]);
  useEffect(() => {
    let ids: string[] = [];
    if (projectId) {
      try {
        const old = JSON.parse(localStorage.getItem("transcriptSources:" + projectId) || "[]");
        if (Array.isArray(old) && old.every((x) => typeof x === "string")) ids = old;
      } catch {}
      if (ids.length) void send("transcriptionPrefs", { projectId, excluded: ids });
    }
    setExcluded(ids);
  }, [projectId]);
  function toggleSource(id: string) {
    if (!projectId) return;
    const value = excluded.includes(id) ? excluded.filter((a) => a !== id) : [...excluded, id];
    setExcluded(value);
    localStorage.setItem("transcriptSources:" + projectId, JSON.stringify(value));
    void send("transcriptionPrefs", { projectId, excluded: value });
  }
  const [queue, setQueue] = useState<TranscriptionQueueState>(EMPTY_QUEUE);
  const [autoTranscribe, setAutoTranscribeState] = useState(true);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModelState] = useState(localStorage.getItem("transcription-model") || "auto");
  const [language, setLanguageState] = useState("en");
  const [downloadProgress, setDownloadProgress] = useState<{
    id: string;
    message: string;
    percent?: number;
  } | null>(null);
  const mounted = useRef(true);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;

  async function refreshModels() {
    const v = await send("models");
    if (v && mounted.current) {
      const list: LocalModel[] = v.models || [];
      setModels(list);
      setDownloadProgress(v.progress || null);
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
      const old = localStorage.getItem("transcription-model");
      if (!prefs.configured && old && old !== "auto") {
        await send("transcriptionPrefs", { model: old, language: old.endsWith(".en") ? "en" : "auto" });
      } else {
        setModelState(prefs.model);
        setLanguageState(prefs.language);
      }
      setAutoTranscribeState(prefs.autoTranscribe);
    }
  }

  useEffect(() => {
    mounted.current = true;
    void refreshModels();
    void refreshPrefs();
    const unsubscribe = onApp((e: any) => {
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
        setLanguageState(e.prefs.language);
        setModelState(e.prefs.model);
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
    void send("transcriptionPrefs", { model: next, language });
    setModelState(next);
    localStorage.setItem("transcription-model", next);
  }

  function setLanguage(next: string) {
    const choice = next !== "en" && model.endsWith(".en") ? "auto" : model;
    setLanguageState(next);
    setModelState(choice);
    localStorage.setItem("transcription-model", choice);
    void send("transcriptionPrefs", { language: next, model: choice });
  }

  async function setAutoTranscribe(next: boolean) {
    setAutoTranscribeState(next);
    const updated = await send("transcriptionPrefs", { autoTranscribe: next });
    if (updated && mounted.current && typeof updated.autoTranscribe === "boolean") {
      setAutoTranscribeState(updated.autoTranscribe);
    }
  }

  async function downloadSelectedModel() {
    const result = await send("modelDownload", { id: selectedModel?.id });
    if (result !== null && mounted.current) await refreshModels();
  }

  const effective = chooseModel(
    models.filter((m) => m.ready).map((m) => m.id),
    model,
    language,
  );
  const proposed = model === "auto" ? (effective ?? (language === "en" ? "small.en" : turbo)) : model;
  const selectedModel = models.find((m) => m.id === proposed);
  const modelReady = !!effective;

  async function enqueue(assetIds: string[], opts: { onlyMissing?: boolean; modelId?: string } = {}) {
    const ids = [...new Set(assetIds.filter(Boolean))];
    if (!ids.length) return null;
    const chosen = opts.modelId || model;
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
    excluded,
    toggleSource,
    autoTranscribe,
    setAutoTranscribe,
    models,
    model,
    setModel,
    language,
    setLanguage,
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

export type SpeechModelMeta = {
  id: string;
  label: string;
  uses: string;
  accuracy: 1 | 2 | 3 | 4;
  folded?: boolean;
};

/** Display order and plain names for local speech models (aligned with transcription.ts catalog). */
export const SPEECH_MODEL_META: readonly SpeechModelMeta[] = [
  { id: "small.en", label: "English Balanced", uses: "Whisper Small", accuracy: 3 },
  { id: "base.en", label: "English Light", uses: "Whisper Base", accuracy: 2, folded: true },
  { id: "tiny.en", label: "English Quick", uses: "Whisper Tiny", accuracy: 1 },
  { id: turbo, label: "Multilingual Best", uses: "Whisper Turbo", accuracy: 4 },
  { id: "small", label: "Multilingual Balanced", uses: "Whisper Small", accuracy: 3, folded: true },
  { id: "base", label: "Multilingual Light", uses: "Whisper Base", accuracy: 2, folded: true },
];

const SPEECH_META_BY_ID = new Map(SPEECH_MODEL_META.map((m) => [m.id, m]));

export function speechModelMeta(id: string): SpeechModelMeta | undefined {
  return SPEECH_META_BY_ID.get(id);
}

export function modelName(id: string) {
  const known = SPEECH_META_BY_ID.get(id);
  if (known) return known.label;
  if (id === turbo) return "Multilingual Best";
  const [size, lang] = id.split(".");
  return size[0].toUpperCase() + size.slice(1) + (lang === "en" ? " English" : " multilingual");
}

export function TranscriptionTools({
  state: ctrl,
  busy,
  send,
}: {
  state: ReturnType<typeof useTranscriptionState>;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
}) {
  const [starting, setStarting] = useState(false);
  const selected = ctrl.selectedModel;
  const progress = ctrl.downloadProgress;
  const downloading = starting || !!progress;
  async function download() {
    setStarting(true);
    try {
      await ctrl.downloadSelectedModel();
    } finally {
      setStarting(false);
    }
  }
  return (
    <div className="speech-preferences">
      <label>
        <span>
          Auto-transcribe speech<small>New recordings and timeline dialogue</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={ctrl.autoTranscribe}
          onChange={(e) => void ctrl.setAutoTranscribe(e.target.checked)}
        />
      </label>
      <label>
        Language
        <select
          aria-label="Speech language"
          value={ctrl.language}
          disabled={downloading}
          onChange={(e) => ctrl.setLanguage(e.target.value)}
        >
          {Object.entries(speechLanguages).map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Local model
        <select
          aria-label="Local transcription model"
          value={ctrl.model}
          disabled={downloading}
          onChange={(e) => ctrl.setModel(e.target.value)}
        >
          <option value="auto">
            Auto{ctrl.model === "auto" && selected?.ready ? " · " + modelName(selected.id) : ""}
          </option>
          {ctrl.models
            .filter((m) => ctrl.language === "en" || !m.id.endsWith(".en"))
            .map((m) => (
              <option key={m.id} value={m.id}>
                {modelName(m.id)}
                {m.ready ? " ✓" : ""}
              </option>
            ))}
        </select>
      </label>
      {downloading ? (
        <div role="status">
          <span>
            {progress?.message || "Downloading…"} {progress?.percent != null && progress.percent + "%"}
          </span>
          <button onClick={() => void send("transcriptionCancel")}>Cancel</button>
        </div>
      ) : (
        selected &&
        !selected.ready && (
          <div>
            <span>
              {modelName(selected.id)} · {selected.mb} MB
            </span>
            <button disabled={busy} onClick={() => void download()}>
              Download
            </button>
          </div>
        )
      )}
    </div>
  );
}
