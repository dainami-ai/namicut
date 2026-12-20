import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { css, dashboard, form, page, type Link, type Device } from "./dashboard";

export const random = () => randomBytes(32).toString("base64url");
export const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
export type User = { id: string; email: string };
export type Provider = {
  authorize(state: string, challenge: string): string;
  exchange(code: string, verifier: string): Promise<User>;
};
type Browser = { user?: User; link?: Link; state?: string; verifier?: string };
const minute = 60000;
const pattern = /^[\w-]{43}$/;
const invalid = () => page("Connection expired", '<p>Start again from NamiCut.</p><a href="/">Return to account</a>');

async function body(req: IncomingMessage) {
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 4096) throw Error();
  }
  return new URLSearchParams(data);
}

export function accountServer(db: DatabaseSync, publicOrigin?: string, provider?: Provider) {
  if (publicOrigin && (!provider || !/^https:\/\/[a-z0-9.-]+$/.test(publicOrigin))) throw Error("Configure HTTPS and a provider");
  const preview = !publicOrigin;
  const cookie = preview ? "nc_preview" : "__Host-namicut";
  const styles = readFileSync("apps/desktop/renderer/tokens.css", "utf8") + css;
  const mark = readFileSync("build/brand-mark.svg", "utf8");
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    key TEXT PRIMARY KEY, kind TEXT, owner TEXT, data TEXT, expiry INTEGER);
    CREATE INDEX IF NOT EXISTS byOwner ON sessions(owner,kind);
    CREATE INDEX IF NOT EXISTS byExpiry ON sessions(expiry);`);
  function put(kind: string, data: unknown, ttl: number, owner = "") {
    const token = random();
    db.prepare("INSERT INTO sessions VALUES (?,?,?,?,?)").run(hash(token), kind, owner, JSON.stringify(data), Date.now() + ttl);
    return token;
  }
  function get<T>(kind: string, token: string): T | undefined {
    const row = db.prepare("SELECT data FROM sessions WHERE key=? AND kind=? AND expiry>?").get(hash(token), kind, Date.now());
    if (row) return JSON.parse(String(row.data));
  }
  function drop(kind: string, token: string) {
    return db.prepare("DELETE FROM sessions WHERE key=? AND kind=?").run(hash(token), kind).changes;
  }
  const server = createServer({requestTimeout: 15000, headersTimeout: 10000}, async (req, res) => {
    const addr = server.address();
    if (!addr || typeof addr === "string") return res.end();
    const origin = publicOrigin || "http://127.0.0.1:" + addr.port;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const send = (status: number, data: string, type = "text/html") => {
      res.writeHead(status, { "Content-Type": type + "; charset=utf-8" });
      res.end(data);
    };
    const json = (status: number, data: unknown) => send(status, JSON.stringify(data), "application/json");
    const redirect = (location: string) => { res.writeHead(303, { Location: location }); res.end(); };
    try {
      if (req.headers.host !== new URL(origin).host || !req.url?.startsWith("/")) return send(400, "");
      const url = new URL(req.url, origin), path = url.pathname, q = url.searchParams;
      const post = req.method === "POST";
      if (url.origin !== origin || (!post && req.method !== "GET")) return send(400, "");
      db.prepare("DELETE FROM sessions WHERE expiry<=?").run(Date.now());
      if (path === "/account.css") return send(200, styles, "text/css");
      if (path === "/mark.svg") return send(200, mark, "image/svg+xml");

      if (path.startsWith("/v1/")) {
        if (req.headers.origin) return json(403, {});
        if (post && path === "/v1/token") {
          const input = await body(req);
          const code = input.get("code") || "", verifier = input.get("verifier") || "";
          const grant = get<{user: User; link: Link}>("code", code);
          if (!grant || !pattern.test(verifier) || grant.link.challenge !== hash(verifier)) return json(401, {});
          drop("code", code);
          const device: Device = {id: random(), linked: Date.now(), platform: grant.link.platform};
          const token = put("device", {device, email: grant.user.email}, 30 * 1440 * minute, grant.user.id);
          return json(200, {token, email: grant.user.email});
        }
        const token = req.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1] || "";
        const device = get<{email: string}>("device", token);
        if (!device) return json(401, {});
        if (!post && path === "/v1/me") return json(200, {email: device.email});
        if (post && path === "/v1/logout") { drop("device", token); return json(200, {}); }
        return json(404, {});
      }

      if (post && req.headers.origin !== origin) return send(403, "");
      const sid = req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(cookie + "="))?.slice(cookie.length + 1) || "";
      // Finish reading before consuming the one-use browser session. Two pending
      // POST bodies must never both authorize the same request.
      const value = post ? (await body(req)).get("value") || "" : "";
      const session = get<Browser>("browser", sid) || {};
      function rotate(next: Browser) {
        drop("browser", sid);
        const ttl = next.state || !next.user ? 10 * minute : 1440 * minute;
        const id = put("browser", next, ttl);
        res.setHeader("Set-Cookie", `${cookie}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl / 1000}${preview ? "" : "; Secure"}`);
      }
      const {user} = session;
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
        if (preview && post && path === "/preview" && ["studio", "guest"].includes(value)) {
          rotate({link, user: {id: value, email: value + "@example.test"}});
          return redirect("/");
        }
        if (provider && post && path === "/login") {
          const state = random(), verifier = random();
          rotate({link, state, verifier});
          return redirect(provider.authorize(state, hash(verifier)));
        }
        if (provider && !post && path === "/callback" && session.verifier && session.state &&
            session.state === q.get("state") && q.get("code") && drop("browser", sid)) {
          const verified = await provider.exchange(q.get("code")!, session.verifier);
          rotate({link, user: verified});
          return redirect("/");
        }
        if (post || path !== "/") return send(400, invalid());
        return send(200, page("Sign in to NamiCut", preview
          ? '<p>Local preview · Choose a test account</p><div class="actions">' + form("/preview", "Studio", "studio", true) + form("/preview", "Guest", "guest") + "</div>"
          : form("/login", "Continue with Google or email", "", true)));
      }
      if (link && post && value === link.state && ["/allow", "/deny"].includes(path)) {
        rotate({user});
        const result = new URLSearchParams({state: link.state});
        if (path === "/allow") result.set("code", put("code", {user, link}, minute));
        else result.set("error", "cancelled");
        return redirect(`http://127.0.0.1:${Number(link.port)}/callback?${result}`);
      }
      if (post && path === "/revoke") {
        db.prepare("DELETE FROM sessions WHERE kind='device' AND owner=? AND json_extract(data,'$.device.id')=?").run(user.id, value);
        return redirect("/");
      }
      if (post || path !== "/") return send(400, invalid());
      const devices = db.prepare("SELECT data FROM sessions WHERE owner=? AND kind='device' ORDER BY expiry DESC")
        .all(user.id).map(row => JSON.parse(String(row.data)).device);
      return send(200, dashboard(user.email, devices, link));
    } catch {
      send(400, page("Couldn’t sign in", '<a href="/">Try again</a>'));
    }
  });
  return server;
}
