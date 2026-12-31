import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";

type Preference = { id: string; day: string; startAfter?: number };
type Options = {
  file: string;
  version: string;
  platform: string;
  arch: string;
  connected: () => boolean;
  send: typeof fetch | null;
  now?: () => number;
};

export class UsageReporting {
  private preference?: Preference;
  private pending?: AbortController;
  private retryAt = 0;

  constructor(private options: Options) {
    this.preference = this.readPreference();
  }

  private readPreference(source: string | number = this.options.file): Preference | undefined {
    try {
      const { id, day, startAfter, enabled } = JSON.parse(readFileSync(source, "utf8"));
      if (enabled === undefined && (startAfter === undefined || (Number.isSafeInteger(startAfter) && startAfter > 0))
        && typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
        && typeof day === "string" && (!day || /^\d{4}-\d{2}-\d{2}$/.test(day)))
        return { id, day, startAfter };
    } catch { /* Missing or unreadable preferences never send. */ }
  }

  private get supported() {
    return this.options.platform === "darwin" || this.options.platform === "win32";
  }

  // Only a real desktop launch starts the one-day window to turn reporting off.
  async start() {
    const { file, send, now = Date.now } = this.options;
    if (!send || !this.supported) return;
    if (!existsSync(file)) {
      const preference = { id: randomUUID(), day: "", startAfter: now() + 86_400_000 };
      try {
        // Never replace a choice made by another instance during startup.
        writeFileSync(file, JSON.stringify(preference), { mode: 0o600, flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") return;
      }
    }
    if (this.enabled) await this.active();
  }

  get enabled() {
    const saved = this.readPreference();
    if (this.preference?.id !== saved?.id) {
      this.pending?.abort();
      this.retryAt = 0;
    }
    this.preference = saved;
    return !!saved || !existsSync(this.options.file);
  }

  private save(value: Preference | { enabled: false }) {
    const { file } = this.options;
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  // Update only the file we opened. A concurrent unlink or replacement can
  // never be undone by a late response, even between the ID check and write.
  private recordDay(id: string, day: string) {
    const fd = openSync(this.options.file, "r+");
    try {
      const saved = this.readPreference(fd);
      if (saved?.id !== id || saved.day >= day) return;
      // The day goes from empty to YYYY-MM-DD, then stays the same length.
      writeSync(fd, JSON.stringify({ ...saved, day }), 0, "utf8");
      if (this.preference?.id === id) this.preference.day = day;
    } finally {
      closeSync(fd);
    }
  }

  setEnabled(enabled: boolean) {
    if (!enabled) {
      this.pending?.abort();
      this.pending = undefined;
      this.retryAt = 0;
      this.save({ enabled: false });
      this.preference = undefined;
    } else if (!this.enabled || !this.preference) {
      const preference = { id: randomUUID(), day: "" };
      this.save(preference);
      this.preference = preference;
      void this.active();
    }
    return this.enabled;
  }

  // Retry on a later interaction. An idle window never generates daily activity.
  async active() {
    const preference = this.preference;
    const { send, version, platform, arch, connected, now = Date.now } = this.options;
    if (!preference || !send || this.pending || !this.supported) return;
    const time = now();
    if (time < this.retryAt || time < (preference.startAfter ?? 0)) return;
    const day = new Date(time).toISOString().slice(0, 10);
    if (preference.day === day) return;
    // Claim the send across instances. Reclaim a crashed sender's marker
    // well after the request timeout. No identifier is stored in this file.
    const marker = this.options.file + ".sending";
    try {
      writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
    } catch {
      try {
        if (Date.now() - statSync(marker).mtimeMs > 60_000) rmSync(marker);
      } catch { /* Another instance may already have finished. */ }
      this.retryAt = time + 1000;
      return;
    }
    const request = this.pending = new AbortController();
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const saved = this.readPreference();
      if (saved?.id !== preference.id || saved.day === day) {
        this.preference = saved;
        return;
      }
      const response = await send("https://dainami.ai/api/ping", {
        method: "POST", redirect: "error", credentials: "omit", signal: request.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product: "namicut", id: preference.id, version, arch,
          os: platform === "darwin" ? "mac" : "windows",
          first: !saved.day, agent_connected: connected(),
        }),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error("Report declined");
      if (!request.signal.aborted) this.recordDay(preference.id, day);
    } catch {
      if (this.preference?.id === preference.id) this.retryAt = now() + 5 * 60_000;
    } finally {
      clearTimeout(timeout);
      try { rmSync(marker, { force: true }); } catch { /* Recovered on later activity. */ }
      if (this.pending === request) this.pending = undefined;
    }
  }
}
