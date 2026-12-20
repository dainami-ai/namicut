// Portable: the compositor's texture units and held masks, on a fake WebGL2 context (no GPU needed).
import test from "node:test";
import assert from "node:assert/strict";
import { Compositor, type DrawLayer } from "../apps/desktop/renderer/engine/compositor";
import { LAYER } from "../apps/desktop/renderer/engine/contract";

/** Records what each texture unit holds when a layer is drawn. */
function fakeGl() {
  let unit = "TEXTURE0", n = 0;
  const bound: Record<string, object | undefined> = {}, content = new Map<object, unknown>(), uniforms: Record<string, number> = {};
  const draws: { picture: unknown; alpha: unknown; hasAlpha: number }[] = [];
  const upload = (_t: unknown, _l: unknown, ...rest: unknown[]) => content.set(bound[unit]!, rest.at(-1));
  const methods: Record<string, (...a: any[]) => unknown> = {
    createTexture: () => ({ texture: n++ }),
    activeTexture: (u: string) => { unit = u; },
    bindTexture: (_: unknown, t: object) => { bound[unit] = t; },
    texImage2D: upload, texSubImage2D: upload,
    getShaderParameter: () => true, getProgramParameter: () => true,
    getUniformLocation: (_: unknown, name: string) => name,
    uniform1f: (loc: string, v: number) => { uniforms[loc] = v; },
    drawArrays: () => draws.push({ picture: content.get(bound.TEXTURE0!), alpha: content.get(bound.TEXTURE1!), hasAlpha: uniforms.hasAlpha }),
  };
  const gl = new Proxy({}, { get: (_, k: string) => methods[k] ?? (/^[A-Z_0-9]+$/.test(k) ? k : () => ({})) });
  const canvas = { width: 1920, height: 1080, getContext: () => gl } as unknown as OffscreenCanvas;
  return { compositor: new Compositor(canvas), draws };
}

const record = () => {
  const r = new Float32Array(LAYER.STRIDE);
  r[LAYER.key] = 1; r[LAYER.opacity] = 1;
  r.set([0, 0, 1920, 1080], LAYER.box); r.set([0, 0, 1920, 1080], LAYER.image); r.set([0, 0, 1920, 1080], LAYER.clip);
  return r;
};
const frame = (name: string) => ({ name, displayWidth: 1920, displayHeight: 1080 }) as unknown as VideoFrame;
const layer = (picture: DrawLayer["picture"], alpha: DrawLayer["alpha"], run: string): DrawLayer => ({ record: record(), offset: 0, picture, alpha, run });

test("compositor: a see-through layer's first frame draws its picture on unit 0 and its mask on unit 1", () => {
  const { compositor, draws } = fakeGl();
  const pic = frame("picture"), mask = frame("mask");
  compositor.draw([layer(pic, mask, "a")]);
  assert.deepEqual(draws, [{ picture: pic, alpha: mask, hasAlpha: 1 }]);
});

test("compositor: a late mask keeps its own clip's last mask, never another clip's or lane's", () => {
  const { compositor, draws } = fakeGl();
  const mask = frame("mask a");
  compositor.draw([layer(frame("a1"), mask, "a")]);
  compositor.draw([layer(frame("a2"), "hold", "a")]);
  assert.equal(draws.length, 2);
  assert.equal(draws[1].alpha, mask, "same clip: last mask");
  compositor.draw([layer(frame("b1"), "hold", "b")]);
  assert.equal(draws.length, 2, "another clip (or a lane now in this place) with no mask yet is not drawn");
  compositor.draw([layer("hold", "hold", "b")]);
  assert.deepEqual(draws.at(-1), { picture: draws[1].picture, alpha: mask, hasAlpha: 1 }, "holding: the last picture with its own mask");
  const maskB = frame("mask b");
  compositor.draw([layer(frame("b2"), maskB, "b")]);
  assert.deepEqual(draws.at(-1), { picture: draws.at(-1)!.picture, alpha: maskB, hasAlpha: 1 });
});
