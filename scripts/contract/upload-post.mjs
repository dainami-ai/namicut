#!/usr/bin/env node
/**
 * Upload-Post contract check: the calls NamiCut makes to manage a scheduled post, against a real TEST profile.
 * Schedules one text post at least 300 days out, lists it, moves it, edits its text and cancels it, checking every
 * response shape NamiCut relies on. It always cancels what it made (also when a step fails).
 * Run by hand (never in CI):
 *   UPLOAD_POST_API_KEY=… UPLOAD_POST_TEST_PROFILE=… UPLOAD_POST_TEST_PLATFORM=x node scripts/contract/upload-post.mjs
 * Keys come from the environment only. --base-url <url> (or UPLOAD_POST_BASE_URL) points it at a local mock.
 */
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = (arg("--base-url") ?? process.env.UPLOAD_POST_BASE_URL ?? "https://api.upload-post.com/api").replace(/\/$/, "");
const KEY = process.env.UPLOAD_POST_API_KEY ?? "";
const PROFILE = process.env.UPLOAD_POST_TEST_PROFILE ?? "";
const PLATFORM = process.env.UPLOAD_POST_TEST_PLATFORM ?? "";
const DAYS = Math.min(360, Math.max(300, Number(process.env.CONTRACT_DAYS || 300)));
/** Text-only platforms Upload-Post's upload_text takes, so nothing but a short test line is ever scheduled. */
const TEXT_OK = ["x", "linkedin", "threads", "bluesky", "facebook"];

let failed = 0;
const ok = (name, cond, detail = "") => { console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? " · " + detail : ""}`); if (!cond) failed++; return cond; };
const need = (name, cond, detail) => { if (!ok(name, cond, detail)) throw new Error(`stopped at: ${name}`); };
async function call(method, path, body, form) {
  const res = await fetch(BASE + path, { method, redirect: "error",
    headers: { authorization: `Apikey ${KEY}`, "user-agent": "NamiCut contract check", ...(body ? { "content-type": "application/json" } : {}) },
    body: form ?? (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, json, text };
}
const list = async () => {
  const r = await call("GET", `/uploadposts/schedule?profile_username=${encodeURIComponent(PROFILE)}`);
  need("GET /uploadposts/schedule answers 200 with scheduled_posts[]", r.status === 200 && Array.isArray(r.json?.scheduled_posts), `status ${r.status}`);
  return r.json.scheduled_posts;
};

if (!KEY) { console.error("UPLOAD_POST_API_KEY is not set. Nothing was sent."); process.exit(2); }
if (!PROFILE || !TEXT_OK.includes(PLATFORM)) { console.error(`No test profile configured: set UPLOAD_POST_TEST_PROFILE and UPLOAD_POST_TEST_PLATFORM (one of ${TEXT_OK.join(", ")}). Nothing was sent.`); process.exit(2); }

const started = new Date().toISOString();
const stamp = `namicut-contract-${Date.now().toString(36)}`;
let job = null, cancelled = false;
try {
  const pr = await call("GET", `/uploadposts/users/${encodeURIComponent(PROFILE)}`);
  const accounts = (pr.json?.profile ?? pr.json)?.social_accounts;
  if (pr.status !== 200 || !accounts?.[PLATFORM] || typeof accounts[PLATFORM] !== "object") {
    console.error(`Profile "${PROFILE}" has no ${PLATFORM} account connected (status ${pr.status}): refusing to run. Nothing was sent.`);
    process.exit(2);
  }
  const at = new Date(Date.now() + DAYS * 86400e3); at.setUTCMinutes(0, 0, 0);

  // 1. Schedule a text post with our own external_id (NamiCut sends its review id there).
  const form = new FormData();
  for (const [k, v] of [["user", PROFILE], ["platform[]", PLATFORM], ["title", `${stamp} (test post, cancelled straight away)`], ["scheduled_date", at.toISOString()], ["external_id", stamp]]) form.append(k, v);
  const created = await call("POST", "/upload_text", null, form);
  need("POST /upload_text with scheduled_date answers 2xx", created.status >= 200 && created.status < 300, `status ${created.status} ${created.text.slice(0, 200)}`);
  job = created.json?.job_id ?? null;
  need("it returns job_id (string)", typeof job === "string", JSON.stringify(created.json)?.slice(0, 200));

  // 2. List: our job, by job_id and by external_id.
  const mine = (await list()).find((x) => x.job_id === job);
  need("the list has the job", !!mine);
  ok("item has scheduled_date (UTC) at our time", Date.parse(mine.scheduled_date) === at.getTime(), mine.scheduled_date);
  ok("item echoes external_id", mine.external_id === stamp, String(mine.external_id));
  ok("item has platforms[] and platform_content", Array.isArray(mine.platforms) && typeof mine.platform_content === "object");

  // 3. Get one.
  const one = await call("GET", `/uploadposts/schedule/${encodeURIComponent(job)}`);
  ok("GET /uploadposts/schedule/<job_id> answers 200 with editable", one.status === 200 && typeof one.json?.editable === "boolean", `status ${one.status}`);

  // 4. Move.
  const later = new Date(at.getTime() + 86400e3);
  const moved = await call("PATCH", `/uploadposts/schedule/${encodeURIComponent(job)}`, { scheduled_date: later.toISOString() });
  ok("PATCH scheduled_date answers 200 success", moved.status === 200 && moved.json?.success === true, `status ${moved.status} ${moved.text.slice(0, 200)}`);
  ok("the list shows the new time", Date.parse((await list()).find((x) => x.job_id === job)?.scheduled_date) === later.getTime());

  // 5. Edit the text the way NamiCut does: per-platform fields.
  const text = `${stamp} edited`;
  const edited = await call("PATCH", `/uploadposts/schedule/${encodeURIComponent(job)}`, { fields: { [`${PLATFORM}_title`]: text } });
  ok("PATCH fields answers 200 success", edited.status === 200 && edited.json?.success === true, `status ${edited.status} ${edited.text.slice(0, 200)}`);
  const pc = (await list()).find((x) => x.job_id === job)?.platform_content?.[PLATFORM];
  ok("the new text shows for that platform", pc?.title === text || pc?.caption === text, JSON.stringify(pc));

  // 6. A past time is refused (400) with a reason.
  const past = await call("PATCH", `/uploadposts/schedule/${encodeURIComponent(job)}`, { scheduled_date: new Date(Date.now() - 86400e3).toISOString() });
  ok("PATCH to a past time is refused (400) with error", past.status === 400 && typeof past.json?.error === "string", `status ${past.status}`);

  // 7. Cancel.
  const del = await call("DELETE", `/uploadposts/schedule/${encodeURIComponent(job)}`);
  ok("DELETE answers 200 success", del.status === 200 && del.json?.success === true, `status ${del.status}`);
  cancelled = del.status === 200;
  ok("the list no longer has it", !(await list()).some((x) => x.job_id === job));
} catch (e) {
  failed++;
  console.error("ERROR", e instanceof Error ? e.message : e);
} finally {
  if (job && !cancelled) {
    const r = await call("DELETE", `/uploadposts/schedule/${encodeURIComponent(job)}`).catch(() => ({ status: 0 }));
    console.log(r.status === 200 ? `CLEANUP cancelled ${job}` : `CLEANUP FAILED: remove job ${job} in Upload-Post → Calendar by hand`);
    if (r.status !== 200) failed++;
  }
}
console.log(`RESULT upload-post ${failed ? "FAIL" : "PASS"} · started ${started} · base ${BASE}`);
process.exit(failed ? 1 : 0);
