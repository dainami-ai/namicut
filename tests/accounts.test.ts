import { suggestedName } from "../apps/accounts/identity";
import { dashboard } from "../apps/accounts/dashboard";
import { routes } from "../apps/accounts/routes";
import { hostedLogin, mailSender } from "../apps/accounts/provider";
import { request } from "node:http";
import test, {type TestContext} from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { accountServer, random, hash } from "../apps/accounts/service";
import { DesktopAccount, type AccountView } from "../apps/desktop/account";

async function fixture(t: TestContext) {
  const db = new DatabaseSync(":memory:");
  const server = accountServer(db);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const origin = "http://127.0.0.1:" + addr.port;
  const dir = await mkdtemp(path.join(os.tmpdir(), "account-test-"));
  t.after(async () => {
    server.close();
    db.close();
    await rm(dir, {recursive: true, force: true});
  });
  function browser() {
    let cookie = "";
    return async (route: string, value?: string, from = origin) => {
      const response = await fetch(new URL(route, origin), {redirect: "manual",
        headers: value === undefined ? {cookie} : {cookie, origin: from},
        ...(value === undefined ? {} : {method: "POST", body: new URLSearchParams({value})})});
      cookie = response.headers.get("set-cookie")?.split(";")[0] || cookie;
      return response;
    };
  }
  return {origin, db, server, browser, file: path.join(dir, "account.bin")};
}

test("accounts: browser confirmation, one-time desktop handoff, resume, per-owner revoke and offline logout", async t => {
  const {origin, browser, file, server} = await fixture(t);
  const studio = browser(), guest = browser();
  let current: AccountView = {enabled: false};
  let stored = "";
  const options = {
    origin, file,
    vault: {available: () => true, seal: (s: string) => {stored = s; return Buffer.from("sealed");}, open: () => stored},
    changed: (v: AccountView) => { current = v; },
  };
  async function link() {
    let ready!: (url: string) => void;
    const opened = new Promise<string>(resolve => { ready = resolve; });
    const desktop = new DesktopAccount({...options, open: async url => ready(url)});
    t.after(() => { desktop.cancel(); });
    const {pending} = desktop.start();
    const url = new URL(await opened);
    assert.equal(url.searchParams.get("challenge")!.slice(0, 6), pending);
    await studio(url.href);
    if (!stored) await studio("/preview", "studio");
    const state = url.searchParams.get("state")!;
    assert.equal((await studio("/allow", state, "https://other.example")).status, 403);
    const allow = await studio("/allow", state);
    const callback = new URL(allow.headers.get("location")!);
    assert.equal((await studio("/allow", state)).status, 400);
    const wrong = new URL(callback);
    wrong.searchParams.set("state", "wrong");
    assert.equal((await fetch(wrong)).status, 400);
    const done = await fetch(callback);
    assert.equal(done.status, 200);
    assert.equal(done.headers.get("referrer-policy"), "no-referrer");
    const html = await done.text();
    assert.match(html, /Device connected/);
    assert.ok(html.includes(origin + "/account.css"));
    assert.ok(!html.includes(callback.searchParams.get("code")!));
    assert.equal(current.email, "studio@example.test");
    assert(!JSON.stringify(current).includes(JSON.parse(stored).token));
    assert.equal(await readFile(file, "utf8"), "sealed");
    return desktop;
  }
  await link();
  const {profileKey, ...legacy} = JSON.parse(stored);
  assert.ok(profileKey && profileKey !== legacy.token);
  stored = JSON.stringify(legacy);
  const resumed = new DesktopAccount({...options, open: async () => {}});
  assert.equal((await resumed.refresh()).email, "studio@example.test");
  assert.equal(JSON.parse(stored).profileKey, profileKey);
  const list = await (await studio("/")).text();
  const device = list.match(/action="\/revoke"><button name="value" value="([\w-]+)"/)![1];
  await guest("/preview", "guest");
  assert(!(await (await guest("/")).text()).includes(device));
  await guest("/revoke", device);
  assert.equal((await resumed.refresh()).email, "studio@example.test");
  await studio("/revoke", device);
  assert.equal((await resumed.refresh()).email, undefined);
  await assert.rejects(readFile(file), {code: "ENOENT"});
  const offline = await link();
  server.close();
  server.closeAllConnections();
  assert.equal((await offline.refresh()).offline, true);
  assert.equal(offline.signOut().email, undefined);
  await assert.rejects(readFile(file), {code: "ENOENT"});
});

