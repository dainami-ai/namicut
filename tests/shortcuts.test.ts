import assert from "node:assert/strict";
import test from "node:test";
import { appMenuTemplate } from "../apps/desktop/permissions";
import { shortcutsFor } from "../apps/desktop/renderer/shortcuts";

for (const platform of ["MacIntel", "Win32", "Linux x86_64"]) {
  test(platform + " uses the same shortcut modifiers for display and input", () => {
    const mac = platform === "MacIntel";
    const keys = shortcutsFor(platform);
    const primary = { metaKey: mac, ctrlKey: !mac, altKey: false, shiftKey: false };
    assert.equal(keys.label("K"), mac ? "⌘K" : "Ctrl+K");
    assert.equal(keys.label("Z", true), mac ? "⇧⌘Z" : "Ctrl+Shift+Z");
    assert.equal(keys.ariaModifier, mac ? "Meta" : "Control");
    assert.ok(keys.primary(primary));
    assert.ok(!keys.primary({ ...primary, metaKey: !mac, ctrlKey: mac }));
    assert.ok(!keys.primary({ ...primary, altKey: true }));
    assert.ok(!keys.primary({ ...primary, shiftKey: true }));
    assert.ok(!keys.primary({ ...primary, ctrlKey: true, metaKey: true }));
    const full = { ...primary, ctrlKey: true, shiftKey: !mac };
    assert.equal(keys.fullScreenLabel, mac ? "Cmd Ctrl F" : "Ctrl Shift F");
    const view = appMenuTemplate("NamiCut", () => {}, mac).find(m => m.label === "View");
    const video = view?.submenu?.find(m => m.label === "Full screen video");
    assert.equal(video?.accelerator, keys.fullScreenLabel.replaceAll(" ", "+"));
    assert.equal(video?.registerAccelerator, false);
    assert.ok(keys.fullScreen(full));
    assert.ok(!keys.fullScreen(primary));
    assert.ok(!keys.fullScreen({ ...full, altKey: true }));
  });
}
