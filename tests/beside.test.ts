import { BesideController } from "../apps/desktop/beside-controller";
import { WindowHelper } from "../apps/desktop/window-helper";
import test from "node:test";
import assert from "node:assert/strict";
import {
  splitBounds, miniBounds, fillBeside, blockedRatios, chooseHost, hostLabel, besideMessage, validLayout, DEFAULT_LAYOUT, MIN_NAMI,
} from "../apps/desktop/beside";
import { readPointer, resolvePointer, pointerLabel, clock } from "../apps/desktop/pointer";
import { createProject } from "../packages/project-core/index";

const work = { x: 0, y: 30, w: 1440, h: 812 };

test("beside: 60/40 puts NamiCut on the right and the agent window on the left, filling the usable area", () => {
  const { nami, agent } = splitBounds(work, DEFAULT_LAYOUT);
  assert.deepEqual(nami, { x: 576, y: 30, w: 864, h: 812 });
  assert.deepEqual(agent, { x: 0, y: 30, w: 576, h: 812 });
  const left = splitBounds(work, { ratio: 0.5, side: "left" });
  assert.deepEqual(left.nami, { x: 0, y: 30, w: 720, h: 812 });
  assert.deepEqual(left.agent, { x: 720, y: 30, w: 720, h: 812 });
});

test("beside: a small screen still leaves both windows usable", () => {
  const { nami, agent } = splitBounds({ x: 0, y: 25, w: 1000, h: 600 }, { ratio: 0.5, side: "right" });
  assert.ok(nami.w >= MIN_NAMI.w && agent.w >= 320, JSON.stringify({ nami, agent }));
  assert.equal(nami.w + agent.w, 1000);
  const big = splitBounds({ x: 0, y: 25, w: 1440, h: 800 }, { ratio: 0.7, side: "left" });
  assert.deepEqual([big.nami.w, big.agent.w, big.agent.x], [1008, 432, 1008]);
});



test("beside: when the chat app won't shrink (Claude stops at 600 px), NamiCut takes exactly what is left", () => {
  // Asked the chat for 576 px (60/40) but it stayed 600: NamiCut starts at 600, no overlap.
  assert.deepEqual(fillBeside(work, { x: 0, y: 30, w: 600, h: 812 }, "right"), { nami: { x: 600, y: 30, w: 840, h: 812 }, overlap: 0 });
  assert.deepEqual(fillBeside(work, { x: 840, y: 30, w: 600, h: 812 }, "left"), { nami: { x: 0, y: 30, w: 840, h: 812 }, overlap: 0 });
  // An app that insists on 1000 px of a 1440 screen: NamiCut keeps its 640 px minimum and overlaps the least.
  const wide = fillBeside(work, { x: 0, y: 30, w: 1000, h: 812 }, "right");
  assert.deepEqual([wide.nami.x, wide.nami.w, wide.overlap], [800, 640, 200]);
  assert.deepEqual(blockedRatios(work, 600), [0.7]);
  assert.deepEqual(blockedRatios(work, undefined), []);
});

test("beside: mini player docks outside the agent window, or inside the screen when there is no room", () => {
  assert.deepEqual(miniBounds(work, { x: 100, y: 100, w: 600, h: 600 }, "right"), { x: 708, y: 100, w: 380, h: 460 });
  const tight = miniBounds(work, { x: 300, y: 500, w: 1140, h: 342 }, "right");
  assert.ok(tight.x + tight.w <= 1440 && tight.y + tight.h <= 842, JSON.stringify(tight));
});


test("beside: the chat's app comes from the connector; else the app in front; never NamiCut", () => {
  const terminal = { pid: 10, name: "Terminal", bundleId: "com.apple.Terminal" };
  const codex = { pid: 20, name: "Codex", bundleId: "com.openai.codex" };
  const nami = { pid: 30, name: "NamiCut", bundleId: "ai.nami.editor" };
  assert.equal(chooseHost({ fromConnector: terminal, frontmost: codex, namiPids: [30] }), terminal);
  assert.equal(chooseHost({ fromConnector: null, frontmost: codex, namiPids: [30] }), codex);
  assert.equal(chooseHost({ fromConnector: nami, frontmost: codex, namiPids: [30] }), codex);
  assert.equal(chooseHost({ fromConnector: null, frontmost: nami, namiPids: [30] }), null);
  assert.equal(hostLabel(terminal), "Terminal");
  assert.equal(hostLabel({ name: "Cloudroom", bundleId: "dev.cloudroom.gui" }), "Cloudroom");
});

