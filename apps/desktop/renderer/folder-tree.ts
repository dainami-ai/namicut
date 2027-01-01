import type { Catalog } from "../../../packages/project-core/catalog";

export type Folder = Catalog["folders"][number];
/** What is dragged or moved: a video or a folder. */
export type MoveItem = { kind: "project" | "folder"; id: string };
export type FolderTree<P extends { id: string } = { id: string }> = ReturnType<typeof folderTree<P>>;

/**
 * Folders and the videos in them. null is the top level. A damaged list never hides anything: a folder whose
 * parent is missing sits at the top, a loop is cut, and a video in a missing folder (or one with no id) is in no folder.
 */
export function folderTree<P extends { id: string }>(catalog: Catalog, projects: P[]) {
  // One folder per id: everything below relies on it.
  const byId = new Map(catalog.folders.filter((f) => f.id).map((f) => [f.id, { ...f }]));
  const folders = [...byId.values()];
  for (const f of folders) {
    if (!f.parentId || !byId.has(f.parentId)) f.parentId = null;
    const seen = new Set([f.id]);
    for (let p = f.parentId; p; p = byId.get(p)?.parentId || null) {
      if (seen.has(p)) { f.parentId = null; break; }
      seen.add(p);
    }
  }
  const inside = new Map<string | null, Folder[]>(), held = new Map<string | null, P[]>();
  const add = <T,>(map: Map<string | null, T[]>, key: string | null, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  for (const f of folders) add(inside, f.parentId, f);
  const at = new Map<string, string | null>();
  for (const p of projects) {
    const id = catalog.projects[p.id], place = id && byId.has(id) ? id : null;
    at.set(p.id, place);
    add(held, place, p);
  }
  const children = (id: string | null) => inside.get(id) ?? [];
  const direct = (id: string | null) => held.get(id) ?? [];
  const all = (id: string): P[] => [...direct(id), ...children(id).flatMap((f) => all(f.id))];
  /** The folders above this one, from the top. */
  const trail = (id: string) => {
    const above: Folder[] = [];
    for (let f = byId.get(byId.get(id)?.parentId || ""); f; f = byId.get(f.parentId || "")) above.unshift(f);
    return above;
  };
  return {
    folders, children, direct, all, trail,
    get: (id: string) => byId.get(id),
    /** "Work / Clients / Acme" */
    path: (id: string) => [...trail(id), byId.get(id)].map((f) => f?.name).join(" / "),
    folderOf: (projectId: string) => byId.get(at.get(projectId) || ""),
    /** Somewhere new, and never a folder inside itself. */
    canMove(item: MoveItem, to: string | null) {
      if (to && !byId.has(to)) return false;
      if (item.kind === "project") return at.has(item.id) && at.get(item.id) !== to;
      const f = byId.get(item.id);
      return !!f && f.parentId !== to && to !== f.id && !(to && trail(to).includes(f));
    },
  };
}

/** Newest first by the later of last opened here and last edited. */
export function recentFirst<P extends { id: string; updatedAt?: string }>(projects: P[], opened: Record<string, string>): P[] {
  const time = (p: P) => { const a = opened[p.id] || "", b = p.updatedAt || ""; return a > b ? a : b; };
  return [...projects].sort((a, b) => time(b).localeCompare(time(a)));
}
