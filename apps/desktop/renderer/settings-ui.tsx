import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./settings-ui.css";
import { toast } from "./toast";
import { speechLanguages } from "../../../packages/project-core/speech-policy";
import { SPEECH_MODEL_META, modelName, type useTranscriptionState } from "./transcription-ui";
import type { ModelInfo } from "../local-models";
import type { WallpaperUsage } from "../wallpaper-storage";
import { tidyPath, useHomeDir } from "./workspace-step";
import type { AgentRow } from "./agents-ui";
import { ConnectAgents } from "./agent-settings";
import { PostingSettings } from "./publishing-settings";
import { onApp } from "./app-events";
import { BrandGlyph, SettingsIcon, type SettingsIconName } from "./settings-icons";

const PROFILE_KEY = "namiProfileName";
const PROFILE_EVENT = "nami-local-profile-changed";

export const NAMICUT_URLS = {
  website: "https://namicut.tech",
  analytics: "https://namicut.tech/privacy#telemetry-updates",
  changelog: "https://namicut.tech/changelog",
  guides: "https://namicut.tech/docs",
  cloud: "https://namicut.tech/cloud?src=settings",
  cloudShare: "https://namicut.tech/cloud?src=share",
  github: "https://github.com/dainami-ai/namicut",
} as const;

export const openExternalLink = (url: string) =>
  void window.nami.call("pageOpenLink", { url }).catch(() => {});

export function UsageNotice() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    void window.nami.call("usageNotice", {}).then(setVisible).catch(() => {});
  }, []);
  useEffect(() => {
    if (!visible) return;
    // Start the grace period only after the notice has painted in a visible window.
    let frame = 0;
    const show = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", show);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (document.hidden) {
            document.addEventListener("visibilitychange", show);
            return;
          }
          void window.nami.call("usageNotice", { shown: true }).then(saved => {
            if (!saved) setVisible(false);
          }).catch(() => setVisible(false));
        });
      });
    };
    show();
    const refresh = () => {
      void window.nami.call("usageReporting", {}).then(on => { if (!on) setVisible(false); }).catch(() => {});
    };
    window.addEventListener("focus", refresh);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", show);
      window.removeEventListener("focus", refresh);
    };
  }, [visible]);

  async function turnOff() {
    try {
      await window.nami.call("usageReporting", { enabled: false });
      setVisible(false);
      toast("Usage analytics turned off");
    } catch {
      toast("Couldn’t turn off analytics. Try again in Settings.");
    }
  }

  if (!visible) return null;
  return (
    <aside className="usage-notice" aria-label="Usage analytics" aria-live="polite">
      <strong>Optional usage analytics are on</strong>
      <p>To count active installations, NamiCut sends Dainami a random ID, app version, OS, chip and agent connection status once per active day. Reports start after 24 hours and exclude your recordings.</p>
      <div>
        <button className="sx-btn is-plain" onClick={() => openExternalLink(NAMICUT_URLS.analytics)}>Privacy policy</button>
        <button className="sx-btn" onClick={turnOff}>Turn off</button>
        <button className="sx-btn" onClick={() => setVisible(false)}>Dismiss</button>
      </div>
    </aside>
  );
}

export type SettingsTab = "general" | "downloads" | "agents" | "integrations" | "cloud" | "about";
export type SettingsSubHeader = { title: string; onBack: () => void } | null;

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
          width={large ? 26 : 16}
          height={large ? 26 : 16}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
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

const NAV_ITEMS: readonly { id: SettingsTab; label: string; icon: SettingsIconName; badge?: string }[] = [
  { id: "general", label: "General", icon: "general" },
  { id: "downloads", label: "Downloads", icon: "download" },
  { id: "agents", label: "Agents", icon: "agents" },
  { id: "integrations", label: "Integrations", icon: "plug" },
  { id: "cloud", label: "Cloud", icon: "cloud", badge: "Soon" },
  { id: "about", label: "About", icon: "info" },
];

