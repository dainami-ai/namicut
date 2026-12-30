import { randomUUID } from "node:crypto";
import { closeSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";

type Consent = { id: string; day: string };
type Options = {
  file: string;
  version: string;
  platform: string;
  arch: string;
  connected: () => boolean;
  send: typeof fetch | null;
  now?: () => number;
};

// The presence of a valid local preference is the opt-in. Never expose the ID over IPC.
export class UsageReporting {
  private consent?: Consent;
  private pending?: AbortController;
  private retryAt = 0;

  constructor(private options: Options) {
    this.consent = this.readConsent();
  }

  private readConsent(source: string | number = this.options.file): Consent | undefined {
    try {
      const { id, day } = JSON.parse(readFileSync(source, "utf8"));
      if (typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
        && typeof day === "string" && (!day || /^\d{4}-\d{2}-\d{2}$/.test(day)))
        return { id, day };
    } catch { /* Missing or unreadable preferences default to off. */ }
  }

  get enabled() {
    const saved = this.readConsent();
    if (this.consent?.id !== saved?.id) {
      this.pending?.abort();
      this.retryAt = 0;
    }
    this.consent = saved;
    return !!saved;
  }

  private optIn(value: Consent) {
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
      const saved = this.readConsent(fd);
      if (saved?.id !== id || saved.day >= day) return;
      // The day goes from empty to YYYY-MM-DD, then stays the same length.
      writeSync(fd, JSON.stringify({ id, day }), 0, "utf8");
      if (this.consent?.id === id) this.consent.day = day;
    } finally {
      closeSync(fd);
    }
  }

  setEnabled(enabled: boolean) {
    if (!enabled) {
      this.pending?.abort();
      this.pending = undefined;
      this.retryAt = 0;
      rmSync(this.options.file, { force: true });
      this.consent = undefined;
    } else if (!this.enabled) {
      const consent = { id: randomUUID(), day: "" };
      this.optIn(consent);
      this.consent = consent;
      void this.active();
    }
    return this.enabled;
  }

  // Retry on a later interaction. An idle window never generates daily activity.
  async active() {
    const consent = this.consent;
    const { send, version, platform, arch, connected, now = Date.now } = this.options;
    if (!consent || !send || this.pending || (platform !== "darwin" && platform !== "win32")) return;
    const time = now();
    if (time < this.retryAt) return;
    const day = new Date(time).toISOString().slice(0, 10);
    if (consent.day === day) return;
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
      const saved = this.readConsent();
      if (saved?.id !== consent.id || saved.day === day) {
        this.consent = saved;
        return;
      }
      const response = await send("https://dainami.ai/api/ping", {
        method: "POST", redirect: "error", credentials: "omit", signal: request.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product: "namicut", id: consent.id, version, arch,
          os: platform === "darwin" ? "mac" : "windows",
          first: !saved.day, agent_connected: connected(),
        }),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error("Report declined");
      if (!request.signal.aborted) this.recordDay(consent.id, day);
    } catch {
      if (this.consent?.id === consent.id) this.retryAt = now() + 5 * 60_000;
    } finally {
      clearTimeout(timeout);
      try { rmSync(marker, { force: true }); } catch { /* Recovered on later activity. */ }
      if (this.pending === request) this.pending = undefined;
    }
  }
}
