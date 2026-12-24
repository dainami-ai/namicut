import { timelineReview, scanPicture, WIDTH, HEIGHT } from "../packages/project-core/quality";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ProjectStore } from "../packages/project-core/store";
import { recordChange } from "../packages/project-core/change-log";
import assert from "node:assert/strict";
import { createProject, apply, type Project, type Command } from "../packages/project-core/index";
import {
  demoActions,
  demoFocus,
  demoCursor,
  planDemoPace,
  planDemoStep,
  demoLookCommands,
  type DemoInput,
} from "../packages/project-core/browser-demo";
import { applyDemo, inspectDemo } from "../apps/desktop/agent-demo";
import { buildTrack, cursorAt, DEFAULT_CURSOR_STYLE } from "../packages/project-core/cursor-data";
import { autoZoomCandidates, zoomStateAt } from "../packages/project-core/zooms";

const M = 1_000_000,
  media = { width: 1920, height: 1080, duration: 20 * M, sha256: "a".repeat(64) };
const events: DemoInput["events"] = [
  { type: "move", t: 0, x: 0.1, y: 0.1 },
  { type: "down", t: M, x: 0.12, y: 0.2 },
  { type: "result", t: 3 * M, x: 0.8, y: 0.4 },
  { type: "scroll", t: 18 * M, x: 0.4, y: 0.4 },
];
const raw: DemoInput = {
  version: 1,
  clock: "media-us",
  sha256: media.sha256,
  width: 1920,
  height: 1080,
  baked: false,
  automated: true,
  events,
};
const change = (p: Project, c: Command) => apply(p, c, p.revision);
function imported(p = createProject(), id = "screen", duration = 20 * M) {
  const takeId = id + "-take";
  return change(p, {
    type: "import",
    insert: id === "screen",
    assets: [
      { takeId, id, name: id, path: id + ".mp4", kind: "video", duration, width: 1920, height: 1080, hasAudio: false },
    ],
    takeId,
    capture: {
      clock: "browser",
      sources: [{ role: "screen", assetId: id, startOffset: 0 }],
      browser: {
        request: "1".repeat(64),
        fingerprint: "2".repeat(64),
        revision: p.revision + 1,
        automated: true,
        baked: false,
        moves: 1,
        clicks: 1,
        markers: events.slice(1).filter((e) => e.t < duration),
      },
    },
  });
}

test("single-picture contract rejects traces, extra fields, geometry changes, nonfinite and out-of-order times", () => {
  for (const e of [
    { ...events[0], x: -0.1 },
    { ...events[0], y: NaN },
    { ...events[0], t: 20 * M },
    { ...events[0], key: "x" },
    { ...events[0], type: "tab" },
  ])
    assert.throws(() => demoCursor({ ...raw, events: [e as any] }, media));
  assert.throws(() => demoCursor({ ...raw, events: [...events].reverse() }, media));
  assert.throws(() => demoCursor({ ...raw, width: 1280 }, media));
  assert.throws(() => demoCursor({ ...raw, events: Array(100001).fill(events[0]) }, media));
  const { file } = demoCursor({ ...raw, baked: true }, media);
  assert.equal(cursorAt(buildTrack(file, { ...media, assetId: "x", startOffset: 0 }), DEFAULT_CURSOR_STYLE, 1), null);
});

