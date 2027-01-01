import React, { useState } from "react";
import type { MoveItem } from "./folder-tree";
import type { Folders } from "./use-folders";

const TYPE = "application/x-nami-project";
// The browser hides what is dragged until the drop, so the window remembers it to light up only places it can go.
let dragged: MoveItem | null = null;

/** Makes a video or folder draggable onto a folder. */
export function dragProps(item: MoveItem, off = false) {
  return {
    draggable: !off,
    onDragStart: (e: React.DragEvent) => {
      dragged = item;
      e.stopPropagation();
      e.dataTransfer.setData(TYPE, item.id);
      e.dataTransfer.effectAllowed = "move";
    },
    onDragEnd: () => { dragged = null; },
  };
}

/** Places to drop on. `over` is the folder under the pointer (null is the top level, undefined is none). */
export function useFolderDrop(folders: Folders, off: boolean) {
  const [over, setOver] = useState<string | null | undefined>(undefined);
  const zone = (to: string | null) => {
    const fits = (e: React.DragEvent) => !off && e.dataTransfer.types.includes(TYPE) && !!dragged && folders.tree.canMove(dragged, to);
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!fits(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setOver(to);
      },
      onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(undefined); },
      onDrop: (e: React.DragEvent) => {
        setOver(undefined);
        if (!fits(e)) return;
        e.preventDefault();
        e.stopPropagation();
        void folders.move(dragged!, to);
        dragged = null;
      },
    };
  };
  return { over, zone };
}
