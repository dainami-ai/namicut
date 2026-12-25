import type { Motion, Project } from "../project-core";
import type { LibraryItem } from "./catalogue";

export function needsGraphicFit(item: Pick<LibraryItem, "width" | "height">, canvas: Project["canvas"]) {
  return !!item.width && !!item.height && Math.abs(item.width / item.height - canvas.width / canvas.height) > .01;
}

export function graphicControls(motion: Motion) {
  return motion.package?.variables ?? Object.entries(motion.parameters).map(([id, value]) =>
    ({ id, type: typeof value, default: value, label: id }));
}