test("24 automation cases keep clicks at three widths without weakening native shake and stop filtering", () => {
  for (const width of [960, 1920, 3840]) {
    for (const [kind, t, n, distance, seconds] of [
      ["near", 2, 1, 0.1, 6],
      ["jump", 2, 1, 0.4, 6],
      ["glide", 2, 16, 0.4, 6],
      ["settled", 2, 1, 0.4, 6],
      ["last", 5.45, 16, 0.4, 6],
      ["tail155", 5.45, 16, 0.4, 7],
      ["tail170", 5.45, 16, 0.4, 7.15],
      ["tail200", 5.45, 16, 0.4, 7.45],
    ] as const) {
      const dot = (s: number, f: number) => ({ t: Math.round(s * M), x: 0.25 + distance * f, y: 0.5 });
      const moves = [
        dot(0, 0),
        ...Array.from({ length: n }, (_, i) =>
          dot(t - (kind === "settled" ? 0.16 : 0.01) - 0.02 * (n - 1 - i), (i + 1) / n),
        ),
      ];
      const file = {
        version: 2 as const,
        area: { x: 0, y: 0, width, height: (width * 9) / 16 },
        moves,
        clicks: [dot(t, 1)],
        keys: [],
      };
      const opts = { assetId: "x", width, height: (width * 9) / 16, duration: seconds * M, startOffset: 0 };
      const native = autoZoomCandidates(buildTrack(file, opts));
      assert.equal(native.length, kind === "last" || kind === "tail155" || (kind === "jump" && width > 960) ? 0 : 1);
      const track = buildTrack(file, { ...opts, automated: true });
      const blocks = autoZoomCandidates(track);
      assert.equal(blocks.length, 1, kind);
      assert.ok(blocks[0].start <= t * M && blocks[0].end > t * M && blocks[0].end <= seconds * M);
    }
  }
});

test("occurrences respect speed, trimmed placements, removals, paging, and ambiguous or missing results", () => {
  let p = imported();
  const first = p.clips[0].id;
  p = change(p, { type: "insert", assetId: "screen", trackId: "video", start: 20 * M, in: 500000, duration: 5 * M });
  const second = p.clips[1].id;
  assert.equal(demoActions(p, "screen", { limit: 1 }).next, 1);
  assert.equal(demoActions(p, "screen", { offset: 1 }).rows[0].type, "result");
  assert.equal(demoFocus(p, "screen", 0).candidates.length, 0);
  assert.match(demoFocus(p, "screen", 0, { clipId: first }).reason, /shared/);
  p = change(p, { type: "speed", id: second, speed: 2 });
  assert.deepEqual(
    demoActions(p, "screen", { index: 0 }).rows.map((r) => r.timeline),
    [M, 20.25 * M],
  );
  p = change(p, { type: "cutRange", start: 0, end: 20 * M, ripple: true });
  assert.deepEqual(
    demoActions(p, "screen", { index: 0 }).rows.map((r) => r.timeline),
    [250000],
  );
  assert.throws(() => demoFocus(p, "screen", 0, { resultIndex: 2 }));
});

test("result-aware holds and removals survive regeneration alongside a manual override", () => {
  let p = imported();
  const { candidates } = demoFocus(p, "screen", 0, { resultIndex: 1 });
  assert.deepEqual(
    candidates.map((z) => z.focus),
    [
      { kind: "point", x: 0.12, y: 0.2 },
      { kind: "point", x: 0.8, y: 0.4 },
    ],
  );
  p = change(p, { type: "zoomAuto", candidates });
  p = change(p, { type: "zoomUpdate", id: p.zooms![0].id, value: { level: 1.2 } });
  p = change(p, { type: "zoomRemove", id: p.zooms![1].id });
  const before = structuredClone(p.zooms);
  p = change(p, { type: "zoomAuto", candidates });
  assert.equal(before!.length, 1);
  assert.deepEqual(p.zooms, before);
  const look = { zoomStyle: { defaultLevel: 1.72 }, layoutStyle: { padding: 0.02 } };
  const commands = demoLookCommands(look, { size: 40 });
  look.zoomStyle.defaultLevel = 2;
  for (const c of commands) p = change(p, c);
  assert.equal(p.zoomStyle?.defaultLevel, 1.72);
  assert.deepEqual(p.zooms, before);
});

