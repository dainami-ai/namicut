import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./settings-ui.css";
import { modelName } from "./transcription-ui";
import type { ModelInfo } from "../local-models";
import type { WallpaperUsage } from "../wallpaper-storage";
import { AgentLightSetting } from "./agent-light";
import { tidyPath, useHomeDir } from "./workspace-step";
import { PostingSettings } from "./publishing-settings";
import { onApp } from "./app-events";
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
}: {
  workspace: string;
  busy?: boolean;
  onClose: () => void;
  onWorkspace: () => unknown;
  onModels: () => void;
  onAgents: () => void;
}) {
  const name = useLocalProfile();
  const home = useHomeDir();
  const [showModels, setShowModels] = useState(false);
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
          {showModels && <button className="nami-settings-close" aria-label="Back to settings" autoFocus
            onClick={() => setShowModels(false)}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3 5 8l5 5" stroke="currentColor" strokeWidth="1.5" fill="none" />
            </svg>
          </button>}
          <h2 id="nami-settings-title">{showModels ? "AI models" : "Settings"}</h2>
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
        {showModels ? <ModelSettings /> : <div className="nami-settings-body">
          <section className="nami-settings-profile">
            <div className="nami-profile-summary">
              <ProfileAvatar name={name} large />
              <h3>{name || "Local profile"}</h3>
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
            </form>
          </section>
          <section className="nami-settings-section">
            <div className="nami-settings-row nami-settings-workspace">
              <h3>Workspace</h3>
              <span className="nami-settings-path" title={workspace}>{tidyPath(workspace, home)}</span>
              <button disabled={busy} onClick={() => void onWorkspace()}>Change…</button>
            </div>
          </section>
          <WallpaperStorageSettings />
          <button className="nami-settings-link" disabled={busy} onClick={() => setShowModels(true)}>
            <strong>AI models</strong><span aria-hidden="true">›</span>
          </button>
          <AgentLightSetting />
          <PostingSettings />
          <section className="nami-settings-section">
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onModels)}
            >
              <strong>Transcription</strong>
              <span aria-hidden="true">›</span>
            </button>
            <button
              className="nami-settings-link"
              disabled={busy}
              onClick={() => go(onAgents)}
            >
              <strong>Agent connections</strong>
              <span aria-hidden="true">›</span>
            </button>
          </section>
          <VersionSettings />
        </div>}
      </div>
    </div>,
    document.body,
  );
}

