// In-app updates: check and download in the background, then install on "Restart to update" or when the app closes.
// Never restarts on its own.
// Public packages use GitHub anonymously. Only an explicitly private feed may consult the GitHub CLI.
import { parseHTML } from "linkedom";
import { moveFile } from "../../packages/project-core/files";
import { words } from "../../packages/project-core/platform-words";
import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";

export type UpdateFeed = { provider: "github"; owner: string; repo: string; private?: boolean } | { provider: "generic"; url: string };
export type UpdatePhase = "idle" | "checking" | "latest" | "available" | "downloading" | "ready" | "installing" | "error" | "none" | "signin" | "unsupported";
export type UpdateView = {
  version: string;
  phase: UpdatePhase;
  auto: boolean;
  lastChecked: number | null;
  next?: { version: string; notes: string };
  percent?: number;
  message?: string;
  /** Why "Restart to update" is off right now (recording or exporting), else empty. */
  blocked: string;
  /** The ready card was closed for this update. */
  later: boolean;
  /** What changed in this version, until its card is closed. star: also ask for a GitHub star. */
  news?: { items: string[]; star: boolean };
};
export type NoticeAction = "later" | "news" | "star";
/** The part of electron-updater's autoUpdater this controller uses. */
export type Updater = {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  allowDowngrade: boolean;
  logger: unknown;
  setFeedURL(options: object): void;
  checkForUpdates(): Promise<{ updateInfo: { version: string; releaseNotes?: unknown }; isUpdateAvailable?: boolean } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, forceRunAfter?: boolean): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
};

export const SIX_HOURS = 6 * 60 * 60 * 1000;
/** Releases can be days apart, so the star is not asked for with each one. */
const STAR_EVERY = 14 * 24 * 60 * 60 * 1000;
export const SIGN_IN = "Sign in with the GitHub CLI (gh auth login) to get updates.";