test("idle plan keeps results, explicit waits and captions and cannot repeat a consumed source gap", () => {
  let p = imported();
  const clipId = p.clips[0].id;
  const gaps = [
      { start: 4 * M, end: 16 * M },
      { start: 16 * M, end: 20 * M },
    ],
    wait = [{ start: 16 * M, end: 20 * M }];
  p.captions = [{ id: "cue", text: "Ready", start: 18 * M, duration: M }];
  const plan = planDemoPace(p, clipId, gaps, wait);
  assert.deepEqual(plan.cuts, [{ start: 4.75 * M, end: 15.25 * M }]);
  p = change(p, plan.command!);
  assert.equal(p.captions![0].start, 7.5 * M);
  for (const c of p.clips) assert.equal(planDemoPace(p, c.id, gaps, wait).command, null);
});

test("one pace edit with two gaps restores intermediate and trailing captions across restarts", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "demo-pace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const seed = new ProjectStore();
  await seed.setWorkspace(root);
  const project = imported(await seed.create("Pace"));
  // Standalone instructions move on the timeline without being rebound to a new clip at each split.
  project.captions = [
    { id: "middle", text: "Read", start: 9 * M, duration: M },
    { id: "last", text: "Save", start: 17 * M, duration: M },
  ];
  await writeFile(path.join(seed.directory, "project.nami.json"), JSON.stringify(project));
  async function reopen() {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    store.onSessionChange = (session, change) => {
      if (change) void session.exclusive(() => recordChange(session.directory, change));
    };
    await store.open(project.id);
    return store.session!;
  }
  const s = await reopen();
  const original = s.project;
  const plan = planDemoPace(original, original.clips[0].id, [
    { start: 4 * M, end: 8 * M }, { start: 11 * M, end: 16 * M },
  ]);
  assert.equal(plan.cuts.length, 2);
  const actor = { kind: "agent" as const, sessionId: "demo" };
  const meta = { author: { ...actor, client: "Demo" } };
  const edited = await s.commit(plan.command!, plan.revision, undefined, meta);
  assert.deepEqual(edited.captions!.map(c => c.start), [6.5 * M, 11 * M]);
  const ids = [s.receipts.at(-1)!.id];
  await s.exclusive(async () => {});
  const cold = await reopen();
  const undone = await cold.undoChanges(ids, "undo", actor, meta);
  await cold.exclusive(async () => {});
  assert.deepEqual(undone.project.captions, original.captions);
  assert.deepEqual(undone.project.clips, original.clips);
  const again = await reopen();
  const redone = await again.undoChanges(ids, "redo", actor, meta);
  await again.exclusive(async () => {});
  assert.deepEqual(redone.project.captions, edited.captions);
  assert.deepEqual(redone.project.clips, edited.clips);
});

test("replacement changes one occurrence, keeps its point framing, and requires explicit fit for different lengths", () => {
  let p = imported();
  p = change(p, { type: "insert", assetId: "screen", trackId: "video", start: 20 * M });
  p = change(p, {
    type: "zoomAdd",
    zoom: {
      assetId: "screen",
      start: M,
      end: 3 * M,
      level: 1.6,
      focus: { kind: "point", x: 0.4, y: 0.3 },
      animation: "smooth",
    },
  });
  p = imported(p, "new", 24 * M);
  const id = p.clips[1].id;
  const plan = planDemoStep(p, id, "new");
  assert.equal(plan.command, null);
  assert.equal(plan.naturalDelta, 4 * M);
  const after = change(p, planDemoStep(p, id, "new", true).command!);
  assert.deepEqual(after.clips[0], p.clips[0]);
  assert.equal(after.clips[1].speed, 1.2);
  assert.equal(after.clips[1].assetId, "new");
  assert.equal(after.zooms?.find((z) => z.assetId === "new")?.end, 3.6 * M);
  assert.equal(demoActions(after, "screen", { index: 0 }).rows.length, 1);
  assert.equal(demoActions(after, "new", { index: 0 }).rows[0].clipId, id);
  const exact = imported(p, "exact");
  assert.equal(change(exact, planDemoStep(exact, id, "exact").command!).clips[1].duration, 20 * M);
  exact.assets.find((a) => a.id === "screen")!.hasAudio = true;
  assert.throws(() => planDemoStep(exact, id, "exact"), /speech/);
});