function WallpaperStorageSettings() {
  const [view, setView] = useState<WallpaperUsage | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const downloading = view?.progress !== undefined;
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    async function read() {
      try {
        const next = await window.nami.call("wallpaperStorage", { action: "status" });
        if (!live) return;
        setView(next);
        if (next?.progress !== undefined) timer = window.setTimeout(read, 500);
      } catch {
        if (live) setError("Couldn’t read wallpaper storage.");
      }
    }
    if (!busy && (!view || downloading)) void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [busy, downloading]);
  async function change(action: string) {
    setBusy(true);
    setError("");
    setConfirm(false);
    try {
      setView(await window.nami.call("wallpaperStorage", { action }));
    } catch {
      setError("Couldn’t update storage. Finish any wallpaper selection and try again.");
    } finally { setBusy(false); }
  }
  if (!view && !error) return null;
  const mb = (n: number) => (n / 1_000_000).toFixed(1) + " MB";
  return (
    <section className="nami-settings-section" aria-label="Wallpaper storage">
      <div className="nami-settings-row">
        <div>
          <h3>Wallpapers</h3>
          {view && <p role="status">{downloading ? "Downloading originals · " + view.progress + "%"
            : confirm ? "New projects may need to download wallpapers again. Saved projects stay intact."
            : view.pinned && !view.missing ? mb(view.bytes) + " kept offline on this device"
            : !view.missing ? mb(view.bytes) + " cached · All originals available"
            : !view.bytes ? "Download all originals (" + mb(view.missing) + ") for offline use."
            : mb(view.bytes) + " cached · " + mb(view.missing) + " left to download"}</p>}
        </div>
        {view && <div className="wallpaper-actions">
          {downloading ? <button disabled={busy} onClick={() => change("cancel")}>Cancel</button>
            : confirm ? <>
              <button disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
              <button disabled={busy} onClick={() => change("clear")}>Clear {mb(view.bytes)}</button>
            </> : <>
              {!view.pinned && view.bytes > 0 &&
                <button disabled={busy} onClick={() => setConfirm(true)}>Clear cache…</button>}
              {view.pinned &&
                <button disabled={busy} title="Allow clearing the cache without deleting anything now" onClick={() => change("unpin")}>Unpin</button>}
              {(!view.pinned || view.missing > 0) &&
                <button disabled={busy} onClick={() => change("download")}>{view.error ? "Retry" : view.pinned ? "Repair" : "Keep all offline"}</button>}
            </>}
        </div>}
      </div>
      {(error || view?.error) && <p className="nami-settings-error" role="alert">{error || view?.error}</p>}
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
  onApp((e: any) => { if (e?.type === "updates" && e.view) set(e.view); });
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
          <h3>Check automatically</h3>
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

function ModelSettings() {
  const [models, setModels] = useState<ModelInfo[]>();
  const [confirm, setConfirm] = useState("");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: number;
    async function read() {
      try {
        const list = await window.nami.call("modelStorage", { action: "status" });
        if (live) setModels(list);
      } catch {
        if (live) setError("Couldn’t read model storage.");
      }
      if (live) timer = window.setTimeout(read, 650);
    }
    void read();
    return () => { live = false; window.clearTimeout(timer); };
  }, [refresh]);

  async function change(action: "download" | "cancel" | "remove", id: string) {
    setConfirm("");
    setError("");
    if (action !== "cancel") setWorking(id);
    try {
      await window.nami.call("modelStorage", { action, id });
    } catch (e) {
      if (!String(e).includes("AbortError")) setError(action === "download"
        ? "Download interrupted. Check your connection and retry."
        : "Couldn’t update this model. Check for active jobs.");
    } finally {
      if (action !== "cancel") setWorking("");
      setRefresh(n => n + 1);
    }
  }
  const mb = (n: number) => Number((n / 1e6).toFixed(1)) + " MB";
  function row(m: ModelInfo) {
    const size = mb(m.ownedBytes ?? m.bytes);
    const downloading = m.percent !== undefined;
    const removing = confirm === m.id && m.ownedBytes !== undefined && !m.busy && !downloading;
    const label = m.blocked ? "Check model folder access" : downloading ? "Downloading · " + m.percent + "%"
      : removing ? "Saved edits stay intact. Future jobs may need a new download."
      : m.busy ? "In use" : m.shared ? "Shared with HyperFrames · " + mb(m.bytes)
      : m.damaged ? "Needs repair · " + mb(m.bytes)
      : m.ready ? "Ready · " + size : m.failed ? "Download interrupted · " + size : size;
    return <div key={m.id} className="nami-settings-row" data-model={m.id}>
      <div><h3>{m.id === "person" ? m.name : "Whisper " + modelName(m.id)}</h3><p role="status">{label}</p></div>
      <div className="model-actions">
        {m.blocked ? null : downloading ? <button disabled={m.busy} onClick={() => change("cancel", m.id)}>Cancel</button>
        : removing ? <>
          <button onClick={() => setConfirm("")}>Cancel</button>
          <button onClick={() => change("remove", m.id)}>Remove {size}</button>
        </> : <>
          {!m.ready && <button disabled={!!working || m.busy} onClick={() => change("download", m.id)}>
            {m.failed ? "Retry" : m.damaged ? "Repair" : "Download"}
          </button>}
          {m.ownedBytes !== undefined && <button disabled={m.busy || !!working}
            onClick={() => setConfirm(m.id)}>{m.damaged ? "Discard…" : "Remove…"}</button>}
        </>}
      </div>
    </div>;
  }
  return <div className="nami-settings-body model-settings">
    {error && <p role="alert" className="nami-settings-error">{error}</p>}
    {!models ? <p role="status">Checking local models…</p> : <>
      <h3>Background removal</h3>
      {models.filter(m => m.id === "person").map(row)}
      <h3>Transcription</h3>
      {models.filter(m => m.id !== "person").map(row)}
      <h3>Music removal</h3>
      <div className="nami-settings-row"><div><h3>Demucs</h3><p>Managed externally</p></div></div>
    </>}
  </div>;
}
