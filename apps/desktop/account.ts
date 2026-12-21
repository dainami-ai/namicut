import { createHash, randomBytes } from "node:crypto";
import { page } from "../accounts/dashboard";
import { createServer } from "node:http";
import { readFileSync, rmSync, writeFileSync, renameSync } from "node:fs";

export type AccountView = {
  enabled: boolean;
  email?: string;
  profileKey?: string;
  pending?: string;
  message?: string;
  offline?: boolean;
  temporary?: boolean;
};
type Credential = { token: string; email: string; profileKey?: string };
type Vault = {
  available(): boolean;
  seal(value: string): Buffer;
  open(data: Buffer): string;
};
type Options = {
  origin: string;
  file: string;
  vault: Vault;
  open(url: string): Promise<void>;
  changed(view: AccountView): void;
  timeout?: number;
};
const random = () => randomBytes(32).toString("base64url");
const validKey = (key: unknown): key is string => typeof key === "string" && /^[\w-]{43}$/.test(key);
const valid = (c: Credential) => (c?.profileKey === undefined || validKey(c.profileKey)) && typeof c?.email === "string" && !!c.email && /^[\w-]{43}$/.test(c.token);

export class DesktopAccount {
  private credential?: Credential;
  private loaded = false;
  private stop?: () => void;
  private view: AccountView;

  constructor(private options: Options) {
    this.view = { enabled: !!options.origin };
  }

  private set(next: Omit<AccountView, "enabled">) {
    this.view = { enabled: true, ...next };
    this.options.changed(this.view);
    return this.view;
  }

  private restore() {
    if (this.loaded || !this.options.origin) return;
    this.loaded = true;
    try {
      const data = readFileSync(this.options.file);
      const saved = JSON.parse(this.options.vault.open(data));
      if (saved.origin === this.options.origin && valid(saved)) {
        this.credential = {email: saved.email, token: saved.token, profileKey: saved.profileKey};
        this.set({email: saved.email, profileKey: saved.profileKey});
      }
    } catch (e: any) {
      if (e.code !== "ENOENT") this.set({message: "Couldn’t restore your account. Sign in again."});
    }
  }

  private save(c: Credential) {
    this.credential = c;
    const {file, vault, origin} = this.options;
    const temp = file + ".tmp";
    try {
      if (!vault.available()) throw Error();
      writeFileSync(temp, vault.seal(JSON.stringify({...c, origin})), {mode: 0o600});
      renameSync(temp, file);
      this.set({email: c.email, profileKey: c.profileKey});
    } catch {
      try { rmSync(temp, {force: true}); } catch {}
      this.set({email: c.email, profileKey: c.profileKey, temporary: true});
    }
  }

  private request(path: string, init: RequestInit) {
    return fetch(this.options.origin + "/v1/" + path, {
      ...init, redirect: "error", signal: AbortSignal.timeout(8000),
    });
  }

  async refresh() {
    this.restore();
    const c = this.credential;
    if (!c) return this.view;
    try {
      const result = await this.request("me", {headers: {Authorization: "Bearer " + c.token}});
      if (this.credential !== c) return this.view;
      if (result.status === 401) return this.clear("Session ended. Sign in again.");
      if (!result.ok) throw Error();
      // Older previews saved just an email and token. Upgrade on the first successful refresh.
      const {profileKey} = await result.json();
      if (this.credential !== c) return this.view;
      if (validKey(profileKey) && c.profileKey !== profileKey) {
        this.save({...c, profileKey});
        return this.view;
      }
      return this.set({email: c.email, profileKey: c.profileKey, temporary: this.view.temporary});
    } catch {
      if (this.credential !== c) return this.view;
      return this.set({...this.view, offline: true, message: "Can’t reach your account."});
    }
  }

  private clear(message?: string) {
    this.credential = undefined;
    try { rmSync(this.options.file, {force: true}); }
    catch { message = "Couldn’t remove saved sign-in. Disconnect this device in the browser."; }
    return this.set({message});
  }

  signOut() {
    this.restore();
    const c = this.credential;
    if (!c) return this.view;
    const signedOut = this.clear();
    void this.request("logout", {method: "POST", headers: {Authorization: "Bearer " + c.token}})
      .then(r => { if (!r.ok && r.status !== 401) throw Error(); })
      .catch(() => {
        if (this.view === signedOut) this.set({message: "Signed out locally. Disconnect this device in the browser."});
      });
    return this.view;
  }

  cancel() {
    this.stop?.();
    return this.view;
  }

  async manage() {
    if (!this.options.origin) return;
    await this.options.open(this.options.origin + "/");
  }

  start() {
    this.restore();
    if (!this.options.origin || this.stop || this.credential) return this.view;
    const assets = this.options.origin;
    const state = random(), verifier = random();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const platform = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "Mac" : "Linux";
    let consumed = false;
    const server = createServer({headersTimeout: 5000}, async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      const addr = server.address();
      const expected = addr && typeof addr !== "string" && "127.0.0.1:" + addr.port;
      const url = URL.parse(req.url || "/", "http://127.0.0.1");
      if (!url || req.method !== "GET" || consumed || req.headers.host !== expected ||
          url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
        res.writeHead(400).end("Invalid sign-in request.");
        return;
      }
      consumed = true;
      const complete = (title: string, message: string) => {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Content-Security-Policy", `default-src 'none'; style-src ${assets}; img-src ${assets}; frame-ancestors 'none'; base-uri 'none'`);
        res.end(page(title, `<p>${message}</p>`, {assets}));
      };
      const code = url.searchParams.get("code");
      if (!code) {
        complete("Sign-in cancelled", "You can return to NamiCut.");
        finish();
        return;
      }
      try {
        const result = await this.request("token", {method: "POST", body: new URLSearchParams({code, verifier})});
        if (!result.ok) throw Error();
        const c: Credential = await result.json();
        if (!valid(c)) throw Error();
        if (this.stop !== cancel) {
          void this.request("logout", {method: "POST", headers: {Authorization: "Bearer " + c.token}}).catch(() => {});
          complete("Sign-in cancelled", "You can return to NamiCut.");
          return;
        }
        complete("Device connected", "Close this tab and return to NamiCut to start editing.");
        close();
        this.save(c);
      } catch {
        complete("Couldn’t connect", "Open Settings in NamiCut and sign in again.");
        finish("Couldn’t connect. Try signing in again.");
      }
    });
    const close = () => {
      clearTimeout(timer);
      this.stop = undefined;
      server.close();
    };
    const finish = (message?: string) => {
      if (this.stop !== cancel) return;
      close();
      this.set({message});
    };
    const cancel = () => finish();
    const timer = setTimeout(() => finish("Sign-in expired. Try again."), this.options.timeout ?? 180000);
    this.stop = cancel;
    const failed = () => finish("Couldn’t open sign-in. Try again.");
    server.once("error", failed);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (this.stop !== cancel) { server.close(); return; }
      if (!addr || typeof addr === "string") return failed();
      const query = new URLSearchParams({platform, challenge, state, port: String(addr.port)});
      void this.options.open(this.options.origin + "/connect?" + query).catch(failed);
    });
    return this.set({pending: challenge.slice(0, 6)});
  }
}