test("a retake within a single page lets the previous zoom finish settling across the join", () => {
  let p = imported();
  p = change(p, {
    type: "zoomAdd",
    zoom: {
      assetId: "screen",
      start: M,
      end: 9.8 * M,
      level: 1.8,
      focus: { kind: "point", x: 0.78, y: 0.25 },
      animation: "smooth",
    },
  });
  p = change(p, { type: "split", id: p.clips[0].id, at: 10 * M });
  p = imported(p, "new", 11 * M);
  const retake = change(p, planDemoStep(p, p.clips[1].id, "new", true).command!);
  assert.ok(zoomStateAt(p, 10 * M).level > 1.1);
  for (const t of [10 * M - 1, 10 * M, 10.1 * M, 10.2 * M]) assert.deepEqual(zoomStateAt(retake, t), zoomStateAt(p, t));
  const changed = structuredClone(retake);
  changed.clips[1].start += M;
  assert.equal(zoomStateAt(changed, 11 * M).level, 1);
});

test("an accepted focus plan only regenerates its own interval and protects straddling auto zooms", () => {
  let p = imported();
  const proposal = demoFocus(p, "screen", 0, { resultIndex: 1 });
  assert.ok("command" in proposal && proposal.command);
  const far = { ...proposal.candidates[0], start: 10 * M, end: 15 * M };
  p = change(p, { type: "zoomAuto", candidates: [far] });
  const saved = p.zooms![0];
  const current = demoFocus(p, "screen", 0, { resultIndex: 1 });
  assert.ok("command" in current && current.command);
  p = change(p, current.command);
  assert.deepEqual(p.zooms?.at(-1), saved);
  assert.equal(p.zooms?.length, 3);
  assert.match(demoFocus(p, "screen", 0, { hold: 3 * M }).reason, /overlapping/);
  p.tracks.find((t) => t.id === "video")!.hidden = true;
  assert.equal(demoActions(p, "screen").rows.length, 0);
});

test("demo requests replan reviewed edits from current measured inputs only", () => {
  const p = imported(),
    clipId = p.clips[0].id,
    revision = p.revision;
  const query = { revision, action: "focus" as const, assetId: "screen", clipId, index: 0, resultIndex: 1 };
  const preview = inspectDemo(p, query);
  assert.ok(preview.command);
  const edit = applyDemo(p, preview.command);
  assert.equal(edit.type, "zoomAuto");
  assert.equal(change(p, edit).zooms!.length, 2);
  assert.throws(() => applyDemo(change(p, edit), preview.command!), /changed/);
  assert.throws(() =>
    applyDemo(p, { type: "demoApply", plan: { ...query, action: "actions", resultIndex: undefined } }),
  );
  assert.throws(() => inspectDemo(p, { ...query, margin: 1 }));
  assert.throws(() => inspectDemo(p, { ...query, level: 9 }));
  assert.throws(() => inspectDemo(p, { ...query, clipId: undefined, script: "foo" } as any));
  const pace = inspectDemo(p, { revision, action: "pace", clipId, idle: [{ start: 6 * M, end: 12 * M }] });
  assert.ok(pace.command);
  assert.equal(applyDemo(p, pace.command).type, "batch");
  const q = imported(p, "spare");
  const replace = inspectDemo(q, { revision: q.revision, action: "replace", clipId, assetId: "spare" });
  assert.ok(replace.command);
  assert.equal(change(q, applyDemo(q, replace.command)).clips[0].assetId, "spare");
});

