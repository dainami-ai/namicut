import { createHash, randomBytes } from "node:crypto";
import { InvalidGrant } from "./provider";
import { dashboard, form, page, emailForm, signIn, type Link, type Device } from "./dashboard";

declare const __NAMI_WORKER__: boolean;
export type SQL = (query: string, ...params: (string | number)[]) => Record<string, unknown>[];
export type SendCode = (email: string, code: string) => Promise<void>;
export type Options = {origin: string; styles: string; mark: string; preview?: boolean; trialEmailHash?: string; provider?: Provider; sendCode?: SendCode};
export const random = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
export type User = { id: string; email: string };
export type Provider = {
  label?: string;
  authorize(state: string, challenge: string): string;
  exchange(code: string, verifier: string): Promise<User>;
};
type Browser = { user?: User; link?: Link; state?: string; verifier?: string; otp?: {email: string; digest: string; tries: number; expires: number; salt: string} };
const minute = 60000;
const pattern = /^[\w-]{43}$/;
const invalid = () => page("Connection expired", '<p>Start again from NamiCut.</p><a href="/">Return to account</a>');

export function routes(sql: SQL, options: Options) {
  const {origin, provider, sendCode, styles, mark} = options;
  const allowed = (email: string) => options.trialEmailHash === undefined || hash(email.toLowerCase()) === options.trialEmailHash;
  const preview = typeof __NAMI_WORKER__ === "undefined" && options.preview;
  if (preview ? !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) : !/^https:\/\/[a-z0-9.-]+$/.test(origin)) throw Error("Invalid account origin");
  const cookie = preview ? "nc_preview" : "__Host-namicut";
  sql("CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, kind TEXT, owner TEXT, data TEXT, expiry INTEGER)");
  sql("CREATE INDEX IF NOT EXISTS byOwner ON sessions(owner,kind)");
  sql("CREATE INDEX IF NOT EXISTS byExpiry ON sessions(expiry)");
  function limit(key: string, ttl: number, max: number) {
    const bucket = hash(key);
    const row = sql("SELECT count(*) AS total FROM sessions WHERE kind='limit' AND owner=?", bucket)[0];
    if (Number(row.total) >= max) return false;
    put("limit", {}, ttl, bucket);
    return true;
  }
  function put(kind: string, data: unknown, ttl: number, owner = "") {
    const token = random();
    sql("INSERT INTO sessions VALUES (?,?,?,?,?)", hash(token), kind, owner, JSON.stringify(data), Date.now() + ttl);
    return token;
  }
  function lookup(kind: string, token: string) {
    return sql("SELECT data, owner FROM sessions WHERE key=? AND kind=? AND expiry>?", hash(token), kind, Date.now())[0];
  }
  function get<T>(kind: string, token: string): T | undefined {
    const row = lookup(kind, token);
    if (row) return JSON.parse(String(row.data));
  }
  function drop(kind: string, token: string) {
    return sql("DELETE FROM sessions WHERE key=? AND kind=? RETURNING key", hash(token), kind).length;
  }
  return async (request: Request, client: string): Promise<Response> => {
    const headers = new Headers({
      "Cache-Control": "no-store", "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    });
    const send = (status: number, data: string, type = "text/html") => {
      headers.set("Content-Type", type + "; charset=utf-8");
      return new Response(data, {status, headers});
    };
    const restricted = () => send(403, page("Private preview", '<p>Use the invited account to sign in.</p><a href="/">Try again</a>'));
    const json = (status: number, data: unknown) => send(status, JSON.stringify(data), "application/json");
    const redirect = (location: string) => { headers.set("Location", location); return new Response(null, {status: 303, headers}); };
    try {
      const url = new URL(request.url), path = url.pathname, q = url.searchParams;
      const post = request.method === "POST";
      if (url.origin !== origin || (!post && request.method !== "GET")) return send(400, "");
      if (path === "/account.css") return send(200, styles, "text/css");
      if (path === "/mark.svg") return send(200, mark, "image/svg+xml");
      const input = post ? await readForm(request) : new URLSearchParams();
      sql("DELETE FROM sessions WHERE expiry<=?", Date.now());
      if (path === "/connect" || post && ["/login", "/logout", "/email", "/verify"].includes(path)) {
        if (!limit("access:" + client, minute, 30)) return send(429, page("Please try again in a minute", ""));
      }

      if (path.startsWith("/v1/")) {
        if (request.headers.get("Origin")) return json(403, {});
        if (post && path === "/v1/token") {
          const code = input.get("code") || "", verifier = input.get("verifier") || "";
          const grant = get<{user: User; link: Link}>("code", code);
          if (!grant || !allowed(grant.user.email) || !pattern.test(verifier) || grant.link.challenge !== hash(verifier)) return json(401, {});
          drop("code", code);
          const device: Device = {id: random(), linked: Date.now(), platform: grant.link.platform};
          const token = put("device", {device, email: grant.user.email}, 30 * 1440 * minute, grant.user.id);
          return json(200, {token, email: grant.user.email, profileKey: hash("profile:" + grant.user.id)});
        }
        const token = request.headers.get("Authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1] || "";
        const row = lookup("device", token);
        const device = row && JSON.parse(String(row.data));
        if (!device || !allowed(device.email)) return json(401, {});
        if (!post && path === "/v1/me") return json(200, {email: device.email, profileKey: hash("profile:" + row.owner)});
        if (post && path === "/v1/logout") { drop("device", token); return json(200, {}); }
        return json(404, {});
      }

      if (post && request.headers.get("Origin") !== origin) return send(403, "");
      const sid = request.headers.get("Cookie")?.split(/;\s*/).find(v => v.startsWith(cookie + "="))?.slice(cookie.length + 1) || "";
      // Finish reading before consuming the one-use browser session. Two pending
      // POST bodies must never both authorize the same request.
      const value = input.get("value") || "";
      const session = get<Browser>("browser", sid) || {};
      function rotate(next: Browser) {
        drop("browser", sid);
        const ttl = next.state || !next.user ? 10 * minute : 1440 * minute;
        const id = put("browser", next, ttl);
        headers.set("Set-Cookie", `${cookie}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl / 1000}${preview ? "" : "; Secure"}`);
      }
      const user = session.user && allowed(session.user.email) ? session.user : undefined;
      const link = session.link && session.link.expires > Date.now() ? session.link : undefined;
      if (!post && path === "/connect") {
        const port = q.get("port") || "", platform = q.get("platform") || "";
        const state = q.get("state") || "", challenge = q.get("challenge") || "";
        if (!pattern.test(state) || !pattern.test(challenge) || !/^\d{4,5}$/.test(port) ||
            Number(port) < 1024 || Number(port) > 65535 || !["Mac","Windows","Linux"].includes(platform)) return send(400, invalid());
        rotate({user, link: {port, platform, state, challenge, expires: Date.now() + 3 * minute}});
        return redirect("/");
      }
      if (post && path === "/logout") { rotate({link}); return redirect("/"); }
      if (!user) {
        if (typeof __NAMI_WORKER__ === "undefined" && preview && post && path === "/preview" && ["studio", "guest"].includes(value)) {
          rotate({link, user: {id: value, email: value + "@example.test"}});
          return redirect("/");
        }
        if (sendCode && post && path === "/email") {
          const email = value.trim().toLowerCase();
          if (email.length > 254 || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))
            return send(400, page("Enter a valid email", emailForm(false)));
          if (!allowed(email)) return restricted();
          if (!limit("mail-ip:" + client, 10 * minute, 5) || !limit("mail-address:" + email, 10 * minute, 3) ||
              !limit("mail-global", 60 * minute, 50)) return send(429, page("Too many requests", "<p>Try again later.</p>"));
          const salt = random(), code = randomBytes(4).readUInt32BE().toString().padStart(10, "0").slice(-8);
          if (sid) drop("browser", sid);
          await sendCode(email, code);
          rotate({link, otp: {email, salt, digest: hash(salt + code), tries: 5, expires: Date.now() + 10 * minute}});
          return redirect("/");
        }
        if (sendCode && post && path === "/verify") {
          const otp = session.otp;
          if (!otp || otp.expires <= Date.now() || !drop("browser", sid)) return send(400, invalid());
          if (!allowed(otp.email)) return restricted();
          if (hash(otp.salt + value.trim()) !== otp.digest) {
            if (--otp.tries <= 0) return send(400, invalid());
            rotate({link, otp});
            return send(400, page("Incorrect code", emailForm(true)));
          }
          rotate({link, user: {id: "email/" + otp.email, email: otp.email}});
          return redirect("/");
        }
        if (provider && post && path === "/login") {
          const state = random(), verifier = random();
          rotate({link, state, verifier});
          return redirect(provider.authorize(state, hash(verifier)));
        }
        if (provider && !post && path === "/callback" && session.verifier && session.state &&
            session.state === q.get("state") && q.get("code") && drop("browser", sid)) {
          let verified: User;
          try {
            verified = await provider.exchange(q.get("code")!, session.verifier);
          } catch (error) {
            // Retain only the original, time-limited desktop request. A retry needs fresh OAuth state.
            rotate({link});
            const expired = error instanceof InvalidGrant;
            const help = link ? "Try again to finish connecting this computer." :
              "Try again here, or start from Settings in NamiCut to connect your desktop.";
            return send(expired ? 400 : 502, page(expired ? "Sign-in request expired" : "Couldn’t verify your account",
              "<p>" + help + "</p>" + signIn(provider.label || "Try again", false)));
          }
          if (!allowed(verified.email)) return restricted();
          rotate({link, user: verified});
          return redirect("/");
        }
        if (post || path !== "/") return send(400, invalid());
        if (sendCode && session.otp) return send(200, page("Check your email", emailForm(true)));
        return send(200, page("Sign in", typeof __NAMI_WORKER__ === "undefined" && preview
          ? '<p>Local preview · Choose a test account</p><div class="actions">' + form("/preview", "Studio", "studio", true) + form("/preview", "Guest", "guest") + "</div>"
          : signIn(provider ? provider.label || "Continue with Google or email" : undefined, !!sendCode)));
      }
      if (link && post && value === link.state && ["/allow", "/deny"].includes(path)) {
        rotate({user});
        const result = new URLSearchParams({state: link.state});
        if (path === "/allow") result.set("code", put("code", {user, link}, minute));
        else result.set("error", "cancelled");
        return redirect(`http://127.0.0.1:${Number(link.port)}/callback?${result}`);
      }
      if (post && path === "/revoke") {
        sql("DELETE FROM sessions WHERE kind='device' AND owner=? AND json_extract(data,'$.device.id')=?", user.id, value);
        return redirect("/");
      }
      if (post || path !== "/") return send(400, invalid());
      const devices = sql("SELECT data FROM sessions WHERE owner=? AND kind='device' ORDER BY expiry DESC", user.id)
        .map(row => JSON.parse(String(row.data)).device);
      return send(200, dashboard(user.email, devices, link));
    } catch {
      return send(400, page("Couldn’t sign in", '<p>Start a new sign-in request from NamiCut Settings.</p><a href="/">Return to sign in</a>'));
    }
  };
}

async function readForm(request: Request) {
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let data = "", size = 0;
  while (reader) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) { void reader.cancel(); throw Error(); }
    data += decoder.decode(value, {stream: true});
  }
  return new URLSearchParams(data + decoder.decode());
}
