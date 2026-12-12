import type { MaterialTarget } from "../../../packages/project-core/material-place";

/**
 * Record material: opens the Record window aimed at Materials. `place` is the Page spot the clip lands on (a line or
 * a cell); none from a Materials panel (Materials only). `spot` names it on the window ("Proof"). The app's root listens and opens the window.
 */
export type RecordMaterial = { place?: MaterialTarget; spot?: string };
const listeners = new Set<(o: RecordMaterial) => void>();
export function openRecordMaterial(o: RecordMaterial = {}) {
  for (const l of listeners) l(o);
}
export function onRecordMaterial(l: (o: RecordMaterial) => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
