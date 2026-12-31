import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { UsageReporting } from "../apps/desktop/telemetry";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "usage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const reports: RequestInit[] = [];
  let time = Date.parse("2026-01-01T23:59:00Z");
  const options = {
    file: join(dir, "usage.json"), platform: "darwin", arch: "arm64", version: "1.0.0",
    connected: () => true, now: () => time,
    send: async (url, request) => {
      assert.equal(url, "https://dainami.ai/api/ping");
      reports.push(request!);
      return Response.json({ ok: true });
    },
  } satisfies ConstructorParameters<typeof UsageReporting>[0];
  return { options, reports, advance: (ms: number) => { time += ms; } };
}

test("the first launch starts a full day to opt out, even across restarts", async t => {
  const { options, reports, advance } = fixture(t);
  const app = new UsageReporting(options);
  assert.equal(app.enabled, true);
  await app.start();
  assert.equal(reports.length, 0);
  const saved = readFileSync(options.file, "utf8");
  advance(86_399_999);
  const other = new UsageReporting(options);
  await other.start();
  assert.equal(readFileSync(options.file, "utf8"), saved);
  assert.equal(reports.length, 0);
  advance(1);
  await other.active();
  await app.active();
  assert.equal(reports.length, 1);
  advance(60_000);
  await new UsageReporting(options).start();
  assert.equal(reports.length, 2);
  assert.equal(JSON.parse(String(reports[1].body)).first, false);
});

test("opting out before the first report survives another launch, activity and restart", async t => {
  const { options, reports, advance } = fixture(t);
  const a = new UsageReporting(options);
  const b = new UsageReporting(options);
  await a.start();
  b.setEnabled(false);
  await a.start();
  assert.deepEqual(JSON.parse(readFileSync(options.file, "utf8")), { enabled: false });
  advance(86_400_000);
  await a.active();
  const next = new UsageReporting(options);
  assert.equal(next.enabled, false);
  await next.start();
  assert.equal(reports.length, 0);
});

test("explicitly enabling sends only the listed fields and deduplicates by UTC day", async t => {
  const { options, reports, advance } = fixture(t);
  const usage = new UsageReporting(options);
  usage.setEnabled(false);
  assert.equal(usage.enabled, false);
  await usage.active();
  assert.equal(reports.length, 0);
  usage.setEnabled(true);
  await usage.active();
  await tick();
  const first = JSON.parse(String(reports[0].body));
  assert.match(first.id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(first, { product: "namicut", id: first.id, version: "1.0.0", os: "mac",
    arch: "arm64", first: true, agent_connected: true });
  assert.equal(reports[0].redirect, "error");
  assert.equal(reports[0].credentials, "omit");
  for (let n = 0; n < 5; n++) await new UsageReporting(options).active();
  assert.equal(reports.length, 1);
  advance(60_000);
  await new UsageReporting(options).active();
  assert.deepEqual(JSON.parse(String(reports[1].body)), { ...first, first: false });
  usage.setEnabled(false);
  advance(86400_000);
  await new UsageReporting(options).active();
  assert.equal(reports.length, 2);
  usage.setEnabled(true);
  await tick();
  assert.notEqual(JSON.parse(String(reports[2].body)).id, first.id);
});

test("Windows retries offline activity only on a later interaction, and revocation cancels pending work", async t => {
  const { options, reports, advance } = fixture(t);
  const usage = new UsageReporting({ ...options, platform: "win32", arch: "x64",
    send: async (url, init) => {
      const response = await options.send(url, init);
      if (reports.length === 1) throw new Error("offline");
      return response;
    },
  });
  usage.setEnabled(true);
  await tick();
  await usage.active();
  assert.equal(reports.length, 1);
  advance(301_000);
  const pending = usage.active();
  usage.setEnabled(false);
  assert.ok(reports[1].signal?.aborted);
  assert.equal(JSON.parse(String(reports[1].body)).os, "windows");
  await pending;
  assert.equal(new UsageReporting(options).enabled, false);
});

test("bad settings, development profiles and unsupported platforms do not report", async t => {
  const { options, reports } = fixture(t);
  await new UsageReporting({ ...options, send: null }).start();
  await new UsageReporting({ ...options, platform: "linux" }).start();
  assert.equal(existsSync(options.file), false);
  writeFileSync(options.file, '{"id":"bad","day":""}');
  const bad = new UsageReporting(options);
  assert.equal(bad.enabled, false);
  await bad.start();
  assert.equal(bad.enabled, false);
  await bad.active();
  new UsageReporting({ ...options, send: null }).setEnabled(true);
  await new UsageReporting({ ...options, platform: "linux" }).active();
  assert.equal(reports.length, 0);
});

test("another instance cannot revive consent after it was withdrawn", async t => {
  const { options, reports, advance } = fixture(t);
  const owner = new UsageReporting({ ...options, send: null });
  owner.setEnabled(true);
  const other = new UsageReporting(options);
  const pending = other.active();
  owner.setEnabled(false);
  await pending;
  advance(86_400_000);
  await other.active();
  assert.equal(reports.length, 1);
  assert.equal(new UsageReporting(options).enabled, false);
});

test("Settings in an already-open instance reflects the current shared preference", async t => {
  const { options } = fixture(t);
  const a = new UsageReporting({ ...options, send: null });
  const b = new UsageReporting({ ...options, send: null });
  a.setEnabled(true);
  assert.equal(b.enabled, true);
  b.setEnabled(false);
  assert.equal(a.enabled, false);
});

test("two instances reporting together share one daily request", async t => {
  const { options, reports } = fixture(t);
  new UsageReporting({ ...options, send: null }).setEnabled(true);
  const a = new UsageReporting(options);
  const b = new UsageReporting(options);
  await Promise.all([a.active(), b.active()]);
  assert.equal(reports.length, 1);
  await b.active();
  assert.equal(reports.length, 1);
});
