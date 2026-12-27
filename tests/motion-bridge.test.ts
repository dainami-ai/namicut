import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { frameDocument, template } from "../packages/motion/index";

function fixture(hidden = false, runtime?: string, script = "") {
  const messages: any[] = [], listeners: ((event: any) => unknown)[] = [];
  const parent = { postMessage: (message: unknown) => messages.push(message) };
  const page: Record<string, string> = {};
  const context = vm.createContext({
    parent, Number, Object, Error, Promise, performance, setTimeout,
    page,
    document: { fonts: { ready: Promise.resolve() }, querySelector: () => null, body: { append() {} },
      createElement: () => ({ style: {}, setAttribute: (k: string, v: string) => { page[k] = v; }, hasAttribute: (k: string) => k in page }) },
    requestAnimationFrame: (fn: () => void) => hidden ? 0 : setTimeout(fn, 0),
    addEventListener: (_: string, listener: (event: any) => unknown) => listeners.push(listener),
  });
  context.window = context;
  const m = template("clear-title");
  m.parameters = { title: "</script><script>throw Error('injected')</script>" };
  m.source = `<script>const tl={seek(time,suppressEvents=true){if(time===3)throw Error('broken seek');window.time=time;if(!suppressEvents)window.pixels=time},time(){return window.time}};const getTimeline='composition variable';window.__timelines={main:tl};window.__setParameters=p=>window.title=p.title;${script}</script>`;
  for (const script of frameDocument(m, runtime).matchAll(/<script>([\s\S]*?)<\/script>/g))
    vm.runInContext(script[1], context);
  return { context, messages, parent, send: (data: unknown, source: unknown = parent) => Promise.all(listeners.map(fn => fn({ data, source }))) };
}

test("motion bridge does not collide with composition globals and seeks callback pixels", async () => {
  const f = fixture();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.ok(f.messages.some(m => m.kind === "nami:ready"));
  assert.equal(f.context.title, "</script><script>throw Error('injected')</script>");
  await f.send({ kind: "nami:seek", requestId: 7, time: 1.5, parameters: { title: "Edited" } });
  assert.equal(f.context.pixels, 1.5);
  assert.equal(f.context.title, "Edited");
  assert.ok(f.messages.some(m => m.kind === "nami:frame" && m.requestId === 7));
});

test("motion bridge rejects foreign senders, invalid times and failed seeks", async () => {
  const f = fixture();
  await f.send({ kind: "nami:seek", time: 2 }, {});
  assert.equal(f.context.time, 0);
  await f.send({ kind: "nami:seek", time: NaN, requestId: 8 });
  await f.send({ kind: "nami:seek", time: 3, requestId: 9 });
  assert.ok(f.messages.some(m => m.kind === "nami:motion-error" && m.requestId === 8));
  assert.ok(f.messages.some(m => m.kind === "nami:motion-error" && m.requestId === 9));
  assert.ok(!f.messages.some(m => m.kind === "nami:frame" && [8, 9].includes(m.requestId)));
});


test("hidden motion documents become ready without waiting for a compositor paint", () => {
  for (const runtime of [undefined, "window.__playerReady=true;window.__player={seek(){}};"]) {
    const f = fixture(true, runtime);
    assert.ok(f.messages.some(m => m.kind === "nami:ready"));
    assert.ok(!f.messages.some(m => m.kind === "nami:frame"));
  }
});

test("a graphic with one timeline and no root gets one before the player starts", () => {
  const { context } = fixture(false, "window.__playerReady=true;window.__player={seek(){}};", "window.__timelines=[{seek(){}}]");
  assert.deepEqual(context.page, { "data-composition-id": "main", "data-start": "0", "data-duration": "5" });
  assert.deepEqual(Object.keys(context.window.__timelines), ["main"]);
});

test("a composition with a root still delegates to the runtime player", async () => {
  const f = fixture(false, "document.querySelector=()=>({getAttribute(){return 'main'}});window.__playerReady=true;window.__player={seek(t){window.rendered=t}};");
  await f.send({ kind: "nami:seek", time: .4, requestId: 11 });
  assert.equal(f.context.rendered, .4);
  assert.equal(f.context.pixels, undefined);
});
