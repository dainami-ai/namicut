import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./settings-ui.css";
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
        </div>
        <footer className="nami-settings-footer" aria-label={`NamiCut version ${APP_VERSION}`}>
          <span>NamiCut</span>
          <span className="nami-version-tag">v{APP_VERSION}</span>
        </footer>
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
