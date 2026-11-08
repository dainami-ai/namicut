import { useDialogFocus } from "./dialog-focus";
import React, { useEffect, useState, useMemo, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import {
  outputName,
  resolveOutput,
  type OutputOptions,
} from "../../../packages/project-core/output";
import { uid } from "../../../packages/project-core/index";
import "./delivery-home.css";
export function ExportDialog({
  project,
  directory,
  close,
  complete,
}: {
  project: Project;
  directory: string;
  close: () => void;
  complete: (result: any) => void;
}) {
  const dialog = useRef<HTMLElement>(null);
  useDialogFocus(dialog, true);
  const [options, setOptions] = useState<OutputOptions>({
    kind: "video",
    preset: "balanced",
    captions: project.captionsEnabled !== false,
  });
  const [running, setRunning] = useState(false),
    [status, setStatus] = useState<any>(null),
    [error, setError] = useState(""),
    [result, setResult] = useState<any>(null),
    [copyFolder, setCopyFolder] = useState(""),
    [alsoCopy, setAlsoCopy] = useState(false);
  useEffect(() => {
    void window.nami
      .call("homeInfo")
      .then((v) => setCopyFolder(v.draft.copyFolder))
      .catch((e) => setError(String(e)));
  }, [project.id]);
  useEffect(
    () =>
      window.nami.subscribe((e) => {
        if (
          running &&
          e.type === "state" &&
          e.state.exportStatus?.projectId === project.id
        )
          setStatus(e.state.exportStatus);
      }),
    [running, project.id],
  );
  let resolved: ReturnType<typeof resolveOutput> | null = null,
    validation = "";
  try {
    resolved = resolveOutput(project, options);
  } catch (e) {
    validation = String(e);
  }
  const filename = useMemo(
    () =>
      resolved
        ? outputName(project, resolved).replace(
            `.${resolved.format}`,
            `-${uid().slice(0, 8)}.${resolved.format}`,
          )
        : "",
    [JSON.stringify(options), project.id, project.revision, project.name],
  );
  function patch(v: Partial<OutputOptions>) {
    setOptions((o) => ({ ...o, ...v }));
    setError("");
  }
  async function start() {
    setRunning(true);
    setError("");
    setStatus({ stage: "preparing", message: "Preparing export…" });
    try {
      const v = await window.nami.call("export", {
        revision: project.revision,
        options,
        alsoCopy,
        filename,
      });
      setResult(v);
      complete(v);
      setStatus({
        stage: "completed",
        progress: 1,
        message: "Export complete",
      });
    } catch (e) {
      setError(
        String(e).replace(
          /^Error: Error invoking remote method 'nami:call': Error: /,
          "",
        ),
      );
    } finally {
      setRunning(false);
    }
  }
  const last = result?.delivery?.exports?.at(-1);
  return (
    <div className="modal-backdrop delivery-backdrop">
      <section
        className="delivery-dialog"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Export project"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !running) close();
        }}
      >
        <header>
          <div>
            <span className="home-eyebrow">DELIVER YOUR VIDEO</span>
            <h1>{result ? "Your export is ready" : "Export"}</h1>
            <p>{project.name} · Whole video</p>
          </div>
          <button aria-label="Close export" disabled={running} onClick={close}>
            ×
          </button>
        </header>
        {result ? (
          <div className="delivery-complete">
            <div className="delivery-success">✓</div>
            <h2>Saved to your project</h2>
            <p className="file-path">{result.file}</p>
            <p>
              {last?.copyPath
                ? `Delivery copy: ${last.copyPath}`
                : last?.copyError
                  ? `Delivery copy failed: ${last.copyError}. Your project export is safe.`
                  : "This version is available in export history."}
            </p>
            <div className="home-actions">
              <button
                onClick={() =>
                  void window.nami.call("revealExport", { id: last.id })
                }
              >
                Show in Finder
              </button>
              <button
                onClick={() =>
                  void window.nami.call("fileAction", {
                    action: "copy",
                    path: last.path,
                  })
                }
              >
                Copy path
              </button>
              <button
                onClick={() =>
                  void window.nami
                    .call("copyExport", { id: last.id })
                    .catch((e) => setError(String(e)))
                }
              >
                Save another copy…
              </button>
            </div>
            <button className="home-primary" onClick={close}>
              View exports
            </button>
          </div>
        ) : (
          <>
            <fieldset disabled={running} className="delivery-settings">
              <div className="delivery-kind">
                {(
                  [
                    ["video", "Video"],
                    ["audio", "Audio"],
                    ["subtitles", "Subtitles"],
                    ["text", "Transcript"],
                  ] as const
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    className={options.kind === kind ? "active" : ""}
                    onClick={() =>
                      patch({
                        kind,
                        format: kind === "audio" ? "wav" : undefined,
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              {options.kind === "video" && (
                <>
                  <div
                    className="home-label"
                    role="group"
                    aria-label="Video quality"
                  >
                    Video quality
                    <div className="delivery-presets">
                      {(["fast", "balanced", "best", "custom"] as const).map(
                        (p) => (
                          <button
                            key={p}
                            className={options.preset === p ? "active" : ""}
                            onClick={() =>
                              patch({
                                preset: p,
                                size: undefined,
                                quality: undefined,
                                fps: undefined,
                              })
                            }
                          >
                            <strong>{p[0].toUpperCase() + p.slice(1)}</strong>
                            <span>
                              {p === "fast"
                                ? "720p · review"
                                : p === "balanced"
                                  ? "1080p · everyday"
                                  : p === "best"
                                    ? "Up to 4K"
                                    : "Your settings"}
                            </span>
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                  <div className="delivery-fields">
                    <label className="home-label">
                      Output size
                      <select
                        value={
                          options.size ||
                          (options.preset === "fast"
                            ? "720"
                            : options.preset === "best"
                              ? "2160"
                              : "1080")
                        }
                        onChange={(e) => patch({ size: e.target.value as any })}
                      >
                        <option value="original">Original canvas</option>
                        <option value="720">720p</option>
                        <option value="1080">1080p</option>
                        <option value="2160">4K</option>
                        <option value="custom">Custom width</option>
                      </select>
                    </label>
                    <label className="home-label">
                      Frame rate
                      <select
                        value={resolved?.fps || 30}
                        onChange={(e) => patch({ fps: Number(e.target.value) })}
                      >
                        {[...new Set([24, 25, 30, 50, 60, project.canvas.fps])]
                          .sort((a, b) => a - b)
                          .map((n) => (
                            <option key={n} value={n}>
                              {n} fps
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="home-label">
                      Compression
                      <select
                        value={resolved?.quality || "high"}
                        onChange={(e) =>
                          patch({ quality: e.target.value as any })
                        }
                      >
                        <option value="standard">
                          Standard · smaller file
                        </option>
                        <option value="high">High quality</option>
                        <option value="maximum">Maximum detail</option>
                      </select>
                    </label>
                  </div>
                  {options.size === "custom" && (
                    <label className="home-label">
                      Width in pixels · height follows your canvas ratio
                      <input
                        type="number"
                        min="16"
                        max="7680"
                        value={options.width || ""}
                        onChange={(e) =>
                          patch({ width: Number(e.target.value) })
                        }
                      />
                    </label>
                  )}
                  <label className="home-check">
                    <input
                      type="checkbox"
                      checked={!!options.captions}
                      onChange={(e) => patch({ captions: e.target.checked })}
                    />
                    Burn captions into the video
                  </label>
                  <p className="home-muted">
                    MP4 · H.264 video + AAC audio. Resizes your composition
                    without changing the edit.
                  </p>
                </>
              )}
              {options.kind === "audio" && (
                <>
                  <div className="delivery-fields">
                    <label className="home-label">
                      Format
                      <select
                        value={options.format || "wav"}
                        onChange={(e) =>
                          patch({ format: e.target.value as any })
                        }
                      >
                        <option value="wav">
                          WAV · uncompressed PCM 24-bit
                        </option>
                        <option value="m4a">M4A · AAC 192 kbps</option>
                      </select>
                    </label>
                    <label className="home-label">
                      Channels
                      <select
                        value={options.channels || 2}
                        onChange={(e) =>
                          patch({ channels: Number(e.target.value) as 1 | 2 })
                        }
                      >
                        <option value="2">Stereo</option>
                        <option value="1">Mono</option>
                      </select>
                    </label>
                  </div>
                  <p className="home-muted">
                    48 kHz · The edited audio mix, including cuts, speed, volume
                    and muted tracks.
                  </p>
                </>
              )}
              {options.kind === "subtitles" && (
                <p className="home-muted">
                  Export SRT captions with the timing and wording from your
                  edit. Generate captions in the editor first.
                </p>
              )}
              {options.kind === "text" && (
                <p className="home-muted">
                  Export a TXT transcript of the words retained in the edit.
                  Transcribe your media first.
                </p>
              )}
              <div className="delivery-destination">
                <label className="home-label">
                  Project export folder
                  <span className="file-path">{directory}/exports/</span>
                </label>
                <label className="home-label">
                  Filename<span className="file-path">{filename}</span>
                </label>
                <label className="home-check">
                  <input
                    type="checkbox"
                    checked={alsoCopy}
                    onChange={(e) => setAlsoCopy(e.target.checked)}
                  />
                  Also save a versioned copy to another folder
                </label>
                {alsoCopy && (
                  <div className="delivery-copy">
                    <span className="file-path">
                      {copyFolder || "Choose a delivery folder"}
                    </span>
                    <button
                      onClick={async () => {
                        try {
                          const f = await window.nami.call("chooseCopyFolder");
                          if (f) setCopyFolder(f);
                        } catch (e) {
                          setError(String(e));
                        }
                      }}
                    >
                      Choose…
                    </button>
                  </div>
                )}
              </div>
            </fieldset>
            <footer className="delivery-footer">
              <div>
                <strong>
                  {resolved
                    ? options.kind === "video"
                      ? `${resolved.encodedWidth} × ${resolved.encodedHeight} · ${resolved.fps} fps · MP4`
                      : resolved.format.toUpperCase()
                    : "Check output settings"}
                </strong>
                <span>New version · existing exports are preserved</span>
              </div>
              <button
                className="home-primary"
                disabled={running || !!validation || (alsoCopy && !copyFolder)}
                onClick={() => void start()}
              >
                Export{" "}
                {options.kind === "video"
                  ? "video"
                  : options.kind === "audio"
                    ? "audio"
                    : options.kind === "subtitles"
                      ? "subtitles"
                      : "transcript"}
              </button>
            </footer>
          </>
        )}
        {running && (
          <div className="delivery-progress" role="status">
            <span>{status?.message || "Preparing export…"}</span>
            <progress
              max="1"
              {...(typeof status?.progress === "number"
                ? { value: status.progress }
                : {})}
            />
            <button onClick={() => void window.nami.call("cancelExport")}>
              Cancel export
            </button>
          </div>
        )}
        {(error || validation) && (
          <p className="home-error" role="alert">
            {error || validation}
          </p>
        )}
      </section>
    </div>
  );
}
