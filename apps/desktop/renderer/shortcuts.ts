type Modifiers = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

export function shortcutsFor(platform: string) {
  const mac = platform.startsWith("Mac");
  return {
    mac,
    label: (key: string, shift = false) =>
      mac ? (shift ? "⇧⌘" : "⌘") + key : (shift ? "Ctrl+Shift+" : "Ctrl+") + key,
    ariaModifier: mac ? "Meta" : "Control",
    primary: (e: Modifiers) => !e.altKey && !e.shiftKey &&
      (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey),
    fullScreenLabel: mac ? "Cmd Ctrl F" : "Ctrl Shift F",
    fullScreen: (e: Modifiers) => e.ctrlKey && !e.altKey &&
      (mac ? e.metaKey && !e.shiftKey : e.shiftKey && !e.metaKey),
  };
}

export const shortcuts = shortcutsFor(globalThis.navigator?.platform ?? "");