test("accounts: wrong verifier, replay, expiry and logout", async t => {
  const {origin, browser, db} = await fixture(t);
  const visit = browser(), verifier = random(), state = random();
  await visit("/preview", "studio");
  async function grant() {
    await visit(`/connect?state=${state}&challenge=${hash(verifier)}&platform=Windows&port=53218`);
    const response = await visit("/allow", state);
    return new URL(response.headers.get("location")!).searchParams.get("code")!;
  }
  const exchange = (code: string, key: string) => fetch(origin + "/v1/token", {
    method: "POST", body: new URLSearchParams({code, verifier: key}),
  });
  const code = await grant();
  assert.equal((await exchange(code, random())).status, 401);
  const {token} = await (await exchange(code, verifier)).json();
  assert.equal((await exchange(code, verifier)).status, 401);
  const headers = {Authorization: "Bearer " + token};
  assert.equal((await fetch(origin + "/v1/logout", {method: "POST", headers})).status, 200);
  assert.equal((await fetch(origin + "/v1/me", {headers})).status, 401);
  const expired = await grant();
  db.exec("UPDATE sessions SET expiry=0 WHERE kind='code'");
  assert.equal((await exchange(expired, verifier)).status, 401);
  assert.equal((await visit("/connect?port=80")).status, 400);
  assert.throws(() => accountServer(db, "https://account.example"));
});

test("accounts: cancellation and timeout allow a new attempt without persisting preview credentials", async t => {
  const {origin, file} = await fixture(t);
  const view = await new Promise<AccountView>(resolve => {
    const desktop = new DesktopAccount({
      origin, file, timeout: 150, open: async () => {},
      vault: {available: () => false, open: () => "", seal: () => Buffer.alloc(0)},
      changed: v => { if (v.message) resolve(v); },
    });
    const first = desktop.start().pending;
    assert(first);
    assert.equal(desktop.cancel().pending, undefined);
    assert.notEqual(desktop.start().pending, first);
  });
  assert.match(view.message!, /expired/);
  await assert.rejects(readFile(file), {code: "ENOENT"});
});

