import { onApp } from "./app-events";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Catalog } from "../../../packages/project-core/catalog";
import { folderTree, type FolderTree, type MoveItem } from "./folder-tree";
import { previousFolders, rememberFolders } from "./home-memory";
import type { ProjectRow } from "./workspace-home";

export type Folders = {
  /** False until the folders are known (read now, or remembered from last time). */
  ready: boolean;
  tree: FolderTree<ProjectRow>;
  /** Each resolves to true when it was saved; the app shows the reason when it was not. */
  create: (name: string, parentId: string | null) => Promise<boolean>;
  rename: (id: string, name: string) => Promise<boolean>;
  move: (item: MoveItem, to: string | null) => Promise<boolean>;
  remove: (id: string) => Promise<boolean>;
  /** Puts a video that was only just made in a folder. */
  file: (projectId: string, folderId: string) => Promise<boolean>;
};

const NONE: Catalog = { folders: [], projects: {} };

/** The workspace's folders, kept once for Home and the sidebar. `projects` are the ones not archived. */
export function useFolders(workspace: string, projects: ProjectRow[], active: boolean, send: (m: string, a?: any) => Promise<any>): Folders {
  const [read, setRead] = useState<{ workspace: string; catalog: Catalog } | null>(null);
  const remembered = useMemo(() => previousFolders(workspace), [workspace]);
  const request = useRef(0), now = useRef(workspace);
  now.current = workspace;
  function keep(root: string, catalog: Catalog) {
    if (now.current !== root) return;
    setRead({ workspace: root, catalog });
    rememberFolders(root, catalog);
  }
  const ids = projects.map((p) => p.id).join("|");
  useEffect(() => {
    if (!workspace || !active) return;
    const load = async () => {
      const mine = ++request.current, value = await send("catalog");
      if (mine !== request.current || now.current !== workspace) return;
      if (value) keep(workspace, value);
      // Folders could not be read: list every video rather than hide any.
      else setRead((was) => was?.workspace === workspace ? was : { workspace, catalog: NONE });
    };
    const refresh = () => void load();
    refresh();
    window.addEventListener("focus", refresh);
    const stop = onApp(e => { if (e.type === "catalogChanged") refresh(); });
    return () => { stop(); window.removeEventListener("focus", refresh); };
  }, [workspace, active, ids]);
  const catalog = read?.workspace === workspace ? read.catalog : remembered;
  const tree = useMemo(() => folderTree(catalog ?? NONE, projects), [catalog, projects]);
  async function organize(command: any) {
    const root = workspace, value = await send("organize", {...command, generation:catalog?.generation ?? 0});
    if (!value) return false;
    request.current++; // A list read before this change is out of date.
    keep(root, value);
    return true;
  }
  return {
    ready: !!catalog, tree,
    create: (name, parentId) => organize({ type: "folder", name, parentId }),
    rename: (id, name) => organize({ type: "folder", id, name, parentId: tree.get(id)?.parentId ?? null }),
    move: async (item, to) => tree.canMove(item, to) && organize(item.kind === "project"
      ? { type: "moveProject", id: item.id, parentId: to }
      : { type: "folder", id: item.id, name: tree.get(item.id)!.name, parentId: to }),
    remove: (id) => organize({ type: "deleteFolder", id }),
    file: (projectId, folderId) => organize({ type: "moveProject", id: projectId, parentId: folderId }),
  };
}
