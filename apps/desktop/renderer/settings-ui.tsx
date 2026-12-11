import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./settings-ui.css";
import { AgentLightSetting } from "./agent-light";
import { setPreviewQuality, setPreviewRows, usePreviewQuality } from "./preview-source";
const PROFILE_KEY = "namiProfileName";
const PROFILE_EVENT = "nami-local-profile-changed";
export function useLocalProfile() {
  const [name, setName] = useState(
    () => localStorage.getItem(PROFILE_KEY) || "",
  );
  useEffect(() => {
    const refresh = () => setName(localStorage.getItem(PROFILE_KEY) || "");
    window.addEventListener(PROFILE_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(PROFILE_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);
  return name;
}
export function ProfileAvatar({
  name,
  large = false,
}: {
  name: string;
  large?: boolean;
}) {
  return (
    <span
      className={`nami-profile-avatar ${large ? "is-large" : ""}`}
      aria-hidden="true"
    >
      {name.trim() ? (
        name.trim().slice(0, 1).toLocaleUpperCase()
      ) : (
        <svg
          width={large ? 26 : 18}
          height={large ? 26 : 18}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
        >
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20v-1a7 7 0 0 1 14 0v1" />
        </svg>
      )}
    </span>
  );
}
declare const __NAMI_VERSION__: string | undefined; // set from package.json by scripts/build.mjs
export const APP_VERSION = typeof __NAMI_VERSION__ === "string" ? __NAMI_VERSION__ : "dev";
export function SettingsDialog({
  workspace,
  busy = false,
  onClose,
  onWorkspace,
  onModels,
  onAgents,
  onPublishing,
}: {
  workspace: string;
  busy?: boolean;
  onClose: () => void;
  onWorkspace: () => void;
  onModels: () => void;
  onAgents: () => void;
  onPublishing: () => void;
}) {
  const name = useLocalProfile();
  const [draft, setDraft] = useState(name),
    [saved, setSaved] = useState(false),
    [error, setError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLInputElement>("input")?.focus();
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
            <p>Personalise your local workspace.</p>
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
          <section className="nami-settings-profile">
            <div className="nami-profile-summary">
              <ProfileAvatar name={name} large />
              <div>
                <h3>{name || "Local profile"}</h3>
                <p>Stored on this Mac</p>
              </div>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  localStorage.setItem(PROFILE_KEY, draft.trim());
                  window.dispatchEvent(new Event(PROFILE_EVENT));
                  setSaved(true);
                  setError("");
                } catch {
                  setError(
                    "Your profile could not be saved. Please try again.",
                  );
                }
              }}
            >
              <label htmlFor="nami-display-name">Display name</label>
              <div className="nami-profile-name-row">
                <input
                  id="nami-display-name"
                  autoComplete="nickname"
                  maxLength={80}
                  placeholder="Your name"
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setSaved(false);
                  }}
                />
                <button type="submit" disabled={draft.trim() === name}>
                  {saved ? "Saved" : "Save"}
                </button>
              </div>
              {error && (
                <p className="nami-settings-error" role="alert">
                  {error}
                </p>
              )}
              <p className="nami-settings-note">
                This profile stays on your device. It is not a cloud account.
              </p>
            </form>
          </section>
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
          <TranscriptionSettings />
          <AgentLightSetting />
          <section className="nami-settings-section">
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onModels)}
            >
              <span>
                <strong>Transcription models</strong>
                <span>Download and manage local speech models</span>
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
function TranscriptionSettings() {
  const [autoTranscribe, setAutoTranscribe] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void window.nami.call("transcriptionPrefs").then((prefs: any) => {
      if (active && typeof prefs?.autoTranscribe === "boolean") {
        setAutoTranscribe(prefs.autoTranscribe);
      }
    }).catch(() => {});
    const unsub = window.nami.subscribe((e: any) => {
      if (e.type === "transcriptionPrefs" && typeof e.prefs?.autoTranscribe === "boolean") {
        setAutoTranscribe(e.prefs.autoTranscribe);
      }
    });
    return () => { active = false; unsub(); };
  }, []);
  async function toggle(next: boolean) {
    setAutoTranscribe(next);
    setSaving(true);
    try {
      await window.nami.call("transcriptionPrefs", { autoTranscribe: next });
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="nami-settings-section">
      <div className="nami-settings-row">
        <div>
          <h3>Auto-transcribe new takes</h3>
          <p className="nami-settings-note">
            Automatically transcribe new recorded scenes and Camera imports in the background when a local Whisper model is installed. Music and B-roll stay opt-in.
          </p>
        </div>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", flex: "none" }}>
          <input
            type="checkbox"
            checked={autoTranscribe}
            disabled={saving}
            onChange={(e) => void toggle(e.target.checked)}
          />
          <span>{autoTranscribe ? "On" : "Off"}</span>
        </label>
      </div>
    </section>
  );
}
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
