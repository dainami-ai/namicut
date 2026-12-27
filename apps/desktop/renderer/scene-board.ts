import { useCallback, useEffect, useRef, useState } from "react";
import type { Command, Project, Scene } from "../../../packages/project-core/index";
import type { Page } from "../../../packages/project-core/page";
import { sceneBoard, syncScenes, tableRowIds, type SceneBoard } from "../../../packages/project-core/scenes";
import { onApp } from "./app-events";

/**
 * The Page's scene board for the open project. While `active` (Record or the Scenes panel is open) it syncs the
 * scenes from the board, again after every Page save. Renames and reorders are written back to the board rows.
 */
export function useSceneBoard(project: Project | null, active: boolean, edit: (c: Command) => Promise<any>) {
  const [board, setBoard] = useState<SceneBoard | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const id = project?.id;
  const load = useCallback(async () => {
    if (!id) return null;
    try {
      const page: Page = await window.nami.call("pageRead", { projectId: id });
      if (projectRef.current?.id !== id) return null;
      const next = sceneBoard(page);
      setBoard(next);
      return next;
    } catch {
      return null;
    }
  }, [id]);
  useEffect(() => {
    if (!active || !id) return;
    let alive = true;
    const sync = async () => {
      const next = await load();
      const p = projectRef.current;
      // Only send when something would change, so opening Record never adds an undo step for nothing.
      if (alive && next && p && syncScenes(structuredClone(p), next)) await edit({ type: "scenesSync", board: next }).catch(() => {});
    };
    void sync();
    const off = onApp((e: any) => {
      if (e.type === "page" && e.projectId === id) void sync();
    });
    return () => {
      alive = false;
      off();
    };
  }, [active, id]);
  /** Writes the board's table, retrying once if the Page changed meanwhile. */
  const writeTable = useCallback(async (change: (rows: string[][], ids: string[], head: string[]) => { rows: string[][]; ids: string[] } | null) => {
    if (!id || !board) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const page: Page = await window.nami.call("pageRead", { projectId: id });
      const block = page.blocks.find((b) => b.id === board.blockId);
      if (!block?.rows) return false;
      const header = block.rows.slice(0, 1), data = block.rows.slice(1);
      const next = change(data.map((r) => [...r]), tableRowIds(block), block.rows[0]);
      if (!next) return true;
      const blocks = page.blocks.map((b) => (b.id === block.id ? { ...b, rows: [...header, ...next.rows], rowIds: next.ids } : b));
      try {
        await window.nami.call("pageSave", { projectId: id, version: page.version, madeFor: page.madeFor, blocks });
        return true;
      } catch {
        /* Stale: read again once. */
      }
    }
    return false;
  }, [id, board]);
  /** A board with a Scene/Name/Title column gets the new name written into the row too. */
  const renameRow = useCallback(async (scene: Scene, name: string) => {
    if (!board?.nameColumn || !scene.board || scene.board.blockId !== board.blockId) return true;
    try {
      return await writeTable((rows, ids, head) => {
        const col = head.findIndex((h) => /^(scene|name|title)$/i.test(h.trim()));
        const i = ids.indexOf(scene.board!.rowId);
        if (col < 0 || i < 0 || rows[i][col] === name) return null;
        rows[i][col] = name;
        return { rows, ids };
      });
    } catch {
      return false;
    }
  }, [board, writeTable]);
  /** Puts the board rows in the scenes' new order. Rows without a scene keep their place. */
  const reorderRows = useCallback(async (scenes: Scene[]) => {
    if (!board) return true;
    try {
      return await writeTable((rows, ids) => {
        const order = scenes.filter((s) => s.board?.blockId === board.blockId).map((s) => ids.indexOf(s.board!.rowId)).filter((i) => i >= 0);
        const slots = [...order].sort((a, b) => a - b);
        if (order.every((v, i) => v === slots[i])) return null;
        const nextRows = rows.map((r) => r), nextIds = [...ids];
        slots.forEach((slot, i) => {
          nextRows[slot] = rows[order[i]];
          nextIds[slot] = ids[order[i]];
        });
        return { rows: nextRows, ids: nextIds };
      });
    } catch {
      return false;
    }
  }, [board, writeTable]);
  return { board, reload: load, renameRow, reorderRows };
}
