import test from "node:test";
import assert from "node:assert/strict";
import { fieldsView } from "../packages/project-core/post-fields";
import { applyPackOps, validatePack, type Pack } from "../packages/project-core/publish-pack";
import { buildPayload } from "../packages/project-core/posts";
import { blotatoBody, type ProviderSender } from "../apps/desktop/providers";
import { connected, needSlots, NOT_CONNECTED, sendWhen, type SenderView } from "../apps/desktop/publishing";

const pack = (): Pack => validatePack({
  version: 1, updatedAt: "", videoExportId: "e1",
  covers: [{ id: "ca", path: "publish-files/a.jpg", picked: true }, { id: "cb", path: "publish-files/b.jpg", picked: false }],
  titles: [{ id: "ta", text: "Title A" }, { id: "tb", text: "Title B" }],
  apps: [{ app: "youtube", on: true, text: "Hi", titleId: "ta" }, { app: "instagram", on: true, text: "Hi" }], blocks: [], for: {},
});
const by = { by: "agent" as const, agent: "Test" };
const view = (p: Pack, i: number, route: "blotato" | "manual" = "blotato") => fieldsView(route, p.apps[i], { titles: p.titles.length, covers: p.covers.length });
const field = (p: Pack, i: number, key: string) => view(p, i).find((f) => f.key === key)!;

test("an agent reads every field of a row, its value and whether the route sends it", () => {
  const p = pack();
  const yt = view(p, 0);
  assert.deepEqual(yt.map((f) => `${f.key}:${f.by}`), ["titleId:sent", "text:sent", "coverId:sent", "privacy:sent", "notify:sent", "madeForKids:sent", "aiLabel:sent", "extra.tags:hand", "extra.comment:hand", "abTest:hand"]);
  assert.deepEqual(field(p, 0, "privacy"), { key: "privacy", label: "Privacy", control: "seg", by: "sent", value: "Public", default: "Public",
    choices: [{ value: "Public", label: "Public" }, { value: "Unlisted", label: "Unlisted" }, { value: "Private", label: "Private" }] });
  assert.equal(field(p, 0, "notify").value, true, "a missing value reads as the default");
  assert.equal(field(p, 0, "titleId").value, "ta");
  // By hand, the user does everything.
  assert.ok(view(p, 0, "manual").every((f) => f.by === "hand"));
  // One title and one cover: no A/B test.
  const one = validatePack({ ...p, titles: [p.titles[0]], covers: [p.covers[0]] });
  assert.ok(!fieldsView("blotato", one.apps[0], { titles: 1, covers: 1 }).some((f) => f.key === "abTest"));
});

test("an agent sets any field by its key and reads it back", () => {
  let p = pack();
  p = applyPackOps(p, [{ op: "app.set", app: "youtube", set: { notify: false, privacy: "Unlisted", titleId: "tb", "extra.comment": "First!", madeForKids: true } }], by);
  assert.equal(field(p, 0, "notify").value, false);
  assert.equal(field(p, 0, "privacy").value, "Unlisted");
  assert.equal(field(p, 0, "titleId").value, "tb");
  assert.equal(field(p, 0, "extra.comment").value, "First!");
  // Saved names stay where they always were.
  assert.equal(p.apps[0].privacy, "Unlisted");
  assert.equal(p.apps[0].extra?.comment, "First!");
  assert.deepEqual(p.apps[0].set, { notify: false, madeForKids: true });
  // null puts it back to the default.
  p = applyPackOps(p, [{ op: "app.set", app: "youtube", set: { notify: null, madeForKids: null } }], by);
  assert.equal(field(p, 0, "notify").value, true);
  assert.equal(p.apps[0].set, undefined);
  // A Story hides the caption; the agent still sees it, marked hidden.
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", set: { postAs: "story" } }], by);
  assert.equal(field(p, 1, "text").hidden, "only when postAs is reel");
});

test("a wrong key or choice fails in plain words and lists the valid ones", () => {
  const p = pack();
  const set = (s: Record<string, any>) => applyPackOps(p, [{ op: "app.set", app: "youtube", set: s }], by);
  assert.throws(() => set({ playlist: "x" }), /YouTube has no field "playlist"\. Its fields: titleId, text, coverId, privacy, notify, madeForKids, aiLabel, extra\.tags, extra\.comment$/);
  assert.throws(() => set({ privacy: "Secret" }), /Privacy must be one of Public, Unlisted, Private/);
  assert.throws(() => set({ notify: "no" }), /Notify subscribers must be true or false/);
  assert.throws(() => set({ titleId: "zz" }), /Title must be one of the pack's title ids: ta, tb/);
  assert.throws(() => set({ abTest: "x" }), /A\/B test has nothing to set/);
  assert.throws(() => applyPackOps(p, [{ op: "app.set", app: "instagram", set: { notify: false } }], by), /Instagram has no field "notify"/);
});

test("send times: now, the next free slot, or an ISO time; nothing connected says so plainly", () => {
  assert.deepEqual(sendWhen(undefined), { when: null });
  assert.deepEqual(sendWhen("now"), { when: null });
  assert.deepEqual(sendWhen("next"), { when: null, slot: true });
  assert.deepEqual(sendWhen("2030-01-02T03:04:05Z"), { when: "2030-01-02T03:04:05.000Z" });
  assert.throws(() => sendWhen("tomorrow"), /when must be "now", "next" \(the next free slot\) or an ISO time/);
  // "next" is refused where there are no slots: a webhook or the agent's own tools would post right away.
  assert.doesNotThrow(() => needSlots(sendWhen("next"), { kind: "blotato", name: "Blotato" }));
  assert.doesNotThrow(() => needSlots(sendWhen("now"), { kind: "webhook", name: "Hook" }));
  assert.throws(() => needSlots(sendWhen("next"), { kind: "webhook", name: "Hook" }), /Hook has no posting slots/);
  assert.throws(() => needSlots(sendWhen("next")), /Your own tools has no posting slots/);
  // Next free slot: Blotato gets useNextFreeSlot and no time.
  const payload = buildPayload(pack(), { reviewId: "r", project: "P", when: null, slot: true, apps: ["youtube"], videoFile: "v.mp4" });
  assert.equal(payload.slot, true);
  const s: ProviderSender = { kind: "blotato", name: "Blotato", apps: ["youtube"], targets: { youtube: [{ account: "1", label: "me" }] } };
  const body: any = blotatoBody(s, payload, payload.posts[0], { video: "v" });
  assert.equal(body.useNextFreeSlot, true);
  assert.equal(body.scheduledTime, undefined);
  assert.throws(() => buildPayload(pack(), { reviewId: "r", project: "P", when: "2030-01-01T00:00:00Z", slot: true, apps: ["youtube"], videoFile: "v.mp4" }), /not both/);
  // A Blotato connection without its key can't post; Webhook and Your own API can.
  const sender = (kind: SenderView["kind"], hasKey: boolean) => ({ id: "s", kind, name: "n", url: "", authKind: "none", apps: [], hasKey }) as SenderView;
  assert.equal(connected(sender("blotato", false)), false);
  assert.equal(connected(sender("blotato", true)), true);
  assert.equal(connected(sender("webhook", false)), true);
  assert.match(NOT_CONNECTED, /Ask the user to connect an account in NamiCut/);
});