export function SettingsDialog({
  initialTab = "general",
  workspace,
  busy = false,
  transcription,
  agents,
  mcpEnabled,
  initialProject,
  send,
  onClose,
  onWorkspace,
}: {
  initialTab?: SettingsTab;
  workspace: string;
  busy?: boolean;
  transcription: ReturnType<typeof useTranscriptionState>;
  agents: AgentRow[];
  mcpEnabled: boolean;
  initialProject?: string;
  send: (method: string, args?: any) => Promise<any>;
  onClose: () => void;
  onWorkspace: () => unknown;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [subHeader, setSubHeader] = useState<SettingsSubHeader>(null);
  const name = useLocalProfile();
  const [naming, setNaming] = useState(false);
  const [draft, setDraft] = useState(name);
  const nameInput = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const updateReady = useUpdateReady();

  useEffect(() => {
    setTab(initialTab);
    setSubHeader(null);
  }, [initialTab]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>(".sx-tab.on")?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    if (naming) {
      setDraft(name);
      requestAnimationFrame(() => {
        nameInput.current?.focus();
        nameInput.current?.select();
      });
    }
  }, [naming]);

  function commitName() {
    const clean = draft.trim();
    setNaming(false);
    if (clean === name) return;
    try {
      localStorage.setItem(PROFILE_KEY, clean);
      window.dispatchEvent(new Event(PROFILE_EVENT));
    } catch {}
  }

  function switchTab(next: SettingsTab) {
    if (naming) commitName();
    setTab(next);
    setSubHeader(null);
    if (body.current) body.current.scrollTop = 0;
  }

  const paneTitle =
    subHeader?.title ??
    (tab === "cloud"
      ? "NamiCut Cloud"
      : NAV_ITEMS.find((item) => item.id === tab)?.label ?? "Settings");

  return createPortal(
    <div
      className="nami-settings-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          if (naming) commitName();
          onClose();
        }
      }}
    >
      <div
        className="nami-settings-dialog sx"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nami-settings-title"
        ref={root}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            if (document.querySelector(".layer-pop")) return;
            e.preventDefault();
            if (naming) {
              setNaming(false);
              setDraft(name);
            } else if (subHeader) {
              subHeader.onBack();
            } else {
              onClose();
            }
            return;
          }
          if (e.key === "Tab") {
            const items = Array.from(
              root.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
              ) || [],
            );
            const first = items[0];
            const last = items.at(-1);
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
        <nav className="sx-nav" aria-label="Settings sections">
          {naming ? (
            <div className="sx-me is-edit">
              <ProfileAvatar name={draft || name} />
              <input
                ref={nameInput}
                aria-label="Your name"
                maxLength={60}
                placeholder="Your name"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitName();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    setNaming(false);
                    setDraft(name);
                  }
                }}
              />
            </div>
          ) : (
            <button
              className="sx-me"
              title="Change your name"
              onClick={() => setNaming(true)}
            >
              <ProfileAvatar name={name} />
              <b>{name.trim() || "Local profile"}</b>
              <SettingsIcon name="pencil" size={13} strokeWidth={1.8} />
            </button>
          )}
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`sx-tab ${tab === item.id ? "on" : ""}`}
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => switchTab(item.id)}
            >
              <SettingsIcon name={item.icon} size={17} />
              <span>{item.label}</span>
              {item.badge && <em>{item.badge}</em>}
              {item.id === "about" && updateReady && (
                <span className="sx-nav-dot" aria-label="Update ready" />
              )}
            </button>
          ))}
        </nav>

        <section className="sx-pane">
          <header>
            {subHeader && (
              <button
                className="sx-ghost sx-back"
                aria-label={`Back to ${NAV_ITEMS.find((i) => i.id === tab)?.label ?? "settings"}`}
                onClick={subHeader.onBack}
              >
                <SettingsIcon name="back" size={18} strokeWidth={1.8} />
              </button>
            )}
            <h2 id="nami-settings-title">{paneTitle}</h2>
            <button
              className="sx-ghost"
              aria-label="Close settings"
              onClick={() => {
                if (naming) commitName();
                onClose();
              }}
            >
              <SettingsIcon name="close" size={18} strokeWidth={1.8} />
            </button>
          </header>

          <div className="sx-body" ref={body}>
            {tab === "general" && (
              <GeneralPane
                workspace={workspace}
                busy={busy}
                transcription={transcription}
                send={send}
                onWorkspace={onWorkspace}
              />
            )}
            {tab === "downloads" && (
              <DownloadsPane onModelsChanged={() => void transcription.refreshModels()} />
            )}
            {tab === "agents" && (
              <ConnectAgents
                key={workspace}
                agents={agents}
                initialProject={initialProject}
                enabled={mcpEnabled}
                workspace={workspace}
                send={send}
                onClose={onClose}
                chooseWorkspace={() => void onWorkspace()}
                onHeader={setSubHeader}
              />
            )}
            {tab === "integrations" && (
              <PostingSettings onHeader={setSubHeader} />
            )}
            {tab === "cloud" && <CloudPane />}
            {tab === "about" && <AboutPane />}
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}

