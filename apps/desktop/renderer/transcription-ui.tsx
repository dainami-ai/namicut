import React, { useEffect, useRef, useState } from "react";
type LocalModel = { id: string; name: string; ready: boolean; mb: number };
export function SpeechTimingCheck({ assetIds, missing, busy, send }: {
  assetIds: string[]; missing: boolean; busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
}) {
  const [working, setWorking] = useState(false);
  return <button className="speech-timing-action" title={missing ? "Detect speech and align words to the selected audio" : "Recheck word alignment; preserve your text corrections"} disabled={busy || working || !assetIds.length} onClick={async () => {
      setWorking(true);
      try { for (const assetId of assetIds) if (await send("repairTranscript", { assetId, modelId: localStorage.getItem("transcription-model") || undefined }) === null) break; }
      finally { setWorking(false); }
    }}>{working ? "Checking…" : "Check speech timing"}</button>;
}
export function TranscriptionTools({
  assetIds,
  busy,
  send,
}: {
  assetIds: string[];
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
}) {
  const [models, setModels] = useState<LocalModel[]>([]),
    [model, setModel] = useState(
      localStorage.getItem("transcription-model") || "small",
    ),
    [progress, setProgress] = useState<any>(null),
    [working, setWorking] = useState(false),
    [batch, setBatch] = useState<{ current: number; total: number } | null>(
      null,
    ),
    [cancelling, setCancelling] = useState(false);
  const cancelled = useRef(false),
    mounted = useRef(true);
  async function refresh() {
    const v = await send("models");
    if (v && mounted.current) {
      setModels(v.models);
      setProgress(v.progress);
      setModel((current) =>
        v.models.some((m: LocalModel) => m.id === current) ? current : "small",
      );
    }
  }
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const unsubscribe = window.nami.subscribe((e) => {
      if (e.type === "transcription") {
        setProgress(e.progress);
        if (!e.progress) void refresh();
      }
    });
    return () => {
      mounted.current = false;
      cancelled.current = true;
      unsubscribe();
    };
  }, []);
  const selected = models.find((m) => m.id === model),
    ready = selected?.ready;
  const ids = [...new Set(assetIds.filter(Boolean))];
  const description = (m: LocalModel) =>
    `Whisper ${m.id} · ${m.id.endsWith(".en") ? "English only" : "Multilingual, automatically detects the spoken language"} · Runs locally on this Mac`;
  async function start() {
    if (working) return;
    cancelled.current = false;
    setCancelling(false);
    setWorking(true);
    try {
      if (!ready) {
        const result = await send("modelDownload", { id: model });
        if (result !== null && !cancelled.current) await refresh();
      } else {
        for (let i = 0; i < ids.length; i++) {
          if (cancelled.current || !mounted.current) break;
          setBatch({ current: i + 1, total: ids.length });
          const result = await send("transcribe", {
            assetId: ids[i],
            modelId: model,
          });
          if (result === null || cancelled.current) break;
        }
      }
    } finally {
      if (mounted.current) {
        setWorking(false);
        setBatch(null);
        setCancelling(false);
      }
    }
  }
  return (
    <div className="transcription-models">
      <select
        aria-label="Local transcription model"
        title={
          selected ? description(selected) : "Choose a local Whisper model"
        }
        value={model}
        onChange={(e) => {
          setModel(e.target.value);
          localStorage.setItem("transcription-model", e.target.value);
        }}
        disabled={busy || working || !!progress}
      >
        {[false, true].map((english) => (
          <optgroup
            key={String(english)}
            label={english ? "English only" : "Multilingual"}
          >
            {models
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
          {ready ? "Installed" : `Download: ${selected.mb} MB`}
        </span>
      )}
      {batch && (
        <span className="transcription-batch" role="status">
          {cancelling
            ? "Cancelling…"
            : `Transcribing source ${batch.current} of ${batch.total}`}
        </span>
      )}
      {progress && (
        <div className="download-progress">
          <progress max="100" value={progress.percent || 0} />
          <span>
            {progress.message} {progress.percent ?? 0}%
          </span>
        </div>
      )}
      <div>
        <button
          className="primary"
          disabled={
            !selected || (ready && !ids.length) || busy || working || !!progress
          }
          onClick={start}
        >
          {ready
            ? ids.length > 1
              ? "Transcribe all"
              : "Transcribe"
            : "Download model"}
        </button>
        {(working || progress) && (
          <button
            disabled={cancelling}
            onClick={async () => {
              cancelled.current = true;
              setCancelling(true);
              try {
                await send("transcriptionCancel");
              } finally {
                if (mounted.current) setCancelling(false);
              }
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