/** The feed to use. A loopback URL in NAMI_UPDATE_FEED switches to a local test feed; anything else is ignored. */
export function resolveFeed(configured: unknown, testFeed?: string): UpdateFeed | null {
  if (testFeed) {
    try {
      const u = new URL(testFeed);
      if (!u.username && !u.password && u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
        return { provider: "generic", url: u.href };
    } catch {}
  }
  const list = Array.isArray(configured) ? configured : [configured];
  const github = list.find((p: any) => p && p.provider === "github" && typeof p.owner === "string" && typeof p.repo === "string") as any;
  return github ? { provider: "github", owner: github.owner, repo: github.repo, private: github.private === true } : null;
}

/** Where gh usually lives. Apps opened from Finder have no Homebrew PATH. NAMI_GH names another gh (or a missing one, to test). */
const ghPaths = () => (process.env.NAMI_GH ? [process.env.NAMI_GH] : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", ...(process.env.ProgramFiles ? [path.join(process.env.ProgramFiles, "GitHub CLI", "gh.exe")] : [])]);
/** The GitHub CLI token, or null when gh is missing or not signed in. */
export function ghToken(paths = ghPaths()): Promise<string | null> {
  const gh = paths.find((p) => existsSync(p));
  if (!gh) return Promise.resolve(null);
  return new Promise((resolve) =>
    execFile(gh, ["auth", "token", "--hostname", "github.com"], { windowsHide: true, timeout: 10_000, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (error, stdout) => {
      const token = String(stdout || "").trim();
      resolve(!error && /^[A-Za-z0-9_]{20,255}$/.test(token) ? token : null);
    }),
  );
}

/** Release notes as short plain text: GitHub sends HTML, generic feeds plain text or a list. */
export function plainNotes(notes: unknown, max = 280): string {
  const source = Array.isArray(notes) ? notes.map(n => n?.note ?? "").join("\n") : typeof notes === "string" ? notes : "";
  // Parse once in a detached document. Only text goes to the update view.
  const { document } = parseHTML(source);
  document.querySelectorAll("head, style, script").forEach(el => el.remove());
  document.querySelectorAll("br, p, li, div, h1, h2, h3, h4, h5, h6").forEach(el => el.after("\n"));
  const text = Array.from(document.childNodes, n => n.nodeType === 8 ? "" : n.textContent).join("")
    .replace(/\u00a0/g, " ")
    .split("\n").map((l) => l.replace(/^\s*([-*#]+|\d+[.)])\s+/, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim()).filter(Boolean)
    .reduce((all, line) => (all ? all + (/[.!?:]$/.test(all) ? " " : " · ") : "") + line, "");
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

/** One plain line for the UI: no stack traces, URLs or secrets. */
/** A feed with no published update for this Mac is not a failure: "nothing to install" in plain words. */
export function nothingPublished(error: unknown): string | null {
  const e = error as any, raw = String(e?.message ?? e ?? ""), code = String(e?.code ?? "");
  if (/\b(401|403)\b/.test(raw) || [401, 403].includes(e?.statusCode)) return null;
  const tag = raw.match(/\/releases\/tag\/(v?\d+\.\d+\.\d+)/)?.[1];
  if (/ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/.test(code) || /Cannot find latest(-mac)?\.yml/i.test(raw))
    return tag ? `The latest release (${tag}) has no update for this ${words.computer} yet.` : "No update has been published yet.";
  if (/ERR_UPDATER_LATEST_VERSION_NOT_FOUND|ERR_UPDATER_NO_PUBLISHED_VERSIONS/.test(code) || /please ensure a production release exists|No published versions on GitHub/i.test(raw)) return "No update has been published yet.";
  return null;
}
export function plainError(error: unknown, secrets: string[] = []): string {
  const e = error as any;
  const raw = String(e?.message ?? e ?? "");
  const code = String(e?.code ?? "");
  const text = scrub(raw, secrets);
  if (/\b(401|403)\b/.test(raw) || [401, 403].includes(e?.statusCode))
    return secrets.some(Boolean) ? "GitHub refused the request. Run gh auth login again." : "The update server refused the request. Try again later.";
  if (nothingPublished(error)) return "No update has been published yet.";
  if (/\b404\b/.test(raw) || e?.statusCode === 404) return "The update feed is unavailable. Try again later.";
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|net::|socket hang up/i.test(raw))
    return "Can't reach the update server. Check your connection and try again.";
  if (/sha512 checksum mismatch|checksum/i.test(raw)) return "The download was damaged. Try again.";
  if (/code signature|signature|codesign|not signed by the application owner|did not pass validation|SecCode|designated requirement/i.test(raw))
    return "The update's signature could not be verified, so it was not installed.";
  if (/ENOSPC/.test(raw)) return "Not enough disk space to download the update.";
  const line = text.split("\n")[0].replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  return line ? `Update failed: ${line.length > 120 ? line.slice(0, 119) + "…" : line}` : "Update failed. Try again.";
}

export function scrub(text: string, secrets: string[] = []): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[hidden]");
  return out.replace(/\b(gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[hidden]");
}

type Settings = {
  auto: boolean;
  lastChecked: number | null;
  /** The version that last ran. Missing in files from 0.17.0 and older. */
  version?: string;
  /** The version whose ready card was closed. */
  later?: string;
  /** The version whose news card was closed, or that was installed fresh. */
  seen?: string;
  starred?: boolean;
  starAskedAt?: number;
};

export class Updates {
  private view: UpdateView;
  private timer: NodeJS.Timeout | null = null;
  private token = "";
  private updater: Updater | null = null;
  private checking: Promise<void> | null = null;
  private writing: Promise<void> = Promise.resolve();
  private saved: Settings = { auto: true, lastChecked: null };
  /** The settings file could not be read. It is left alone until the person sets automatic updates again. */
  private damaged = false;
  constructor(
    private options: {
      version: string;
      feed: UpdateFeed | null;
      settingsFile: string;
      /** Packaged apps only: electron-updater does nothing in a development build. */
      supported: boolean;
      loadUpdater: () => Updater;
      token?: () => Promise<string | null>;
      blocked: () => string;
      /** This version's main changes, for the card after an update. */
      news?: string[];
      /** Remove the download this version was installed from. */
      clearDownload?: () => Promise<void>;
      now?: () => number;
      /** Mac unpacks and verifies a finished download itself. Called before a download, settles when that is done. */
      prepared?: (signal: AbortSignal) => Promise<unknown>;
      emit: (view: UpdateView) => void;
      log?: (line: string) => void;
    },
  ) {
    this.view = { version: options.version, phase: options.supported && options.feed ? "idle" : "unsupported", auto: true, lastChecked: null, blocked: "", later: false };
    if (this.view.phase === "unsupported") this.view.message = process.platform === "win32" ? "Windows beta: install each new version by hand." : "Updates work in the installed app.";
  }
  state(): UpdateView {
    return { ...this.view, blocked: this.options.blocked(), later: !!this.view.next && this.saved.later === this.view.next.version };
  }
  /** Settings come from disk; the first automatic check waits so launch is never slowed. */
  async start(firstDelay = 15_000) {
    const found = await this.read(), version = this.options.version;
    // Nothing saved means a fresh install: nothing is new to this person.
    this.saved = found ?? { auto: true, lastChecked: null, version, seen: version };
    if (this.damaged) this.saved.auto = false;
    this.set({ auto: this.saved.auto, lastChecked: this.saved.lastChecked });
    if (this.view.phase === "unsupported") return;
    if (this.saved.version !== version) {
      await this.options.clearDownload?.().catch((e) => this.options.log?.(`[updates] warn: ${scrub(String(e))}`));
      this.saved.version = version;
    }
    const items = this.options.news ?? [];
    if (items.length && this.saved.seen !== version)
      this.set({ news: { items, star: !this.saved.starred && this.now() - (this.saved.starAskedAt ?? 0) >= STAR_EVERY } });
    await this.write();
    this.schedule(firstDelay);
  }
  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  async setAuto(auto: boolean) {
    this.damaged = false;
    this.set({ auto });
    await this.write();
    this.schedule(auto ? Math.max(0, (this.view.lastChecked ?? 0) + SIX_HOURS - Date.now()) : -1);
    return this.state();
  }
  /** A card was answered: "later" closes the ready card, "news" closes the news card, "star" opened GitHub. */
  async notice(action: NoticeAction) {
    const { next, news } = this.view;
    if (action === "later" && next) this.saved.later = next.version;
    if (action === "news" && news) {
      this.saved.seen = this.options.version;
      if (news.star) this.saved.starAskedAt = this.now();
    }
    if (action === "star") this.saved.starred = true;
    this.set({ news: !news || action === "news" ? undefined : action === "star" ? { ...news, star: false } : news });
    await this.write();
    return this.state();
  }
  private now() {
    return (this.options.now ?? Date.now)();
  }
  /** Re-send the state (recording or exporting started or stopped). */
  refresh() {
    this.options.emit(this.state());
  }
  async check(): Promise<UpdateView> {
    if (this.view.phase === "unsupported") return this.state();
    // Never re-check over a download in progress or one that is ready to install.
    if (["downloading", "ready", "installing"].includes(this.view.phase)) return this.state();
    if (!this.checking) this.checking = this.runCheck().finally(() => (this.checking = null));
    await this.checking;
    return this.state();
  }
  async download(): Promise<UpdateView> {
    if (this.view.phase !== "available" || !this.updater) return this.state();
    this.set({ phase: "downloading", percent: 0, message: undefined });
    const waiting = new AbortController();
    try {
      // Closing the app before the system is done would skip the update, so it is not ready until then.
      const prepared = this.options.prepared?.(waiting.signal);
      prepared?.catch(() => {});
      await this.updater.downloadUpdate();
      await prepared;
      if ((this.view.phase as UpdatePhase) === "downloading") this.set({ phase: "ready", percent: 100 });
    } catch (e) {
      this.fail(e);
    } finally {
      waiting.abort();
    }
    return this.state();
  }
  install(): UpdateView {
    const blocked = this.options.blocked();
    if (blocked) throw new Error(blocked);
    if (this.view.phase !== "ready" || !this.updater) throw new Error("No update is ready to install");
    this.set({ phase: "installing", message: undefined });
    // Mac: Squirrel checks the new app's signature against this one before it swaps; a failure arrives as "error".
    // Windows: the signer was checked after the download. Install without setup windows, then reopen.
    this.updater.quitAndInstall(process.platform === "win32", true);
    return this.state();
  }

  private async runCheck() {
    const feed = this.options.feed!;
    this.set({ phase: "checking", message: undefined });
    try {
      const updater = this.ensureUpdater();
      if (feed.provider === "github" && feed.private) {
        const token = await (this.options.token ?? ghToken)();
        if (!token) {
          this.token = "";
          this.set({ phase: "signin", message: SIGN_IN });
          return;
        }
        this.token = token;
        updater.setFeedURL({ provider: "github", owner: feed.owner, repo: feed.repo, private: true, token });
      } else if (feed.provider === "github") updater.setFeedURL({ provider: "github", owner: feed.owner, repo: feed.repo });
      else updater.setFeedURL({ provider: "generic", url: feed.url });
      const result = await updater.checkForUpdates();
      const lastChecked = Date.now();
      const info = result?.updateInfo;
      const newer = !!info && (result!.isUpdateAvailable ?? newerVersion(info.version, this.options.version));
      this.set(
        newer
          ? { phase: "available", lastChecked, next: { version: info!.version, notes: plainNotes(info!.releaseNotes) } }
          : { phase: "latest", lastChecked, next: undefined },
      );
      await this.write();
    } catch (e) {
      this.fail(e);
    } finally {
      if (this.view.auto) this.schedule(SIX_HOURS);
    }
  }
  private ensureUpdater(): Updater {
    if (this.updater) return this.updater;
    const u = this.options.loadUpdater();
    u.autoDownload = false;
    // A downloaded update is installed by "Restart to update", or when the app closes.
    u.autoInstallOnAppQuit = true;
    u.allowPrerelease = false;
    u.allowDowngrade = false;
    const say = (level: string) => (message: unknown) => this.options.log?.(`[updates] ${level}: ${scrub(String(message), [this.token])}`);
    u.logger = { info: say("info"), warn: say("warn"), error: say("error"), debug: () => {} };
    u.on("download-progress", (p: { percent?: number }) => {
      const percent = Math.max(0, Math.min(100, Math.round(p?.percent ?? 0)));
      if (this.view.phase === "downloading" && percent !== this.view.percent) this.set({ percent });
    });
    u.on("error", (e: unknown) => {
      if (["downloading", "ready", "installing"].includes(this.view.phase)) this.fail(e);
    });
    this.updater = u;
    return u;
  }
  private fail(e: unknown) {
    const none = this.view.phase === "checking" ? nothingPublished(e) : null;
    if (none) return this.set({ phase: "none", message: none, lastChecked: Date.now(), next: undefined });
    this.set({ phase: "error", message: plainError(e, [this.token]), percent: undefined });
  }
  private schedule(ms: number) {
    this.stop();
    if (ms < 0 || !this.view.auto || this.view.phase === "unsupported") return;
    this.timer = setTimeout(async () => {
      await this.check();
      // Still on: the person may have switched it off during the check.
      if (this.view.auto) await this.download();
    }, ms);
    this.timer.unref?.();
  }
  private set(patch: Partial<UpdateView>) {
    this.view = { ...this.view, ...patch };
    this.options.emit(this.state());
  }
  /** null when nothing was saved yet. An unreadable file never turns automatic updates on. */
  private async read(): Promise<Settings | null> {
    try {
      const s = JSON.parse(await fs.readFile(this.options.settingsFile, "utf8"));
      if (typeof s.auto !== "boolean") throw new Error("No automatic updates setting");
      const text = (v: unknown) => (typeof v === "string" ? v : undefined);
      return {
        auto: s.auto, lastChecked: Number.isFinite(s.lastChecked) ? s.lastChecked : null,
        version: text(s.version), later: text(s.later), seen: text(s.seen), starred: s.starred === true,
        starAskedAt: Number.isFinite(s.starAskedAt) ? s.starAskedAt : undefined,
      };
    } catch (e: any) {
      this.damaged = e?.code !== "ENOENT";
      return null;
    }
  }
  /** One write at a time: a closed card and a finished check can land together. */
  private write() {
    return (this.writing = this.writing.catch(() => {}).then(() => this.writeNow()));
  }
  private async writeNow() {
    if (this.damaged) return;
    Object.assign(this.saved, { auto: this.view.auto, lastChecked: this.view.lastChecked });
    const tmp = `${this.options.settingsFile}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(this.options.settingsFile), { recursive: true });
    await fs.writeFile(tmp, JSON.stringify(this.saved));
    await moveFile(tmp, this.options.settingsFile);
  }
}

/** True when a is a newer x.y.z than b (pre-release tags are never offered). */
export function newerVersion(a: string, b: string): boolean {
  const p = (v: string) => v.replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
