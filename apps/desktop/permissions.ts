/**
 * The page may ask Chromium for permissions (camera, notifications, …). NamiCut asks for its devices itself, so the
 * page gets none of them, except full screen: the Publish, Library and Page videos' own ⤢ buttons and the editor's
 * full screen video use it.
 */
export function allowPagePermission(permission: string) {
  return permission === "fullscreen";
}

export type MenuItem = { id?: string; role?: string; label?: string; accelerator?: string; registerAccelerator?: boolean; type?: "separator" | "checkbox"; checked?: boolean; submenu?: MenuItem[]; click?: (item: { checked?: boolean }) => void };

/**
 * The app menu: Electron's default menu, except View's "Toggle Full Screen" (⌃⌘F) becomes "Full screen video".
 * The key reaches the page (registerAccelerator: false) so the editor can open full screen from a real key press.
 * The green window button still makes the window full screen. View → "Use old player" (next to the developer
 * tools, kept for one release) switches the preview back to the media-tag player.
 */
export function appMenuTemplate(name: string, fullScreenVideo: () => void, isMac = process.platform === "darwin", oldPlayer: (on: boolean) => void = () => {}): MenuItem[] {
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
        { id: "old-player", label: "Use old player", type: "checkbox", checked: false, click: (item) => oldPlayer(!!item.checked) },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { label: "Full screen video", accelerator: "Cmd+Ctrl+F", registerAccelerator: false, click: fullScreenVideo },
      ],
    },
    { role: "windowMenu" },
  ];
}