test("hosted accounts: test identities stay disabled and browser authorization is bound to one session", async t => {
  const origin = "https://accounts.example.test";
  const db = new DatabaseSync(":memory:");
  let challenge = "";
  const server = accountServer(db, origin, {
    authorize(state, expected) {
      challenge = expected;
      return "https://issuer.example.test/?state=" + state;
    },
    async exchange(code, verifier) {
      assert.equal(code, "confirmed");
      assert.equal(hash(verifier), challenge);
      return {id: "hosted-user", email: "verified@example.test"};
    },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {server.close(); db.close();});
  const addr = server.address();
  assert(addr && typeof addr === "object");
  const port = addr.port;
  const visit = (path: string, cookie = "", method = "GET") =>
    new Promise<{status: number; cookie: string; location: string; text: string}>((resolve, reject) => {
      const req = request({host: "127.0.0.1", port, path, method,
        headers: {host: new URL(origin).host, origin, cookie}}, response => {
        let text = "";
        response.on("data", data => text += data);
        response.on("end", () => resolve({
          status: response.statusCode!, text, location: response.headers.location || "",
          cookie: response.headers["set-cookie"]?.[0].split(";")[0] || "",
        }));
      });
      req.on("error", reject);
      req.end(method === "POST" ? "value=studio" : "");
    });
  assert.equal((await visit("/preview", "", "POST")).status, 400);
  const login = await visit("/login", "", "POST");
  const state = new URL(login.location).searchParams.get("state");
  const route = "/callback?code=confirmed&state=" + state;
  assert.equal((await visit(route)).status, 400);
  assert.equal((await visit(route + "bad", login.cookie)).status, 400);
  const session = await visit(route, login.cookie);
  assert.match((await visit("/", session.cookie)).text, /verified@example.test/);
  assert.equal((await visit(route, login.cookie)).status, 400);
});

test("Google login: exact web callback, PKCE and verified identity without forwarding provider credentials", async () => {
  const origin = "https://app.namicut.tech";
  const issuer = "https://accounts.google.com";
  const verifier = random();
  let verified = false;
  const provider = hostedLogin({origin, issuer, client_id:"fixture", client_secret:"example"}, async (url, init) => {
    assert.equal(init?.redirect, "manual");
    if (url === "https://oauth2.googleapis.com/token") {
      const form = init!.body as URLSearchParams;
      assert.equal(form.get("redirect_uri"), origin + "/callback");
      assert.equal(form.get("code_verifier"), verifier);
      return Response.json({access_token:"fake"});
    }
    assert.equal(url, "https://openidconnect.googleapis.com/v1/userinfo");
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer fake");
    return Response.json({email:"owner@example.test", email_verified:verified, sub:"subject"});
  });
  const url = new URL(provider.authorize("first", hash(verifier)));
  assert.equal(url.origin + url.pathname, issuer + "/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("code_challenge"), hash(verifier));
  assert.equal(url.searchParams.get("scope"), "openid email");
  assert(!url.searchParams.has("client_secret"));
  await assert.rejects(provider.exchange("code", verifier));
  verified = true;
  assert.deepEqual(await provider.exchange("code", verifier), {id:issuer + "/subject", email:"owner@example.test"});
});

test("email codes: browser-bound, rate-limited, short-lived, single use and absent from storage", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const origin = "https://app.namicut.tech";
  let otp = "";
  const sendCode = mailSender("test-only", async (url, opts) => {
    assert.equal(opts?.redirect, "manual");
    assert.equal(url, "https://api.resend.com/emails");
    const payload = JSON.parse(String(opts?.body));
    assert.deepEqual(payload.to, ["mail@example.test"]);
    otp = payload.text.match(/[0-9]{8}/)[0];
    return new Response(null, {status: 200});
  });
  const handle = routes((query, ...params) => db.prepare(query).all(...params), {origin, sendCode, mark:"", styles:""});
  let cookie = "";
  async function visit(path: string, value?: string, sid = cookie) {
    const reply = await handle(new Request(origin + path, value === undefined ? {headers:{cookie:sid}} :
      {method:"POST", headers:{cookie:sid,origin}, body:new URLSearchParams({value})}), "test");
    cookie = reply.headers.get("Set-Cookie")?.split(";")[0] || cookie;
    return reply;
  }
  const email = "mail@example.test";
  assert.equal((await visit("/preview", "studio")).status, 400);
  assert.equal((await visit("/email", "a\nb@example.test")).status, 400);
  assert.equal((await visit("/email", email)).status, 303);
  assert.equal(otp.length, 8);
  const original = cookie;
  assert(!JSON.stringify(db.prepare("SELECT data FROM sessions").all()).includes(otp));
  assert.equal((await visit("/verify", otp, "")).status, 400);
  assert.equal((await visit("/verify", "wrong")).status, 400);
  assert.equal((await visit("/verify", otp, original)).status, 400);
  const retry = cookie;
  assert.equal((await visit("/verify", otp)).status, 303);
  assert.equal((await visit("/verify", otp, retry)).status, 400);
  assert.match(await (await visit("/")).text(), /mail@example.test/);
  await visit("/logout", "");
  await visit("/email", email);
  db.exec("UPDATE sessions SET expiry=0 WHERE kind='browser'");
  assert.equal((await visit("/verify", otp)).status, 400);
  await visit("/email", email);
  for (let i=0; i<5; i++) assert.equal((await visit("/verify", "wrong")).status, 400);
  assert.equal((await visit("/verify", otp)).status, 400);
  assert.equal((await visit("/email", email)).status, 429);
});

test("private trial checks both sign-in methods and existing sessions against the invitation", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const origin = "https://app.namicut.tech";
  const owner = "owner@example.test", other = "other@example.test";
  const sql = (query: string, ...params: (string | number)[]) => db.prepare(query).all(...params);
  const sent: string[] = [];
  const trial = (email: string) => routes(sql, {
    origin, styles: "", mark: "", trialEmailHash: hash(email),
    sendCode: async to => { sent.push(to); },
    provider: {
      authorize: state => "https://issuer.example.test/?state=" + state,
      exchange: async code => ({id: "verified", email: code}),
    },
  });
  let handle = trial(owner), cookie = "";
  async function visit(path: string, value?: string) {
    const reply = await handle(new Request(origin + path, {
      headers: {cookie, origin},
      ...(value === undefined ? {} : {method: "POST", body: new URLSearchParams({value})}),
    }), "test");
    cookie = reply.headers.get("Set-Cookie")?.split(";")[0] || cookie;
    return reply;
  }
  assert.equal((await visit("/email", other)).status, 403);
  assert.equal((await visit("/email", owner.toUpperCase())).status, 303);
  assert.deepEqual(sent, [owner]);
  for (const email of [other, owner]) {
    const login = await visit("/login", "");
    const state = new URL(login.headers.get("Location")!).searchParams.get("state");
    const callback = await visit("/callback?state=" + state + "&code=" + email);
    assert.equal(callback.status, email === owner ? 303 : 403);
  }
  assert.match(await (await visit("/")).text(), /Your account/);
  handle = trial(other);
  assert.doesNotMatch(await (await visit("/")).text(), /owner@example.test/);
});

