import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { release, tmpdir } from "node:os";
import { resolve } from "node:path";
import { CaptureSetup } from "../apps/desktop/capture-start";
import { captureFrameRate } from "../packages/project-core/capture-selection";

test("capture FPS keeps the legacy default and accepts independent screen rates", () => {
  assert.equal(captureFrameRate(undefined), 30);
  for (const fps of [24, 30, 60]) assert.equal(captureFrameRate(fps), fps);
});

test("capture rejects malformed or unsupported rates instead of silently recording at 30", () => {
  for (const value of [
    null,
    true,
    "60",
    0,
    -30,
    29.97,
    60.5,
    120,
    NaN,
    Infinity,
    {},
    [],
  ])
    assert.throws(() => captureFrameRate(value), /frame rate/);
});

test("screen and camera start together without shifting subsequent camera frames", t => {
  if (process.platform !== "darwin" || Number(release().split(".")[0]) < 24)
    return t.skip("Requires macOS 15 capture APIs");
  const dir = mkdtempSync(resolve(tmpdir(), "camera-start-"));
  try {
    const binary = resolve(dir, "timing");
    execFileSync("xcrun", ["swiftc", "-swift-version", "5", "-parse-as-library",
      "-D", "CAPTURE_TIMING_TEST", "native/capture-macos/Capture.swift",
      "tests/capture-start.swift", "-o", binary], { timeout: 90000 });
    execFileSync(binary, [dir], { timeout: 30000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("camera and microphone discovery finishes when the screen service never responds", t => {
  const helper = resolve("native/capture-macos/bin/nami-capture");
  if (process.platform !== "darwin" || !existsSync(helper)) return t.skip("Requires the macOS capture helper");
  const permissions = JSON.parse(execFileSync(helper, ["permissions"], { encoding: "utf8", timeout: 8000 }));
  if (!permissions.screen) return t.skip("Passive discovery already skips desktop queries without screen access");
  const sources = JSON.parse(execFileSync(helper, ["sources"], {
    env: { ...process.env, NAMI_CAPTURE_TEST_HANG_DISCOVERY: "1" },
    encoding: "utf8", timeout: 12000,
  }));
  assert.match(sources.desktopError, /macOS did not return the screen sources/);
  assert.deepEqual(sources.displays, []);
  assert.ok(Array.isArray(sources.cameras) && Array.isArray(sources.microphones));
});

test("overlapping source refreshes share one helper and cannot race stream startup", async () => {
  const setup = new CaptureSetup();
  const order: string[] = [];
  let finish!: () => void;
  const opening = new Promise<void>(resolve => { finish = resolve; });
  const scan = () => setup.discover(async () => { order.push("sources"); return 42; });
  const initial = scan();
  const preview = setup.run(async () => {
    order.push("starting");
    await opening;
    order.push("ready");
  });
  assert.equal(await initial, 42);
  const focus = scan(), devices = scan();
  await Promise.resolve();
  assert.deepEqual(order, ["sources", "starting"]);
  finish();
  await Promise.all([preview, focus, devices, setup.idle()]);
  assert.deepEqual(order, ["sources", "starting", "ready", "sources"]);
});

test("a failed discovery or cancelled start does not block retry", async () => {
  const setup = new CaptureSetup();
  await assert.rejects(setup.discover(async () => { throw Error("timeout"); }), /timeout/);
  const opening = setup.run(async () => { throw Error("cancelled"); });
  const retry = setup.discover(async () => ["display"]);
  await assert.rejects(opening, /cancelled/);
  assert.deepEqual(await retry, ["display"]);
});

test("area presets keep unique logical sizes without positions or display identity",async()=>{
  const {areaSizes}=await import("../apps/desktop/picker-document");
  assert.deepEqual(areaSizes(null),[]);
  assert.deepEqual(areaSizes([null,{width:-1,height:720},{width:32.5,height:18},
    {width:"1280",height:720},{x:20,y:0,width:1280,height:720,sourceId:1},
    {width:1280,height:720},{width:720,height:1280}]),
    [{width:1280,height:720},{width:720,height:1280}]);
});

test("area names are optional, bounded, and safe to embed in the selection window", async () => {
  const {areaSizes, pickerDocument} = await import("../apps/desktop/picker-document");
  const size = {width:1051,height:687};
  const named = {...size,name:"Product demo"};
  assert.deepEqual(areaSizes([size, {...size,name:"  Product\ndemo  "}]), [named]);
  assert.deepEqual(areaSizes([named,{...size,name:" "}]), [size]);
  assert.equal(areaSizes([{...size,name:"x".repeat(60)}])[0].name?.length,48);
  const hostile = "</script><script>bad()</script>";
  const doc = pickerDocument("area",{id:1},[],{x:0,y:0},[{...size,name:hostile}]);
  assert.doesNotMatch(doc.body + doc.script, /<\/script>/i);
});

test("a finalized recorder retains ownership until its helper closes, even on an external stop", async () => {
  const { retireFinalized } = await import("../apps/desktop/capture-start");
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), kill: () => { throw Error("early kill"); } });
  let released = false;
  const drained = retireFinalized(child).then(() => released = true);
  assert.equal(child.stdin.writableEnded, true);
  child.emit("exit", 0);
  await Promise.resolve();
  assert.equal(released, false);
  child.emit("close", 0);
  await drained;
  assert.equal(released, true);
});