function GeneralPane({
  workspace,
  busy,
  transcription,
  send,
  onWorkspace,
}: {
  workspace: string;
  busy: boolean;
  transcription: ReturnType<typeof useTranscriptionState>;
  send: (method: string, args?: any) => Promise<any>;
  onWorkspace: () => unknown;
}) {
  const home = useHomeDir();
  const updates = useUpdates();
  const [analytics, setAnalytics] = useState<boolean | null>(null);
  const [analyticsError, setAnalyticsError] = useState(false);
  useEffect(() => {
    const refresh = () => {
      void window.nami.call("usageReporting", {}).then(setAnalytics).catch(() => setAnalyticsError(true));
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  async function toggleAnalytics() {
    if (analytics === null) return;
    setAnalytics(null);
    setAnalyticsError(false);
    try {
      setAnalytics(await window.nami.call("usageReporting", { enabled: !analytics }));
    } catch {
      setAnalytics(analytics);
      setAnalyticsError(true);
    }
  }

  const [starting, setStarting] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const selected = transcription.selectedModel;
  const progress = transcription.downloadProgress;
  const downloading = starting || !!progress;

  async function downloadSelected() {
    setStarting(true);
    try {
      await transcription.downloadSelectedModel();
    } finally {
      setStarting(false);
    }
  }

  function toggleAutoUpdates() {
    setUpdateError("");
    void window.nami
      .call("updateAuto", { auto: updates?.auto === false })
      .catch((e: any) =>
        setUpdateError(
          String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""),
        ),
      );
  }

  const compatibleModels = transcription.models.filter(
    (m) => transcription.language === "en" || !m.id.endsWith(".en"),
  );
  const orderedModels = SPEECH_MODEL_META.map((meta) =>
    compatibleModels.find((m) => m.id === meta.id),
  ).filter((m): m is NonNullable<typeof m> => !!m);

  return (
    <>
      <section className="sx-sec">
        <div className="sx-head">
          <h3>Files</h3>
        </div>
        <div className="sx-row">
          <b>Workspace</b>
          <div className="sx-right">
            <button
              className="sx-btn sx-path-btn"
              disabled={busy}
              title={workspace || "Choose workspace"}
              onClick={() => void onWorkspace()}
            >
              <SettingsIcon name="folder" size={14} strokeWidth={1.9} />
              <span>{workspace ? tidyPath(workspace, home) : "Choose folder…"}</span>
            </button>
          </div>
        </div>
      </section>

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Speech to text</h3>
        </div>
        <div className="sx-row">
          <b>Transcribe new videos</b>
          <div className="sx-right">
            <button
              className={`nami-settings-switch ${transcription.autoTranscribe ? "on" : ""}`}
              role="switch"
              aria-checked={transcription.autoTranscribe}
              aria-label="Transcribe new videos"
              onClick={() => void transcription.setAutoTranscribe(!transcription.autoTranscribe)}
            />
          </div>
        </div>
        <div className="sx-row">
          <b>Language</b>
          <div className="sx-right">
            <select
              className="sx-select"
              aria-label="Speech language"
              value={transcription.language}
              disabled={downloading}
              onChange={(e) => transcription.setLanguage(e.target.value)}
            >
              {Object.entries(speechLanguages).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="sx-row">
          <b>Model</b>
          <div className="sx-right">
            <select
              className="sx-select"
              aria-label="Local transcription model"
              value={transcription.model}
              disabled={downloading}
              onChange={(e) => transcription.setModel(e.target.value)}
            >
              <option value="auto">Automatic</option>
              {orderedModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {modelName(m.id)}
                  {m.ready ? " ✓" : ""}
                </option>
              ))}
            </select>
          </div>
        </div>
        {downloading ? (
          <div className="sx-row" role="status">
            <b>{selected ? modelName(selected.id) : "Downloading model"}</b>
            <div className="sx-right">
              <span className="sx-bar">
                <span style={{ width: `${progress?.percent ?? 0}%` }} />
              </span>
              <span className="sx-pct">{progress?.percent ?? 0}%</span>
              <span className="sx-slot">
                <button
                  className="sx-ghost"
                  aria-label="Cancel download"
                  title="Cancel"
                  onClick={() => void send("transcriptionCancel")}
                >
                  <SettingsIcon name="close" size={16} strokeWidth={1.8} />
                </button>
              </span>
            </div>
          </div>
        ) : (
          selected &&
          !selected.ready && (
            <div className="sx-row">
              <b>{modelName(selected.id)}</b>
              <div className="sx-right">
                <span className="sx-muted-num">{selected.mb} MB</span>
                <button
                  className="sx-btn is-main"
                  disabled={busy}
                  onClick={() => void downloadSelected()}
                >
                  <SettingsIcon name="download" size={14} strokeWidth={2} />
                  Download
                </button>
              </div>
            </div>
          )
        )}
      </section>

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Updates</h3>
        </div>
        <div className="sx-row">
          <b>Check automatically</b>
          <div className="sx-right">
            <button
              className={`nami-settings-switch ${updates?.auto !== false ? "on" : ""}`}
              role="switch"
              aria-checked={updates?.auto !== false}
              aria-label="Check for updates automatically"
              disabled={!updates}
              onClick={toggleAutoUpdates}
            />
          </div>
        </div>
        {updateError && (
          <p className="nami-settings-error" role="alert">
            {updateError}
          </p>
        )}
      </section>

      <section className="sx-sec">
        <div className="sx-head">
          <h3>Privacy</h3>
          <button className="sx-btn" onClick={() => openExternalLink(NAMICUT_URLS.analytics)}>
            Privacy policy
          </button>
        </div>
        <div className="sx-row">
          <b>Optional usage analytics</b>
          <div className="sx-right">
            <button
              className={`nami-settings-switch ${analytics ? "on" : ""}`}
              role="switch"
              aria-checked={analytics === true}
              aria-label="Optional usage analytics"
              title="Share a random installation ID, app version, OS, chip and agent connection status once per active day."
              disabled={analytics === null}
              onClick={toggleAnalytics}
            />
          </div>
        </div>
        {analyticsError && <p className="nami-settings-error" role="alert">Couldn’t access analytics settings.</p>}
      </section>
    </>
  );
}

const formatMb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

function AccuracyBars({ level }: { level: 1 | 2 | 3 | 4 }) {
  return (
    <span className="sx-acc" aria-label={`Accuracy ${level} of 4`}>
      {[1, 2, 3, 4].map((i) => (
        <i key={i} className={i <= level ? "on" : ""} />
      ))}
    </span>
  );
}

function DownloadsPane({ onModelsChanged }: { onModelsChanged: () => void }) {
  const [models, setModels] = useState<ModelInfo[]>();
  const [wallpapers, setWallpapers] = useState<WallpaperUsage | null | undefined>(undefined);
  const [moreModels, setMoreModels] = useState(false);
  const [confirmId, setConfirmId] = useState("");
  const [workingId, setWorkingId] = useState("");
  const [wpBusy, setWpBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    async function read() {
      try {
        const list: ModelInfo[] = await window.nami.call("modelStorage", { action: "status" });
        if (!live) return;
        setModels(list);
        const active = list.some((m) => m.percent !== undefined || m.busy);
        timer = window.setTimeout(read, active ? 650 : 2500);
      } catch {
        if (live) setError("Couldn’t read model storage.");
      }
    }
    void read();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const wpDownloading = wallpapers?.progress !== undefined;
  useEffect(() => {
    let live = true;
    let timer: number | undefined;
    async function read() {
      try {
        const next: WallpaperUsage | null = await window.nami.call("wallpaperStorage", {
          action: "status",
        });
        if (!live) return;
        setWallpapers(next);
        if (next?.progress !== undefined) timer = window.setTimeout(read, 500);
      } catch {
        if (live) setError("Couldn’t read wallpaper storage.");
      }
    }
    if (!wpBusy && (wallpapers === undefined || wpDownloading)) void read();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [wpBusy, wpDownloading]);

  async function changeModel(action: "download" | "cancel" | "remove", id: string) {
    setConfirmId("");
    setError("");
    if (action !== "cancel") setWorkingId(id);
    try {
      await window.nami.call("modelStorage", { action, id });
      onModelsChanged();
    } catch (e) {
      if (!String(e).includes("AbortError")) {
        setError(
          action === "download"
            ? "Download interrupted. Check your connection and try again."
            : "Couldn’t update this download. Check for active jobs.",
        );
      }
    } finally {
      if (action !== "cancel") setWorkingId("");
      setRefresh((n) => n + 1);
    }
  }

  async function changeWallpapers(action: "download" | "cancel" | "remove") {
    setConfirmId("");
    setError("");
    setWpBusy(true);
    try {
      if (action === "remove") {
        if (wallpapers?.pinned) {
          await window.nami.call("wallpaperStorage", { action: "unpin" });
        }
        setWallpapers(await window.nami.call("wallpaperStorage", { action: "clear" }));
      } else {
        setWallpapers(await window.nami.call("wallpaperStorage", { action }));
      }
    } catch {
      setError("Couldn’t update wallpaper storage. Finish any wallpaper selection and try again.");
    } finally {
      setWpBusy(false);
    }
  }

  const byId = new Map((models || []).map((m) => [m.id, m]));
  const speechAnyReady = SPEECH_MODEL_META.some((meta) => byId.get(meta.id)?.ready);
  const anyLoading =
    !!workingId || !!models?.some((m) => m.percent !== undefined);

  const visibleSpeech = SPEECH_MODEL_META.filter((meta) => {
    const info = byId.get(meta.id);
    if (!info) return false;
    if (moreModels || !meta.folded) return true;
    return (
      info.ready ||
      info.percent !== undefined ||
      info.busy ||
      info.damaged ||
      info.failed ||
      info.blocked ||
      info.ownedBytes !== undefined
    );
  });
  const hiddenCount = SPEECH_MODEL_META.filter((meta) => byId.has(meta.id)).length - visibleSpeech.length;

  function renderModelRow(
    info: ModelInfo,
    label: string,
    uses: string,
    accuracy?: 1 | 2 | 3 | 4,
    recommend = false,
  ) {
    const size = formatMb(info.ownedBytes ?? info.bytes);
    const downloading = info.percent !== undefined;
    const removing =
      confirmId === info.id && info.ownedBytes !== undefined && !info.busy && !downloading;

    let action: React.ReactNode;
    if (info.blocked) {
      action = (
        <span className="sx-state" title="Check model folder access">
          <span className="sx-warn">
            <SettingsIcon name="warn" size={16} strokeWidth={2} />
          </span>
          Blocked
        </span>
      );
    } else if (downloading) {
      action = (
        <>
          <span className="sx-bar">
            <span style={{ width: `${info.percent ?? 0}%` }} />
          </span>
          <span className="sx-pct">{info.percent ?? 0}%</span>
          <span className="sx-slot">
            <button
              className="sx-ghost"
              disabled={info.busy}
              aria-label={`Cancel ${label}`}
              title="Cancel"
              onClick={() => void changeModel("cancel", info.id)}
            >
              <SettingsIcon name="close" size={16} strokeWidth={1.8} />
            </button>
          </span>
        </>
      );
    } else if (removing) {
      action = (
        <>
          <button className="sx-btn is-plain" onClick={() => setConfirmId("")}>
            Keep
          </button>
          <button
            className="sx-btn is-danger"
            onClick={() => void changeModel("remove", info.id)}
          >
            Remove
          </button>
        </>
      );
    } else if (info.busy) {
      action = (
        <>
          <span className="sx-state">
            <i className="sx-spin" />
            In use
          </span>
          <span className="sx-slot" />
        </>
      );
    } else if (info.ready) {
      action = (
        <>
          <span className="sx-state">
            <i className="sx-tick">
              <SettingsIcon name="check" size={18} strokeWidth={2.2} />
            </i>
            Ready
          </span>
          <span className="sx-slot">
            {info.ownedBytes !== undefined ? (
              <button
                className="sx-ghost"
                disabled={anyLoading}
                aria-label={`Remove ${label}`}
                title="Remove"
                onClick={() => setConfirmId(info.id)}
              >
                <SettingsIcon name="trash" size={15} strokeWidth={1.8} />
              </button>
            ) : info.shared ? (
              <span className="sx-lock" title="Shared with HyperFrames">
                <SettingsIcon name="lock" size={15} strokeWidth={1.8} />
              </span>
            ) : null}
          </span>
        </>
      );
    } else if (info.failed || info.damaged) {
      action = (
        <>
          <span
            className="sx-warn"
            title={info.damaged ? "File needs repair" : "Download interrupted"}
          >
            <SettingsIcon name="warn" size={16} strokeWidth={2} />
          </span>
          <button
            className="sx-btn"
            disabled={anyLoading}
            onClick={() => void changeModel("download", info.id)}
          >
            <SettingsIcon name="refresh" size={14} strokeWidth={2} />
            {info.damaged ? "Repair" : "Try again"}
          </button>
        </>
      );
    } else {
      action = (
        <button
          className={`sx-btn ${recommend ? "is-main" : ""}`}
          disabled={anyLoading}
          onClick={() => void changeModel("download", info.id)}
        >
          <SettingsIcon name="download" size={14} strokeWidth={2} />
          Download
        </button>
      );
    }

    return (
      <div className="sx-row sx-dl" key={info.id} data-model={info.id}>
        <b title={label}>{label}</b>
        <span className="sx-dl-uses">{uses}</span>
        <span className="sx-dl-acc">{accuracy ? <AccuracyBars level={accuracy} /> : null}</span>
        <span className="sx-num">{size}</span>
        <div className="sx-right">{action}</div>
      </div>
    );
  }

  const person = byId.get("person");
  const wpReady = !!wallpapers && wallpapers.missing === 0 && wallpapers.bytes > 0;
  const wpRemoving = confirmId === "wallpapers" && !!wallpapers && wallpapers.bytes > 0 && !wpDownloading;
  const wpTotalBytes = wallpapers ? wallpapers.bytes + wallpapers.missing : 0;

  return (
    <>
      {error && (
        <p className="nami-settings-error sx-top-error" role="alert">
          {error}
        </p>
      )}
      {!models ? (
        <div className="sx-loading" role="status">
          <i className="sx-spin" />
          <span>Checking local downloads…</span>
        </div>
      ) : (
        <>
          <section className="sx-sec">
            <div className="sx-dl-head">
              <h3>Speech to text</h3>
              <span className="sx-dl-uses">Uses</span>
              <span className="sx-dl-acc">Accuracy</span>
              <span className="sx-num">Size</span>
              <span />
            </div>
            {visibleSpeech.map((meta) => {
              const info = byId.get(meta.id)!;
              return renderModelRow(
                info,
                meta.label,
                meta.uses,
                meta.accuracy,
                meta.id === "small.en" && !speechAnyReady,
              );
            })}
            {(hiddenCount > 0 || moreModels) && (
              <button
                className="sx-more"
                onClick={() => setMoreModels((v) => !v)}
              >
                {moreModels ? "Show less" : "Show all models"}
                <SettingsIcon name={moreModels ? "up" : "down"} size={14} strokeWidth={2} />
              </button>
            )}
          </section>

          {(person || wallpapers) && (
            <section className="sx-sec">
              <div className="sx-head">
                <h3>Picture</h3>
              </div>
              {person && renderModelRow(person, "Cut out a person", "U²-Net")}
              {wallpapers && (
                <div className="sx-row sx-dl" data-model="wallpapers">
                  <b>Wallpapers</b>
                  <span className="sx-dl-uses" />
                  <span className="sx-dl-acc" />
                  <span className="sx-num">{wpTotalBytes ? formatMb(wpTotalBytes) : ""}</span>
                  <div className="sx-right">
                    {wpDownloading ? (
                      <>
                        <span className="sx-bar">
                          <span style={{ width: `${wallpapers.progress ?? 0}%` }} />
                        </span>
                        <span className="sx-pct">{wallpapers.progress ?? 0}%</span>
                        <span className="sx-slot">
                          <button
                            className="sx-ghost"
                            disabled={wpBusy}
                            aria-label="Cancel wallpaper download"
                            title="Cancel"
                            onClick={() => void changeWallpapers("cancel")}
                          >
                            <SettingsIcon name="close" size={16} strokeWidth={1.8} />
                          </button>
                        </span>
                      </>
                    ) : wpRemoving ? (
                      <>
                        <button className="sx-btn is-plain" onClick={() => setConfirmId("")}>
                          Keep
                        </button>
                        <button
                          className="sx-btn is-danger"
                          disabled={wpBusy}
                          onClick={() => void changeWallpapers("remove")}
                        >
                          Remove
                        </button>
                      </>
                    ) : wpReady ? (
                      <>
                        <span className="sx-state">
                          <i className="sx-tick">
                            <SettingsIcon name="check" size={18} strokeWidth={2.2} />
                          </i>
                          Ready
                        </span>
                        <span className="sx-slot">
                          <button
                            className="sx-ghost"
                            disabled={wpBusy}
                            aria-label="Remove wallpapers"
                            title="Remove"
                            onClick={() => setConfirmId("wallpapers")}
                          >
                            <SettingsIcon name="trash" size={15} strokeWidth={1.8} />
                          </button>
                        </span>
                      </>
                    ) : wallpapers.error ? (
                      <>
                        <span className="sx-warn" title={wallpapers.error}>
                          <SettingsIcon name="warn" size={16} strokeWidth={2} />
                        </span>
                        <button
                          className="sx-btn"
                          disabled={wpBusy}
                          onClick={() => void changeWallpapers("download")}
                        >
                          <SettingsIcon name="refresh" size={14} strokeWidth={2} />
                          Try again
                        </button>
                      </>
                    ) : (
                      <button
                        className="sx-btn"
                        disabled={wpBusy}
                        onClick={() => void changeWallpapers("download")}
                      >
                        <SettingsIcon name="download" size={14} strokeWidth={2} />
                        Download
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}

const CLOUD_FEATURES: readonly { icon: SettingsIconName; title: string; detail: string }[] = [
  {
    icon: "devices",
    title: "Open projects anywhere",
    detail: "Sync timelines and edits across your Macs and PCs.",
  },
  {
    icon: "note",
    title: "Review links & comments",
    detail: "Send a link and collect timestamped notes back in the editor.",
  },
  {
    icon: "shield",
    title: "Automatic project backup",
    detail: "Keep versions safe while source media stays fast on disk.",
  },
];

function CloudPane() {
  return (
    <div className="sx-cloud">
      <div className="sx-cloud-hero">
        <div className="sx-cloud-top">
          <span className="sx-cloud-mark" aria-hidden="true">
            <SettingsIcon name="cloud" size={20} strokeWidth={1.8} />
          </span>
          <div className="sx-cloud-heading">
            <div className="sx-cloud-title-row">
              <h3>Sync and share from your timeline</h3>
              <span className="sx-pill">Early access</span>
            </div>
            <p>Sync projects across computers and share review links in one click.</p>
          </div>
        </div>
        <div className="sx-cloud-actions">
          <button
            className="sx-btn is-main is-tall"
            onClick={() => openExternalLink(NAMICUT_URLS.cloud)}
          >
            Join the waitlist
            <SettingsIcon name="out" size={13} strokeWidth={2} />
          </button>
          <span className="sx-cloud-note">Local editing always stays free</span>
        </div>
      </div>

      <section className="sx-sec">
        <div className="sx-head">
          <h3>What’s included</h3>
        </div>
        <div className="sx-cloud-list">
          {CLOUD_FEATURES.map((feat) => (
            <div className="sx-cloud-item" key={feat.title}>
              <span className="sx-cloud-tile" aria-hidden="true">
                <SettingsIcon name={feat.icon} size={17} strokeWidth={1.75} />
              </span>
              <div className="sx-cloud-copy">
                <b>{feat.title}</b>
                <span>{feat.detail}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** What the main process says about updates (Settings → About / General). */
export type UpdateView = {
  version: string;
  phase:
    | "idle"
    | "checking"
    | "latest"
    | "available"
    | "downloading"
    | "ready"
    | "installing"
    | "error"
    | "none"
    | "signin"
    | "unsupported";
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
  const set = (v: UpdateView) => {
    updateView = v;
    updateListeners.forEach((l) => l(v));
  };
  onApp((e: any) => {
    if (e?.type === "updates" && e.view) set(e.view);
  });
  void window.nami
    .call("updateState", {})
    .then((v: any) => v && set(v))
    .catch(() => {});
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
  return useUpdateReady() ? (
    <span className="nami-update-dot" aria-label="Update ready" title="Update ready to install" />
  ) : null;
}

function AboutPane() {
  const view = useUpdates();
  const [error, setError] = useState("");
  const phase = view?.phase || "idle";
  const version = phase === "unsupported" && APP_VERSION !== "dev" ? APP_VERSION : view?.version || APP_VERSION;
  const unsupported = phase === "unsupported";

  const call = (method: string, args: object = {}) => {
    setError("");
    void window.nami
      .call(method, args)
      .catch((e: any) =>
        setError(
          String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""),
        ),
      );
  };

  let statusControl: React.ReactNode;
  if (phase === "checking") {
    statusControl = (
      <span className="sx-state" role="status">
        <i className="sx-spin" />
        Checking…
      </span>
    );
  } else if (phase === "available" && view?.next) {
    statusControl = (
      <button className="sx-btn is-main" onClick={() => call("updateDownload")}>
        <SettingsIcon name="download" size={14} strokeWidth={2} />
        Update to {view.next.version}
      </button>
    );
  } else if (phase === "downloading") {
    statusControl = (
      <div className="sx-about-progress" role="status">
        <span className="sx-bar is-wide">
          <span style={{ width: `${view?.percent ?? 0}%` }} />
        </span>
        <span className="sx-pct">{view?.percent ?? 0}%</span>
      </div>
    );
  } else if (phase === "ready" || phase === "installing") {
    statusControl = (
      <button
        className="sx-btn is-main"
        disabled={!!view?.blocked || phase === "installing"}
        onClick={() => call("updateInstall")}
      >
        <SettingsIcon name="refresh" size={14} strokeWidth={2} />
        {phase === "installing" ? "Restarting…" : "Restart to update"}
      </button>
    );
  } else if (unsupported) {
    statusControl = (
      <span className="sx-state sx-about-muted" role="status">
        {view?.message || "Updates work in the installed app."}
      </span>
    );
  } else if (phase === "error" || phase === "none" || phase === "signin") {
    statusControl = (
      <div className="sx-about-status-row" role={phase === "error" ? "alert" : "status"}>
        <span className={`sx-state ${phase === "error" ? "is-error" : ""}`}>
          {view?.message || "Couldn’t check for updates."}
        </span>
        <button
          className="sx-ghost"
          aria-label="Check for updates"
          title="Check for updates"
          onClick={() => call("updateCheck")}
        >
          <SettingsIcon name="refresh" size={15} strokeWidth={1.8} />
        </button>
      </div>
    );
  } else {
    statusControl = (
      <div className="sx-about-status-row" role="status">
        <span className="sx-state">
          <i className="sx-tick">
            <SettingsIcon name="check" size={18} strokeWidth={2.2} />
          </i>
          Up to date
        </span>
        <button
          className="sx-ghost"
          aria-label="Check for updates"
          title="Check for updates"
          onClick={() => call("updateCheck")}
        >
          <SettingsIcon name="refresh" size={15} strokeWidth={1.8} />
        </button>
      </div>
    );
  }

  return (
    <div className="sx-about-wrap">
      <div className="sx-about">
        <img src="./brand-mark.svg" alt="" draggable={false} />
        <div className="sx-about-name">
          <h3>NamiCut</h3>
          <span className="sx-ver">{version}</span>
        </div>
        <div className="sx-about-action">{statusControl}</div>
        {phase === "ready" && view?.blocked && (
          <p className="sx-about-sub">{view.blocked} Then restart to update.</p>
        )}
        {error && (
          <p className="nami-settings-error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div className="sx-about-bottom">
        <div className="sx-links">
          <button className="sx-link" onClick={() => openExternalLink(NAMICUT_URLS.website)}>
            <SettingsIcon name="globe" size={18} />
            <b>Website</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
          <button className="sx-link" onClick={() => openExternalLink(NAMICUT_URLS.changelog)}>
            <SettingsIcon name="list" size={18} />
            <b>Changelog</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
          <button className="sx-link" onClick={() => openExternalLink(NAMICUT_URLS.guides)}>
            <SettingsIcon name="book" size={18} />
            <b>Guides</b>
            <SettingsIcon name="out" size={14} strokeWidth={2} />
          </button>
        </div>

        <div className="sx-star">
          <BrandGlyph name="github" size={22} />
          <b>Open source on GitHub</b>
          <button className="sx-btn" onClick={() => openExternalLink(NAMICUT_URLS.github)}>
            <SettingsIcon name="star" size={14} strokeWidth={2} className="is-star" />
            Star
          </button>
        </div>
      </div>
    </div>
  );
}