test("account providers reject redirects without forwarding credentials on Workers", async () => {
  let calls = 0;
  const redirect = async (_url: unknown, init?: RequestInit) => {
    calls++;
    assert.equal(init?.redirect, "manual");
    return Response.redirect("https://other.example.test", 307);
  };
  const provider = hostedLogin({origin: "https://app.namicut.tech", issuer: "https://accounts.google.com",
    client_id: "fixture", client_secret: "example"}, redirect);
  await assert.rejects(provider.exchange("code", random()), {name: "Error"});
  await assert.rejects(mailSender("fixture", redirect)("test@example.test", "12345678"), /Delivery unavailable/);
  assert.equal(calls, 2);
});

test("Google retry preserves desktop pairing and replaces consumed OAuth state", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const origin = "https://app.namicut.tech";
  const provider = hostedLogin({origin, issuer: "https://accounts.google.com", client_id: "fixture", client_secret: "example"},
    async (url, init) => {
      if (url === "https://oauth2.googleapis.com/token") {
        const code = (init?.body as URLSearchParams).get("code");
        if (code === "expired") return Response.json({error:"invalid_grant", error_description:"private details"}, {status:400});
        if (code === "down") throw Error("private details");
        return Response.json({access_token:"example"});
      }
      return Response.json({email:"owner@example.test",email_verified:true,sub:"subject"});
    });
  const handle = routes((query, ...params) => db.prepare(query).all(...params), {origin, provider, mark:"", styles:""});
  let cookie = "";
  async function visit(path: string, sid = cookie) {
    const reply = await handle(new Request(origin + path, {headers:{cookie:sid,origin},
      method: path === "/login" ? "POST" : "GET"}), "test");
    cookie = reply.headers.get("Set-Cookie")?.split(";")[0] || cookie;
    return reply;
  }
  const pairing = random();
  await visit("/connect?state=" + pairing + "&challenge=" + random() + "&platform=Windows&port=56789");
  let previous = "";
  for (const code of ["expired", "down", "valid"]) {
    const state = new URL((await visit("/login")).headers.get("Location")!).searchParams.get("state")!;
    assert.notEqual(state, previous);
    previous = state;
    const callback = "/callback?state=" + state + "&code=" + code;
    const original = cookie;
    const result = await visit(callback);
    assert.equal(result.status, code === "valid" ? 303 : code === "expired" ? 400 : 502);
    if (code !== "valid") {
      const body = await result.text();
      assert.match(body, /Continue with Google/);
      assert.doesNotMatch(body, /private details/);
    }
    assert.equal((await visit(callback, original)).status, 400);
  }
  const html = await (await visit("/")).text();
  assert.match(html, /Connect desktop/);
  assert.ok(html.includes(pairing));
});

test("account labels use a readable suggestion and safely display the verified address", () => {
  assert.equal(suggestedName("jamie.lee+desktop@example.test"), "Jamie Lee");
  assert.equal(suggestedName("cal@example.test"), "Cal");
  assert.equal(suggestedName("_@example.test"), "NamiCut user");
  const html = dashboard("<script>@example.test", []);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;@example.test/);
  assert.match(html, /Linked devices/);
  assert.match(html, /Sign in from Settings/);
});
