import React, { useEffect, useState } from "react";
export function TranscriptionTools({
  assetId,
  busy,
  send,
}: {
  assetId: string;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
}) {
  const [models, setModels] = useState<any[]>([]),
    [model, setModel] = useState(
      localStorage.getItem("transcription-model") || "small.en",
    ),
    [progress, setProgress] = useState<any>(null),
    [working, setWorking] = useState(false);
  async function refresh() {
    const v = await send("models");
    if (v) {
      setModels(v.models);
      setProgress(v.progress);
    }
  }
  useEffect(() => {
    void refresh();
    return window.nami.subscribe((e) => {
      if (e.type === "transcription") {
        setProgress(e.progress);
        if (!e.progress) void refresh();
      }
    });
  }, []);
  const ready = models.find((m) => m.id === model)?.ready;
  return (
    <div className="transcription-models">
      <select
        aria-label="Local transcription model"
        value={model}
        onChange={(e) => {
          setModel(e.target.value);
          localStorage.setItem("transcription-model", e.target.value);
        }}
        disabled={working || !!progress}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name} · {m.ready ? "Ready" : m.mb + " MB"}
          </option>
        ))}
      </select>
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
          disabled={!assetId || busy || working || !!progress}
          onClick={async () => {
            setWorking(true);
            try {
              if (!ready) {
                await send("modelDownload", { id: model });
                await refresh();
              } else await send("transcribe", { assetId, modelId: model });
            } finally {
              setWorking(false);
            }
          }}
        >
          {ready ? "Transcribe" : "Download model"}
        </button>
        {(working || progress || busy) && (
          <button onClick={() => send("transcriptionCancel")}>Cancel</button>
        )}
      </div>
    </div>
  );
}
