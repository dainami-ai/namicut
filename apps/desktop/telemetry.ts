import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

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

  private readConsent(): Consent | undefined {
    try {
      const { id, day } = JSON.parse(readFileSync(this.options.file, "utf8"));
      if (typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
        && typeof day === "string" && (!day || /^\d{4}-\d{2}-\d{2}$/.test(day)))
        return { id, day };
    } catch { /* Missing or unreadable preferences default to off. */ }
  }

  get enabled() { return !!this.consent; }

  private save(value: Consent) {
    const { file } = this.options;
    const tmp = file + "." + randomUUID();
    try {
      writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  setEnabled(enabled: boolean) {
    if (!enabled) {
      this.pending?.abort();
      this.pending = undefined;
      this.retryAt = 0;
      rmSync(this.options.file, { force: true });
      this.consent = undefined;
    } else if (!this.consent) {
      const consent = { id: randomUUID(), day: "" };
      this.save(consent);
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
    // A second Mac instance may have disabled reporting or reported already.
    const saved = this.readConsent();
    if (saved?.id !== consent.id) {
      this.consent = undefined;
      return;
    }
    if (saved.day === day) {
      consent.day = day;
      return;
    }
    const request = this.pending = new AbortController();
    const timeout = setTimeout(() => request.abort(), 8000);
    try {
      const response = await send("https://dainami.ai/api/ping", {
        method: "POST", redirect: "error", credentials: "omit", signal: request.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product: "namicut", id: consent.id, version, arch,
          os: platform === "darwin" ? "mac" : "windows",
          first: !consent.day, agent_connected: connected(),
        }),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error("Report declined");
      if (this.consent === consent && !request.signal.aborted && this.readConsent()?.id === consent.id) {
        consent.day = day;
        this.save(consent);
      }
    } catch {
      if (this.consent === consent) this.retryAt = now() + 5 * 60_000;
    } finally {
      clearTimeout(timeout);
      if (this.pending === request) this.pending = undefined;
    }
  }
}
