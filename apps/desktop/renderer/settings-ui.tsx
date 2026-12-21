import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./settings-ui.css";
import { AccountSettings, type Profile } from "./account-settings";
import { AgentLightSetting } from "./agent-light";
import { setPreviewQuality, setPreviewRows, usePreviewQuality } from "./preview-source";
declare const __NAMI_VERSION__: string | undefined; // set from package.json by scripts/build.mjs
export const APP_VERSION = typeof __NAMI_VERSION__ === "string" ? __NAMI_VERSION__ : "dev";
export function SettingsDialog({
  profile,
  workspace,
  busy = false,
  onClose,
  onWorkspace,
  onModels,
  onAgents,
  onPublishing,
}: {
  profile: Profile;
  workspace: string;
  busy?: boolean;
  onClose: () => void;
  onWorkspace: () => void;
  onModels: () => void;
  onAgents: () => void;
  onPublishing: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLButtonElement>(".nami-settings-close")?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  function go(action: () => void) {
    onClose();
    action();
  }
  return createPortal(
    <div
      className="nami-settings-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="nami-settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nami-settings-title"
        ref={root}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
          if (e.key === "Tab") {
            const items = Array.from(
              root.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
              ) || [],
            );
            const first = items[0],
              last = items.at(-1);
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header className="nami-settings-header">
          <div>
            <h2 id="nami-settings-title">Settings</h2>
          </div>
          <button
            className="nami-settings-close"
            aria-label="Close settings"
            onClick={onClose}
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </header>
        <div className="nami-settings-body">
          <AccountSettings key={profile.key} profile={profile} />
          <section className="nami-settings-section">
            <div className="nami-settings-row">
              <div>
                <h3>Workspace</h3>
                <p className="nami-settings-path" title={workspace}>
                  {workspace || "No workspace selected"}
                </p>
              </div>
              <button disabled={busy} onClick={() => go(onWorkspace)}>
                Choose folder
              </button>
            </div>
          </section>
          <PlaybackSettings />
          <AgentLightSetting />
          <section className="nami-settings-section">
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onModels)}
            >
              <span>
                <strong>Transcription</strong>
                <span>Automatic transcription, language and local model</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onAgents)}
            >
              <span>
                <strong>Agent connections</strong>
                <span>Connect your AI agent through MCP</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onPublishing)}
            >
              <span>
                <strong>Publishing</strong>
                <span>Where finished videos go: your API, a webhook, or your agent</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </section>
          <VersionSettings />
        </div>
      </div>
    </div>,
    document.body,
  );
}

const megabytes = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1e6))} MB`);
/** Settings → Playback: Fast plays light copies of videos over 1080p once they are ready; Full always plays originals. */
function PlaybackSettings() {
  const quality = usePreviewQuality();
  const [info, setInfo] = useState<{ bytes: number; count: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const read = (r: any) => setInfo({ bytes: r?.bytes || 0, count: (r?.previews || []).length });
  useEffect(() => { void window.nami.call("previewCopies", {}).then(read).catch(() => setInfo(null)); }, []);
  return (
    <section className="nami-settings-section nami-settings-playback">
      <div className="nami-settings-row">
        <div>
          <h3>Preview quality</h3>
          <p>{quality === "fast" ? "Fast: plays light copies of 4K and large videos. Export always uses the originals." : "Full: always plays the original files. Can stutter on 4K."}</p>
        </div>
        <div className="nami-settings-segmented" role="radiogroup" aria-label="Preview quality">
          {(["fast", "full"] as const).map((q) => (
            <button key={q} role="radio" aria-checked={quality === q} className={quality === q ? "is-on" : ""} onClick={() => setPreviewQuality(q)}>
              {q === "fast" ? "Fast" : "Full"}
            </button>
          ))}
        </div>
      </div>
      {info && (
        <div className="nami-settings-row">
          <div>
            <h3>Preview copies</h3>
            <p>{info.bytes ? `${megabytes(info.bytes)} in this project · made again when needed` : info.count ? "None yet in this project" : "No large videos in this project"}</p>
          </div>
          <button
            disabled={busy || !info.bytes}
            onClick={async () => {
              setBusy(true);
              try { const r = await window.nami.call("previewCopiesClear", {}); read(r); setPreviewRows((r as any)?.previews); } finally { setBusy(false); }
            }}
          >
            Delete preview copies
          </button>
        </div>
      )}
    </section>
  );
}

/** What the main process says about updates (Settings → Version). */
export type UpdateView = {
  version: string;
  phase: "idle" | "checking" | "latest" | "available" | "downloading" | "ready" | "installing" | "error" | "none" | "signin" | "unsupported";
  auto: boolean;
  lastChecked: number | null;
  next?: { version: string; notes: string };
  percent?: number;
  message?: string;
  blocked: string;
};
let updateView: UpdateView | null = null;
const updateListeners = new Set<(v: UpdateView) => void>();
let updateWatch = false;
function watchUpdates() {
  if (updateWatch || !window.nami) return;
  updateWatch = true;
  const set = (v: UpdateView) => { updateView = v; updateListeners.forEach((l) => l(v)); };
  window.nami.subscribe((e: any) => { if (e?.type === "updates" && e.view) set(e.view); });
  void window.nami.call("updateState", {}).then((v: any) => v && set(v)).catch(() => {});
}
/** The shared update state; every Settings entry point shows a dot when an update is ready. */
export function useUpdates() {
  const [view, setView] = useState<UpdateView | null>(updateView);
  useEffect(() => {
    watchUpdates();
    updateListeners.add(setView);
    if (updateView) setView(updateView);
    return () => void updateListeners.delete(setView);
  }, []);
  return view;
}
export const useUpdateReady = () => useUpdates()?.phase === "ready";
export function UpdateDot() {
  return useUpdateReady() ? <span className="nami-update-dot" aria-label="Update ready" title="Update ready to install" /> : null;
}

function lastCheckedText(t: number | null, now: number) {
  if (!t) return "Not checked yet";
  const minutes = Math.floor((now - t) / 60_000);
  if (minutes < 1) return "Last checked: just now";
  if (minutes < 60) return `Last checked: ${minutes} min ago`;
  const d = new Date(t), today = new Date(now).toDateString() === d.toDateString();
  return `Last checked: ${today ? "today" : d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}
