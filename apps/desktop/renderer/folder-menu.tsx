import React from "react";
import { ActionIcon, MenuShell, SubmenuItem, type MenuAnchor } from "./project-menu";
import type { Folder, MoveItem } from "./folder-tree";
import type { Folders } from "./use-folders";

/** "Move to folder ▸": every folder with its full path. Places it can't go are off. */
export function MoveToItem({ item, folders, busy, onDone }: { item: MoveItem; folders: Folders; busy?: boolean; onDone: () => void }) {
  const { tree } = folders;
  const rows: Folder[] = [];
  const walk = (parentId: string | null) => { for (const f of tree.children(parentId)) { if (f.id === item.id) continue; rows.push(f); walk(f.id); } };
  walk(null);
  if (!tree.folders.length) return null;
  return (
    <SubmenuItem icon="move-folder" label="Move to folder" disabled={busy}>
      {[...rows.map((f) => ({ id: f.id as string | null, name: tree.path(f.id) })), { id: null, name: "Projects (no folder)" }].map((f) => (
        <button key={f.id ?? "none"} role="menuitem" title={f.name} disabled={!tree.canMove(item, f.id)}
          onClick={() => { onDone(); void folders.move(item, f.id); }}>
          <ActionIcon name="folder" /><span>{f.name}</span>
        </button>
      ))}
    </SubmenuItem>
  );
}

/** A folder's menu, the same from a pile on Home and from its sidebar row. */
export function FolderMenu({ folder, anchor, folders, busy, onClose, onNewVideo, onNewFolder, onRename, onRemove }: {
  folder: Folder;
  anchor: MenuAnchor;
  folders: Folders;
  busy?: boolean;
  onClose: () => void;
  onNewVideo: () => void;
  onNewFolder: () => void;
  onRename: () => void;
  onRemove: () => void;
}) {
  const act = (fn: () => void) => () => { onClose(); fn(); };
  return (
    <MenuShell label={`${folder.name} options`} anchor={anchor} onClose={onClose}>
      <button role="menuitem" disabled={busy} onClick={act(onNewVideo)}><ActionIcon name="pencil" /><span>New video in folder</span></button>
      <button role="menuitem" disabled={busy} onClick={act(onNewFolder)}><ActionIcon name="folder" /><span>New folder inside</span></button>
      <button role="menuitem" disabled={busy} onClick={act(onRename)}><ActionIcon name="pencil" /><span>Rename</span></button>
      <MoveToItem item={{ kind: "folder", id: folder.id }} folders={folders} busy={busy} onDone={onClose} />
      <hr />
      <button role="menuitem" disabled={busy} title="Moves its projects and subfolders up one level. No files are deleted." onClick={act(onRemove)}>
        <ActionIcon name="folder" /><span>Remove folder, keep projects</span>
      </button>
    </MenuShell>
  );
}