test("beside: saved layout is validated and messages are plain", () => {
  assert.deepEqual(validLayout({ ratio: 9, side: "up" }), DEFAULT_LAYOUT);
  assert.deepEqual(validLayout({ ratio: 0.66, side: "right" }), DEFAULT_LAYOUT);
  assert.deepEqual(validLayout({ ratio: 0.5, side: "left" }), { ratio: 0.5, side: "left" });
  assert.equal(
    besideMessage({ host: "Codex", video: "Video B", movedAgent: true, others: [{ client: "Claude Code", video: "Video A" }] }),
    "NamiCut is beside Codex, showing Video B. Claude Code is still editing Video A.",
  );
  assert.match(besideMessage({ host: "Codex", video: "Video B", movedAgent: false }), /Codex was not moved/);
});

test("pointer: resolves selected clips, words and notes to names, times and text; switched-off parts are absent", () => {
  const p = createProject("Pointer");
  p.tracks = [{ id: "t1", name: "Camera", kind: "video" }];
  p.assets = [{ id: "a1", name: "take.mov", path: "x", kind: "video", duration: 10e6, hasAudio: true }];
  p.clips = [
    { id: "c1", trackId: "t1", name: "Intro", start: 0, in: 0, duration: 4e6, assetId: "a1", rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
    { id: "c2", trackId: "t1", name: "Claude does the work", start: 14e6, in: 4e6, duration: 3e6, assetId: "a1", rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
  ];
  p.transcript = [
    { id: "w1", assetId: "a1", text: "so", start: 4.1e6, end: 4.3e6 },
    { id: "w2", assetId: "a1", text: "um", start: 4.4e6, end: 4.6e6 },
    { id: "w3", assetId: "a1", text: "basically", start: 4.7e6, end: 5.2e6 },
  ];
  p.reviews = [{ id: "n1", text: "Title too close to the top", time: 14e6, status: "todo", marks: [{}], current: { time: 14e6 } } as any];
  const ptr = readPointer({ projectId: p.id, clipIds: ["c2", "gone"], wordKeys: ["c2-w1", "c2-w2"], noteIds: ["n1"], playhead: 12.4e6, extra: 1 });
  const r = resolvePointer(p, ptr);
  assert.equal(r.empty, false);
  assert.deepEqual(r.clips, [{ id: "c2", name: "Claude does the work", track: "Camera", start: 14e6, end: 17e6 }]);
  assert.deepEqual(r.words, { text: "so um", start: 14.1e6, end: 14.6e6, count: 2 });
  assert.deepEqual(r.range, { start: 14e6, end: 17e6 });
  assert.equal(r.notes?.[0].drawing, true);
  assert.equal(r.frameTime, undefined);
  assert.equal(pointerLabel(r), "“Claude does the work” · 0:14.0–0:17.0 · 2 words · 1 note");

  const off = resolvePointer(p, readPointer({ ...ptr, parts: { clips: false, words: true, notes: false, time: true, frame: true } }));
  assert.equal(off.clips, undefined);
  assert.equal(off.notes, undefined);
  assert.deepEqual(off.range, { start: 14.1e6, end: 14.6e6 });
  assert.equal(off.frameTime, 12.4e6);

  assert.equal(resolvePointer(p, readPointer({ projectId: p.id })).empty, true);
  assert.throws(() => readPointer({}), /projectId/);
  assert.equal(clock(74.5e6), "1:14.5");
});

test("showing the library beside a chat preserves the destination through permission and never moves a denied host",async()=>{
  const helper = new WindowHelper("unused");
  helper.appForPid = async pid=>({pid, name:"Test chat",bundleId:"test.chat",chain:[pid]});
  helper.move = async ()=>assert.fail("chat window must stay put");
  let bounds = {x:0,y:0,width:900,height:720};
  const window = {
    getBounds:()=>bounds, setBounds:(r:typeof bounds)=>{ bounds = r; },
    setMinimumSize:()=>{},isMinimized:()=>false,restore:()=>{},showInactive:()=>{},isDestroyed:()=>false,
  };
  const controller=new BesideController({
    helper, win:()=>window, workAreaFor:()=>work, trusted:()=>false, emit:()=>{},
    namiPids:[1], saveLayout:async()=>{}, normalMinimum:{w:720,h:600},
  },DEFAULT_LAYOUT);
  const chat={sessionId:"same",client:"Test chat",connectorPid:42};
  const open=await controller.show({...chat,video:"My Library",library:true});
  assert.equal(open.waiting,true);
  assert.equal(controller.public().active,false);
  const shown=await controller.answer("only");
  assert.equal(shown.library,true);
  assert.equal(shown.movedAgent,false);
  assert.equal(bounds.width,864);
  await controller.show({...chat,video:"A project"});
  assert.equal(controller.public().library,false);
});
