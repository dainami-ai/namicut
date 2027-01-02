import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server.edge";
import { Accounts, Steps, placesOf, rowKey, rowsOf, targetsOf, connectionNames, keyMoved, type FoundAccount, type Sender } from "../apps/desktop/renderer/connect-accounts";

const found: FoundAccount[] = [
  { app: "x", id: "9", label: "Calvin (@calvinhia_ai)", handle: "@calvinhia_ai" },
  { app: "youtube", id: "1", label: "Calvin Hia AI", handle: "Calvin Hia AI" },
  { app: "linkedin", id: "4", label: "Calvin Hia", pages: [{ id: "p1", label: "Dainami AI" }] },
  { app: "facebook", id: "5", label: "Calvin Hia", pages: [{ id: "f1", label: "Dainami AI" }, { id: "f2", label: "Other" }] },
  { app: "pinterest", id: "6", label: "calvinhia", pages: [] },
];

test("Connect accounts, Blotato: four steps, the only two notes, and Check key waits for a key", () => {
  const html = renderToStaticMarkup(React.createElement(Steps, { value: "", busy: false, hasKey: false, onChange: () => {}, onCheck: () => {} }));
  for (const t of ["Get Blotato", "Link your channels", "Copy your API key", "Paste your API key", "Check key", "Sign up"]) assert.ok(html.includes(t), t);
  assert.ok(html.includes("Affiliate link: we earn a commission, you pay the same."));
  assert.ok(html.includes("Needs a paid Blotato plan."));
  assert.equal((html.match(/<small>/g) ?? []).length, 2, "no other explanation lines");
  assert.equal((html.match(/home-primary/g) ?? []).length, 1, "one coral button");
  assert.equal((html.match(/class="pack-pic /g) ?? []).length, 12, "logos of the twelve apps NamiCut posts to");
  assert.match(html, /<button class="post-button" disabled="">Check key<\/button>/);
  const typed = renderToStaticMarkup(React.createElement(Steps, { value: "k", busy: false, hasKey: false, onChange: () => {}, onCheck: () => {} }));
  assert.match(typed, /<button class="post-button">Check key<\/button>/);
});

test("Connect accounts, Blotato: one row per account in app order; places where the app needs one", () => {
  const rows = rowsOf(found, undefined);
  assert.deepEqual(rows.map((r) => r.app), ["youtube", "facebook", "linkedin", "x", "pinterest"]);
  assert.deepEqual(placesOf(found[2]).map((p) => p.label), ["You", "Dainami AI"], "LinkedIn: you or a page");
  assert.deepEqual(placesOf(found[3]).map((p) => p.label), ["Dainami AI", "Other"], "Facebook: a page");
  // New connection: everything usable is on; Facebook gets its first page, LinkedIn posts as you, Pinterest without a board can't be on.
  assert.deepEqual(rows.map((r) => [r.app, r.on, r.place]), [["youtube", true, ""], ["facebook", true, "f1"], ["linkedin", true, ""], ["x", true, ""], ["pinterest", false, ""]]);
  const html = renderToStaticMarkup(React.createElement(Accounts, { rows, onSwitch: () => {}, onPlace: () => {} }));
  assert.equal((html.match(/role="switch"/g) ?? []).length, 5);
  assert.equal((html.match(/class="post-select"/g) ?? []).length, 3, "menus only for Facebook, LinkedIn, Pinterest");
  assert.ok(html.includes("@calvinhia_ai") && html.includes("Dainami AI") && html.includes("No boards"));
});

test("Connect accounts, Blotato: saved accounts keep their switch and place; Save stores what is on", () => {
  const saved = { facebook: [{ account: "5", label: "Calvin Hia", page: "f2", pageLabel: "Other" }], youtube: [{ account: "1", label: "Calvin Hia AI" }] };
  let rows = rowsOf(found, saved);
  assert.deepEqual(rows.filter((r) => r.on).map((r) => `${r.app}:${r.place}`), ["youtube:", "facebook:f2"]);
  rows = rows.map((r) => (r.app === "linkedin" ? { ...r, on: true, place: "p1" } : r.app === "youtube" ? { ...r, on: false } : r));
  assert.deepEqual(targetsOf(rows), {
    facebook: [{ account: "5", label: "Calvin Hia", page: "f2", pageLabel: "Other" }],
    linkedin: [{ account: "4", label: "Calvin Hia", page: "p1", pageLabel: "Dainami AI" }],
  });
  // After "Link more" the list reads again: rows already shown keep what the user set, new accounts wait for selection.
  const again = rowsOf([...found, { app: "tiktok", id: "7", label: "tt", handle: "@tt" }], saved, rows);
  assert.equal(again.find((r) => r.app === "youtube")!.on, false);
  assert.equal(again.find((r) => r.app === "linkedin")!.place, "p1");
  assert.equal(again.find((r) => r.app === "tiktok")!.on, false, "a newly linked account waits for selection");
});

test("Connect accounts, Blotato: a saved account the list no longer has stays as a row that needs reconnecting", () => {
  const saved = { youtube: [{ account: "1", label: "One" }], facebook: [{ account: "99", label: "Old", page: "f9", pageLabel: "Old page" }] };
  assert.equal(rowsOf(found, saved).some((r) => r.account.id === "99"), false, "a freshly typed key lists only what it has");
  const rows = rowsOf(found, saved, [], true);
  const lost = rows.find((r) => r.account.id === "99")!;
  assert.ok(lost.account.expired && lost.on && lost.account.label === "Old page");
  assert.deepEqual(targetsOf(rows).facebook, saved.facebook, "saved again as it was");
  const html = renderToStaticMarkup(React.createElement(Accounts, { rows: [lost], onSwitch: () => {}, onPlace: () => {} }));
  assert.ok(html.includes("Needs reconnect") && html.includes("Reconnect"));
  // It can be switched off, which removes it on Save; the choice survives the list reading again.
  assert.equal((html.match(/role="switch"/g) ?? []).length, 1);
  const off = rows.map((r) => (r.kept ? { ...r, on: false } : r));
  assert.equal(targetsOf(off).facebook, undefined);
  assert.equal(rowsOf(found, saved, off, true).find((r) => r.account.id === "99")!.on, false);
});

test("Connect accounts, Blotato: a saved page that is gone leaves its row off instead of moving to another page", () => {
  const saved = { facebook: [{ account: "5", label: "Five", page: "gone", pageLabel: "Old page" }], linkedin: [{ account: "4", label: "Four", page: "gone", pageLabel: "Old company" }] };
  const rows = rowsOf(found, saved);
  assert.equal(rows.find((r) => r.app === "facebook")!.on, false);
  assert.equal(rows.find((r) => r.app === "linkedin")!.on, false, "not silently moved to the personal profile");
  assert.equal(targetsOf(rows).facebook?.[0].unavailable, true);
});

test("Connect accounts, Blotato: Discord gets a channel menu, Google Business a location menu; none of them can be on without one", () => {
  const more: FoundAccount[] = [
    { app: "googlebusiness", id: "11", label: "Dainami Cafe", pages: [{ id: "accounts/1/locations/2", label: "Dainami Cafe" }] },
    { app: "discord", id: "9", label: "Dainami server", pages: [{ id: "d1", label: "#launches" }] },
    { app: "discord", id: "10", label: "Empty server", pages: [] },
    { app: "telegram", id: "8", label: "Dainami news", handle: "@dainaminews" },
    { app: "bluesky", id: "7", label: "calvin.bsky.social", handle: "@calvin.bsky.social" },
  ];
  const rows = rowsOf(more, undefined);
  assert.deepEqual(rows.map((r) => [r.app, r.on, r.place]), [["bluesky", true, ""], ["telegram", true, ""], ["discord", true, "d1"], ["discord", false, ""], ["googlebusiness", true, "accounts/1/locations/2"]]);
  assert.deepEqual(placesOf(more[1]).map((p) => p.label), ["#launches"], "no \"You\" choice: a channel is needed");
  const html = renderToStaticMarkup(React.createElement(Accounts, { rows, onSwitch: () => {}, onPlace: () => {} }));
  assert.equal((html.match(/class="post-select"/g) ?? []).length, 3, "menus only for the two Discord servers and Google Business");
  for (const t of ["Bluesky", "Telegram", "Discord", "Google Business", "#launches", "No channels", "@dainaminews"]) assert.ok(html.includes(t), t);
  assert.deepEqual(targetsOf(rows).discord, [{ account: "9", label: "Dainami server", page: "d1", pageLabel: "#launches" }]);
});

test("focus refresh never moves a selection to a different page or the personal profile", () => {
  for (const a of [found[2], found[3]]) {
    const page = a.pages![0];
    const saved = { [a.app]: [{ account: a.id, label: a.label, page: page.id, pageLabel: page.label }] };
    const before = rowsOf([a], saved, [], true);
    const lost = rowsOf([{ ...a, pages: a.pages!.slice(1) }], saved, before, true);
    assert.equal(lost[0].on, false);
    assert.equal(lost[0].place, page.id);
    assert.deepEqual(targetsOf(lost)[a.app], [{ account: a.id, label: a.label, page: page.id, pageLabel: page.label, unavailable: true }]);
    assert.ok(renderToStaticMarkup(React.createElement(Accounts, { rows: lost, onSwitch: () => {}, onPlace: () => {} })).includes("Unavailable"));
  }
});

test("saving a connection preserves distinct places, including changes during a refresh", () => {
  for (const app of ["facebook", "pinterest", "linkedin"] as const) {
    const places = [{ id: "a", label: "First" }, { id: "b", label: "Second" }];
    const account = { app, id: "11", label: "Studio", pages: places };
    const saved = { [app]: places.map(p => ({ account: "11", label: "Studio", page: p.id, pageLabel: p.label })) };
    const rows = rowsOf([account], saved, [], true);
    assert.deepEqual(targetsOf(rows), saved);
    rows[1].on = false;
    const next = rowsOf([{ ...account, pages: [...places].reverse() }], saved, rows, true);
    assert.deepEqual(targetsOf(next)[app]?.map(t => t.page), ["a"]);
  }
});

test("an off page that disappears cannot take a sibling’s place or its switch", () => {
  const account = found[3];
  const saved = { facebook: account.pages!.map(p => ({ account: account.id, label: account.label, page: p.id, pageLabel: p.label })) };
  const before = rowsOf([account], saved, [], true);
  before[0].on = false;
  const remaining = { ...account, pages: account.pages!.slice(1) };
  const after = rowsOf([remaining], saved, before, true);
  const again = rowsOf([remaining], saved, after, true);
  assert.equal(new Set(again.map(rowKey)).size, 2);
  assert.deepEqual(again.map(r => [r.place, r.on]), [["f1", false], ["f2", true]]);
  assert.deepEqual(targetsOf(again), { facebook: [saved.facebook[1]] });
  const html = renderToStaticMarkup(React.createElement(Accounts, { rows: again, onSwitch: () => {}, onPlace: () => {} }));
  assert.match(html, /aria-checked="true" aria-label="Post to Facebook/);
});

test("Several connections of one service are told apart; the only one keeps the service's name", () => {
  const blotato = (id: string, targets: Sender["targets"]): Sender => ({ id, kind: "blotato", name: "Blotato", url: "", authKind: "header", apps: [], targets, hasKey: true });
  const at = (label: string) => ({ account: label, label });
  const studio = blotato("a", { tiktok: [at("Studio (@sample.studio)")], youtube: [at("Studio (@sample.studio)")], x: [at("@sample.creator")] });
  const shop = blotato("b", { youtube: [at("Shop (@client.shop)")] });
  const hook: Sender = { id: "w", kind: "webhook", name: "My webhook", url: "https://example.com", authKind: "none", apps: ["x"], hasKey: false };
  assert.deepEqual(connectionNames([studio, hook]), { a: "Blotato", w: "Webhook" });
  assert.deepEqual(connectionNames([studio, shop, { ...shop, id: "c" }]), { a: "@sample.studio +1", b: "@client.shop", c: "@client.shop (2)" });
  assert.deepEqual(connectionNames([hook, { ...hook, id: "v", name: "Other" }]), { w: "My webhook", v: "Other" });
});

test("A saved key counts as set only at the web address it was saved for", () => {
  assert.equal(keyMoved("https://a.example/publish", "https://a.example/other?x=1"), false);
  assert.equal(keyMoved("https://a.example/publish", "https://b.example/publish"), true);
  assert.equal(keyMoved("https://a.example/publish", "https://a.example:8443/publish"), true);
});
