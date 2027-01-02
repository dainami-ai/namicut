import type { Catalog } from "../../../packages/project-core/catalog";

// Kept on this computer only. Like home-index, these are hints for what to show first:
// the workspace stays the source of truth and unreadable storage is ignored.
const FOLDERS = "nami.home.folders.v1", OPENED = "nami.home.opened.v1", KEEP = 50;

function read(key: string): any {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Full or unavailable. */ }
}

/** The last workspace's folders, so Home opens with its piles instead of flashing every video. */
export function rememberFolders(workspace: string, catalog: Catalog) {
  const { requests, ...display } = catalog;
  write(FOLDERS, { workspace, catalog:display });
}
export function previousFolders(workspace: string): Catalog | null {
  const saved = read(FOLDERS), c = saved?.catalog;
  const ok = workspace && saved?.workspace === workspace && Array.isArray(c?.folders) && c.projects && typeof c.projects === "object" &&
    c.folders.every((f: any) => typeof f?.id === "string" && typeof f.name === "string" && (f.parentId === null || typeof f.parentId === "string"));
  return ok ? c : null;
}

/** When each video was last opened here (video id to time). */
export function openedTimes(workspace: string): Record<string, string> {
  const rows = read(OPENED)?.[workspace];
  return rows && typeof rows === "object" ? Object.fromEntries(Object.entries(rows).filter((r): r is [string, string] => typeof r[1] === "string")) : {};
}
export function noteOpened(workspace: string, id: string, time = new Date().toISOString()) {
  const all = read(OPENED);
  const rows = Object.entries({ ...openedTimes(workspace), [id]: time }).sort((a, b) => b[1].localeCompare(a[1])).slice(0, KEEP);
  write(OPENED, { ...(all && typeof all === "object" ? all : {}), [workspace]: Object.fromEntries(rows) });
}
