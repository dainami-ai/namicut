#!/usr/bin/env node
/**
 * Blotato contract check: the calls NamiCut makes to manage a scheduled post, against a real TEST account.
 * Schedules one text post at least 300 days out, finds it in GET /schedules, moves it, edits its text and cancels it,
 * checking every response shape NamiCut relies on. It always cancels what it made (also when a step fails).
 * Run by hand (never in CI): BLOTATO_API_KEY=… BLOTATO_TEST_ACCOUNT_ID=… node scripts/contract/blotato.mjs
 * Keys come from the environment only. --base-url <url> (or BLOTATO_BASE_URL) points it at a local mock.
 */
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = (arg("--base-url") ?? process.env.BLOTATO_BASE_URL ?? "https://backend.blotato.com/v2").replace(/\/$/, "");
const KEY = process.env.BLOTATO_API_KEY ?? "";
const ACCOUNT = process.env.BLOTATO_TEST_ACCOUNT_ID ?? "";
const DAYS = Math.max(300, Number(process.env.CONTRACT_DAYS || 300));
/** Platforms where a text-only post is accepted, so nothing but a short test line is ever scheduled. */
const TEXT_OK = ["twitter", "linkedin", "threads", "bluesky", "facebook"];

let failed = 0;
const ok = (name, cond, detail = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? " · " + detail : ""}`); if (!cond) failed++; return cond; };
const need = (name, cond, detail) => { if (!ok(name, cond, detail)) throw new Error(`stopped at: ${name}`); };
async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, headers: { "blotato-api-key": KEY, "user-agent": "NamiCut contract check", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: "error" });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, json, text };
}
async function listAll() {
  const out = [];
  let cursor = "";
  for (let i = 0; i < 40; i++) {
    const r = await call("GET", `/schedules?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    need("GET /schedules answers 200 with items[]", r.status === 200 && Array.isArray(r.json?.items), `status ${r.status}`);
    out.push(...r.json.items);
    cursor = typeof r.json.cursor === "string" ? r.json.cursor : "";
    if (!cursor) return out;
  }
  return out;
}

if (!KEY) { console.error("BLOTATO_API_KEY is not set. Nothing was sent."); process.exit(2); }
if (!ACCOUNT) { console.error("No test profile configured: set BLOTATO_TEST_ACCOUNT_ID to a TEST account's id. Nothing was sent."); process.exit(2); }

