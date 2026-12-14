import React, { useEffect, useRef, useState } from "react";

import { chooseModel, speechLanguages, turbo } from "../../../packages/project-core/speech-policy";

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
  const [excluded,setExcluded] = useState<string[]>([]);
  useEffect(()=>{
    let ids:string[] = [];
    if(projectId) {
      try {
        const old = JSON.parse(localStorage.getItem("transcriptSources:"+projectId) || "[]");
        if (Array.isArray(old) && old.every(x=>typeof x==="string")) ids=old;
      } catch {}
      if (ids.length) void send("transcriptionPrefs",{projectId,excluded:ids});
    }
    setExcluded(ids);
  },[projectId]);
  function toggleSource(id:string) {
    if (!projectId) return;
    const value = excluded.includes(id) ? excluded.filter(a=>a!==id) : [...excluded,id];
    setExcluded(value);
    localStorage.setItem("transcriptSources:"+projectId,JSON.stringify(value));
    void send("transcriptionPrefs",{projectId,excluded:value});
  }
  const [queue, setQueue] = useState<TranscriptionQueueState>(EMPTY_QUEUE);
  const [autoTranscribe, setAutoTranscribeState] = useState(true);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModelState] = useState(
    localStorage.getItem("transcription-model") || "auto",
  );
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
        await send("transcriptionPrefs",{model:old,language:old.endsWith(".en")?"en":"auto"});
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
    void send("transcriptionPrefs",{model:next,language});
    setModelState(next);
    localStorage.setItem("transcription-model", next);
  }

  function setLanguage(next:string) {
    const choice = next !== "en" && model.endsWith(".en") ? "auto" : model;
    setLanguageState(next);
    setModelState(choice);
    localStorage.setItem("transcription-model",choice);
    void send("transcriptionPrefs",{language:next,model:choice});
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

  const effective = chooseModel(models.filter(m=>m.ready).map(m=>m.id),model,language);
  const proposed = model === "auto" ? effective ?? (language === "en" ? "small.en" : turbo) : model;
  const selectedModel = models.find(m=>m.id===proposed);
  const modelReady = !!effective;

  async function enqueue(
    assetIds: string[],
    opts: { onlyMissing?: boolean; modelId?: string } = {},
  ) {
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
    queue, excluded, toggleSource,
    autoTranscribe,
    setAutoTranscribe,
    models,
    model,
    setModel, language, setLanguage,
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
  state: ReturnType<typeof useTranscriptionState>;
  onStarted?: () => void;
}) {
  const ctrl = state;
  const [downloading, setDownloading] = useState(false);

  const ids = [...new Set(assetIds.filter(Boolean))];
  const speech = [...new Set((speechIds ?? ids).filter(Boolean))];
  const missing = [...new Set((missingIds ?? speech).filter(Boolean))];
  const [manage,setManage] = useState(false);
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
      <label className="speech-choice">Language
        <select aria-label="Speech language" value={ctrl.language} onChange={e=>ctrl.setLanguage(e.target.value)}>
          {Object.entries(speechLanguages).map(([code,name])=><option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      <label className="speech-choice">Local model
        <select aria-label="Local transcription model" value={ctrl.model} onChange={e=>ctrl.setModel(e.target.value)}>
          <option value="auto">Auto</option>
          {ctrl.models.filter(m=> (ctrl.language==="en" || !m.id.endsWith(".en")) &&
            (manage || m.ready || m.id===turbo || m.id==="small.en" || ctrl.model===m.id)).map(m=>
            <option key={m.id} value={m.id} title={description(m)}>{m.id===turbo ? "Large v3 Turbo" : m.id==="small.en" ? "Small English" : m.name}{m.ready?"":" · "+m.mb+" MB"}</option>)}
        </select>
      </label>
      {selected && <span className="model-installation" role="status">
        {ready ? "Using "+selected.name+" on this Mac" : selected.name+" · "+selected.mb+" MB"}
      </span>}
      <button type="button" className="manage-speech" onClick={()=>setManage(!manage)}>{manage?"Show recommended models":"Manage all models"}</button>
      <label className="transcript-check transcript-auto-toggle">
        <input
          type="checkbox"
          checked={ctrl.autoTranscribe}
          onChange={(e) => void ctrl.setAutoTranscribe(e.target.checked)}
        />
        <span>Auto-transcribe speech</span>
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
                Check missing speech ({missing.length})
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