test("silent screen instructions generate native captions and follow only the reviewed replacement", () => {
  let p = imported();
  p = change(p, { type: "insert", assetId: "screen", trackId: "video", start: 20 * M });
  p = change(p, { type: "transcript", assetId: "screen", words: [
    { id: "first", assetId: "screen", text: "Read", start: M, end: 2*M },
    { id: "second", assetId: "screen", text: "report", start: 2*M, end: 3*M },
  ] });
  p = change(p, { type: "captions", wordsPerCaption: 2 });
  assert.equal(p.captions?.length, 2);
  p = imported(p, "new", 24*M);
  const spare = p.assets.find(a => a.id === "new")!;
  Object.assign(spare, {width: 1536, height: 864});
  const id = p.clips[0].id;
  const q = { revision: p.revision, action: "replace" as const, assetId: "new", clipId: id, fit: true };
  assert.throws(() => inspectDemo(p, q), /preserveText/);
  const cmd = inspectDemo(p, {...q, preserveText: true}).command!;
  const after = change(p, applyDemo(p, cmd));
  assert.deepEqual(after.captions![1], p.captions![1]);
  assert.equal(after.captions![0].assetId, "new");
  assert.deepEqual(after.captions![0].wordIds, after.transcript.filter(w => w.assetId === "new").map(w => w.id));
  assert.equal(after.transcript.find(w => w.assetId === "new")!.start, 1.2*M);
  assert.deepEqual(change(after, {type:"captions",wordsPerCaption:2}).captions!.map(c => [c.text,c.start,c.duration]),
    p.captions!.map(c => [c.text,c.start,c.duration]));
  spare.width = 960;
  assert.throws(() => applyDemo(p,cmd), /aspect/);
  spare.width = 1536;
  spare.hasAudio = true;
  assert.throws(() => applyDemo(p,cmd), /speech/);
});


test("demo review distinguishes missing pointers, unmarked results, tiny controls and tight framing", () => {
  const p = imported();
  const info = p.takes.find(t => t.capture?.browser)!.capture!.browser!;
  p.canvas.width = 960;
  const w = {start:0,end:20*M};
  const findings = () => timelineReview(p,w).findings.map(x => x.kind);
  assert.ok(findings().includes("smallControls"));
  assert.ok(!findings().includes("resultUnmarked"));
  p.cursorStyle = { visible: false };
  info.markers = info.markers.filter(x => x.type!=="result");
  assert.ok(findings().includes("pointerMissing"));
  assert.ok(findings().includes("resultUnmarked"));
  info.baked = true;
  assert.ok(findings().includes("pointerBaked"));
  assert.ok(!findings().includes("pointerMissing"));
  const zoomed=change(p, {type:"zoomAdd",zoom:{assetId:"screen",start:0,end:3*M,level:3,focus:{kind:"point",x:.5,y:.5},animation:"smooth"}});
  const review=timelineReview(zoomed,w).findings.map(x=>x.kind);
  assert.ok(review.includes("tightZoom"));
  assert.ok(!review.includes("smallControls"));
  const frames=new Uint8Array(WIDTH*HEIGHT*3*16).fill(255);
  for(let i=frames.length/2;i<frames.length;i+=6)frames[i]=0;
  const scan=scanPicture(frames,2*M,{x:0,y:0,width:.5,height:.5});
  assert.deepEqual(scan.intervals.filter(i=>i.kind==="lowDetailRegion"),[{kind:"lowDetailRegion",start:2*M,end:3*M}]);
  assert.ok(!scanPicture(frames,0).intervals.some(i=>i.kind==="lowDetailRegion"));
});

test("retakes and idle cuts protect words, crossings, manual edits and competing text", () => {
  let p=imported(imported(),"spare");
  const id=p.clips[0].id;
  p.transcript=[{assetId:"screen",id:"w",text:"Wait",start:5*M,end:8*M}];
  const plan=planDemoPace(p,id,[{start:4*M,end:10*M}]);
  assert.equal(plan.command,null);
  assert.match(plan.skipped[0].reason,/instruction/);
  p.captions=[{id:"manual",clipId:id,assetId:"screen",text:"Keep this",start:5*M,duration:M}];
  assert.throws(()=>planDemoStep(p,id,"spare",false,true),/unbound/);
  p.captions=[];
  p=change(p,{type:"split",id,at:6*M});
  assert.throws(()=>planDemoStep(p,id,"spare",true,true),/crossing/);
  p.transcript.push({assetId:"spare",id:"x",start:0,end:M,text:"Other"});
  assert.throws(()=>planDemoStep(p,id,"spare",true,true),/competing/);
});