/** Settings → Version: current version, check, download with progress, restart to update. */
function VersionSettings() {
  const view = useUpdates();
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const version = view?.version || APP_VERSION;
  const phase = view?.phase || "idle";
  const call = (method: string, args: object = {}) => {
    setError("");
    void window.nami.call(method, args).catch((e: any) => setError(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")));
  };
  const busy = phase === "checking" || phase === "downloading" || phase === "installing";
  const unsupported = phase === "unsupported";
  return (
    <section className="nami-settings-section nami-settings-version" aria-labelledby="nami-version-title">
      <div className="nami-settings-row">
        <div>
          <h3 id="nami-version-title">Version</h3>
          <p>
            <span className="nami-version-current">NamiCut {version}</span>
            {!unsupported && <> · {phase === "checking" ? "Checking…" : lastCheckedText(view?.lastChecked ?? null, now)}</>}
          </p>
        </div>
        <button disabled={busy || unsupported || phase === "ready"} onClick={() => call("updateCheck")}>
          {phase === "checking" ? "Checking…" : "Check for updates"}
        </button>
      </div>
      <UpdateStatus view={view} onDownload={() => call("updateDownload")} onRestart={() => call("updateInstall")} />
      {error && <p className="nami-settings-error" role="alert">{error}</p>}
      {!unsupported && (
        <div className="nami-settings-row">
          <div>
            <h3>Check automatically</h3>
            <p>When NamiCut opens and every 6 hours</p>
          </div>
          <button
            className={`nami-settings-switch ${view?.auto !== false ? "on" : ""}`}
            role="switch"
            aria-checked={view?.auto !== false}
            aria-label="Check for updates automatically"
            onClick={() => call("updateAuto", { auto: view?.auto === false })}
          />
        </div>
      )}
    </section>
  );
}
function UpdateStatus({ view, onDownload, onRestart }: { view: UpdateView | null; onDownload: () => void; onRestart: () => void }) {
  if (!view) return null;
  const { phase, next } = view;
  if (phase === "latest") return <p className="nami-update-line is-ok" role="status">You're on the latest version.</p>;
  if (phase === "error" || phase === "none" || phase === "signin" || phase === "unsupported")
    return <p className={`nami-update-line ${phase === "error" ? "is-error" : ""}`} role={phase === "error" ? "alert" : "status"}>{view.message}</p>;
  if (!next || !["available", "downloading", "ready", "installing"].includes(phase)) return null;
  return (
    <div className="nami-update-card" role="status">
      <div className="nami-settings-row">
        <div>
          <h3>{phase === "ready" || phase === "installing" ? `NamiCut ${next.version} is ready` : phase === "downloading" ? `Downloading NamiCut ${next.version}…` : `NamiCut ${next.version} is available`}</h3>
          {next.notes && <p className="nami-update-notes">{next.notes}</p>}
        </div>
        {phase === "available" && <button className="nami-update-primary" onClick={onDownload}>Download</button>}
        {phase === "downloading" && <span className="nami-update-percent">{view.percent ?? 0}%</span>}
        {(phase === "ready" || phase === "installing") && (
          <button className="nami-update-primary" disabled={!!view.blocked || phase === "installing"} onClick={onRestart}>
            {phase === "installing" ? "Restarting…" : "Restart to update"}
          </button>
        )}
      </div>
      {phase === "downloading" && <progress className="nami-update-progress" max={100} value={view.percent ?? 0} aria-label="Download progress" />}
      {phase === "ready" && view.blocked && <p className="nami-update-blocked">{view.blocked} Then restart to update.</p>}
    </div>
  );
}
