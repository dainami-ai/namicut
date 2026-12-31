/**
 * The page may ask Chromium for permissions (camera, notifications, …). NamiCut asks for its devices itself, so the
 * page gets none of them, except full screen (the videos' own ⤢ buttons) and writing text to the clipboard (every
 * Copy button: the hand list, the Post tab, the Page). Reading the clipboard stays refused.
 */
export function allowPagePermission(permission: string) {
  return permission === "fullscreen" || permission === "clipboard-sanitized-write";
}

export type MenuItem = { role?: string; label?: string; accelerator?: string; registerAccelerator?: boolean; type?: "separator"; submenu?: MenuItem[]; click?: () => void };

/**
 * The app menu: Electron's default menu, except View's "Toggle Full Screen" (⌃⌘F) becomes "Full screen video".
 * The key reaches the page (registerAccelerator: false) so the editor can open full screen from a real key press.
 * The green window button still makes the window full screen.
 */
export function appMenuTemplate(name: string, fullScreenVideo: () => void, isMac = process.platform === "darwin"): MenuItem[] {
  return [
    ...(isMac ? [{ label: name, role: "appMenu" }] : []),
    { role: "fileMenu" },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { label: "Full screen video", accelerator: isMac ? "Cmd+Ctrl+F" : "Ctrl+Shift+F", registerAccelerator: false, click: fullScreenVideo },
      ],
    },
    { role: "windowMenu" },
  ];
}