const started = new Date().toISOString();
const stamp = `namicut-contract-${Date.now().toString(36)}`;
let scheduleId = null, submissionId = null, cancelled = false;
try {
  const acc = await call("GET", "/users/me/accounts");
  need("GET /users/me/accounts lists items[]", acc.status === 200 && Array.isArray(acc.json?.items), `status ${acc.status}`);
  const me = acc.json.items.find((x) => String(x.id) === ACCOUNT);
  if (!me) { console.error(`Account ${ACCOUNT} isn't in this key's accounts: refusing to run.`); process.exit(2); }
  if (!TEXT_OK.includes(me.platform)) { console.error(`Account ${ACCOUNT} is ${me.platform}; pick a test account on ${TEXT_OK.join(", ")} (text-only posts). Nothing was sent.`); process.exit(2); }
  const at = new Date(Date.now() + DAYS * 86400e3); at.setUTCMinutes(0, 0, 0);
  const draft = { accountId: ACCOUNT, content: { text: `${stamp} (test post, cancelled straight away)`, mediaUrls: [], platform: me.platform }, target: { targetType: me.platform } };

  // 1. Schedule (the same body shape NamiCut sends: scheduledTime next to post, never inside it).
  const created = await call("POST", "/posts", { post: draft, scheduledTime: at.toISOString() });
  need("POST /posts schedules it (2xx)", created.status >= 200 && created.status < 300, `status ${created.status} ${created.text.slice(0, 200)}`);
  submissionId = created.json?.postSubmissionId ?? null;
  ok("POST /posts returns postSubmissionId (string)", typeof submissionId === "string");
  ok("POST /posts returns scheduledTime", typeof created.json?.scheduledTime === "string" && Date.parse(created.json.scheduledTime) === at.getTime(), String(created.json?.scheduledTime));
  ok("POST /posts response has no schedule id (NamiCut finds it in the list)", !("scheduleId" in (created.json ?? {})), Object.keys(created.json ?? {}).join(","));
  const status = await call("GET", `/posts/${encodeURIComponent(submissionId)}`);
  ok("GET /posts/:id says scheduled with scheduledTime", status.json?.status === "scheduled" && typeof status.json?.scheduledTime === "string", JSON.stringify(status.json));

  // 2. Find it in the list by account + platform + time + text (how NamiCut learns the sch_ id).
  const list = await listAll();
  const hits = list.filter((x) => String(x.draft?.accountId) === ACCOUNT && x.draft?.content?.platform === me.platform && Date.parse(x.scheduledAt) === at.getTime() && x.draft?.content?.text === draft.content.text);
  need("GET /schedules has exactly one item that matches", hits.length === 1, `${hits.length} matches in ${list.length}`);
  scheduleId = String(hits[0].id);
  ok("item id is a schedule id", scheduleId.length > 0, scheduleId);
  ok("item has scheduledAt, account, draft.content.text/platform/mediaUrls", typeof hits[0].scheduledAt === "string" && "account" in hits[0] && Array.isArray(hits[0].draft?.content?.mediaUrls));

  // 3. Get one.
  const one = await call("GET", `/schedules/${encodeURIComponent(scheduleId)}`);
  ok("GET /schedules/:id returns schedule.draft", one.status === 200 && one.json?.schedule?.draft?.content?.text === draft.content.text, `status ${one.status}`);

  // 4. Move (same time of day, one day later).
  const later = new Date(at.getTime() + 86400e3);
  const moved = await call("PATCH", `/schedules/${encodeURIComponent(scheduleId)}`, { patch: { scheduledTime: later.toISOString() } });
  ok("PATCH scheduledTime answers 204", moved.status === 204, `status ${moved.status} ${moved.text.slice(0, 200)}`);
  const afterMove = await call("GET", `/schedules/${encodeURIComponent(scheduleId)}`);
  ok("the new time shows", Date.parse(afterMove.json?.schedule?.scheduledAt) === later.getTime(), String(afterMove.json?.schedule?.scheduledAt));

  // 5. Edit the text: the WHOLE draft (no partial update).
  const edited = { ...afterMove.json.schedule.draft, content: { ...afterMove.json.schedule.draft.content, text: `${stamp} edited` } };
  const patched = await call("PATCH", `/schedules/${encodeURIComponent(scheduleId)}`, { patch: { draft: edited } });
  ok("PATCH draft answers 204", patched.status === 204, `status ${patched.status} ${patched.text.slice(0, 200)}`);
  const afterEdit = await call("GET", `/schedules/${encodeURIComponent(scheduleId)}`);
  ok("the new text shows, time kept", afterEdit.json?.schedule?.draft?.content?.text === `${stamp} edited` && Date.parse(afterEdit.json?.schedule?.scheduledAt) === later.getTime());

  // 6. A past time is refused with 422 (NamiCut shows the reason and snaps the chip back).
  const past = await call("PATCH", `/schedules/${encodeURIComponent(scheduleId)}`, { patch: { scheduledTime: new Date(Date.now() - 86400e3).toISOString() } });
  ok("PATCH to a past time is refused (422) with a message", past.status === 422, `status ${past.status} ${past.text.slice(0, 200)}`);

  // 7. Cancel.
  const del = await call("DELETE", `/schedules/${encodeURIComponent(scheduleId)}`);
  ok("DELETE answers 204", del.status === 204, `status ${del.status}`);
  cancelled = del.status === 204;
  const gone = await call("GET", `/schedules/${encodeURIComponent(scheduleId)}`);
  ok("GET after DELETE is 404", gone.status === 404, `status ${gone.status}`);
  ok("the list no longer has it", !(await listAll()).some((x) => String(x.id) === scheduleId));
} catch (e) {
  failed++;
  console.error("ERROR", e instanceof Error ? e.message : e);
} finally {
  if (scheduleId && !cancelled) {
    const r = await call("DELETE", `/schedules/${encodeURIComponent(scheduleId)}`).catch(() => ({ status: 0 }));
    console.log(r.status === 204 ? `CLEANUP cancelled ${scheduleId}` : `CLEANUP FAILED: remove schedule ${scheduleId} in Blotato → Calendar by hand`);
    if (r.status !== 204) failed++;
  } else if (submissionId && !scheduleId) {
    console.log(`CLEANUP FAILED: submission ${submissionId} was scheduled but not found in the list. Remove it in Blotato → Calendar by hand.`);
    failed++;
  }
}
console.log(`RESULT blotato ${failed ? "FAIL" : "PASS"} · started ${started} · base ${BASE.replace(/\/\/[^/]*@/, "//")}`);
process.exit(failed ? 1 : 0);
