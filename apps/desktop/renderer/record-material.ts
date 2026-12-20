import type { MaterialTarget } from "../../../packages/project-core/material-place";

/**
 * Record material: opens the Record window aimed at Materials. `place` is the Page spot the clip lands on (a line or
 * a cell); none from a Materials panel (Materials only). `spot` names it on the window ("Proof"). The app's root listens and opens the window.
 */
export type RecordMaterial = { place?: MaterialTarget; spot?: string };
/** One opened Record material window: `session` goes through the capture and comes back on `materialRecorded`. */
export type RecordMaterialSession = RecordMaterial & { session: string };
const listeners = new Set<(o: RecordMaterial) => void>();
export function openRecordMaterial(o: RecordMaterial = {}) {
  for (const l of listeners) l(o);
}
export function onRecordMaterial(l: (o: RecordMaterial) => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/**
 * The open Page registers how to record "here": the top-bar Record on the Page records a Material onto the spot
 * the user was last in. Returns false when no Page is open (the caller records the film instead).
 */
let pageRecord: (() => void) | null = null;
export function onPageRecord(record: () => void) {
  pageRecord = record;
  return () => { if (pageRecord === record) pageRecord = null; };
}
export function recordOnPage() {
  if (!pageRecord) return false;
  pageRecord();
  return true;
}

/**
 * The Page spot a click or focus landed in: a table cell (`td[data-cell="r,c"]` inside a block) or the block's line.
 * Null outside any block.
 */
export function spotFromElement(el: Element | null): MaterialTarget | null {
  const block = el?.closest?.("[data-block-id]");
  const blockId = block?.getAttribute("data-block-id");
  if (!blockId) return null;
  const cell = el!.closest("td[data-cell]");
  const m = cell && block!.contains(cell) ? /^(\d+),(\d+)$/.exec(cell.getAttribute("data-cell") || "") : null;
  return m ? { kind: "cell", blockId, r: Number(m[1]), c: Number(m[2]) } : { kind: "line", blockId };
}

/**
 * A `materialRecorded` event for the open Record material window, or null. A clip from an earlier window (or from
 * before a film Record was opened) is still saved and placed by the app; only this window must not list it or move
 * its spot.
 */
export function clipForWindow(open: RecordMaterialSession | null, projectId: string | undefined, e: any) {
  if (!open || !e || e.type !== "materialRecorded" || !projectId || e.projectId !== projectId) return null;
  if (typeof e.session !== "string" || !e.session || e.session !== open.session) return null;
  return {
    clip: { assetId: String(e.assetId), name: String(e.name ?? ""), ...(e.cameraId ? { cameraId: String(e.cameraId) } : {}), ...(Array.isArray(e.audioIds)?{audioIds:e.audioIds as string[]}:{}) },
    // The next clip goes after this one (its empty line was replaced by the clip).
    place: open.place && e.place ? e.place as MaterialTarget : open.place,
  };
}

/**
 * Record material's teleprompter lives in the window only (never the film's `project.teleprompter`). It starts off
 * for each new Record material window and stays as set while that window is reopened between clips.
 */
export type MaterialPrompt = { session?: string; on: boolean; text?: string; source?: string; wpm?: number };
export type PromptSetting = { on?: boolean; text?: string; source?: string; wpm?: number };
export function materialPromptSetting(local: MaterialPrompt, session: string, film: PromptSetting | undefined): PromptSetting {
  return {
    ...film,
    ...(local.text !== undefined ? { text: local.text, source: local.source ?? "standalone" } : {}),
    ...(local.wpm ? { wpm: local.wpm } : {}),
    on: local.session === session && local.on,
  };
}
export function changeMaterialPrompt(local: MaterialPrompt, session: string, change: PromptSetting): MaterialPrompt {
  const on = change.on ?? (local.session === session && local.on);
  return { ...local, ...change, session, on };
}

/** Record material's microphone: on by default with the last-used device, remembered (the film Record keeps its own). */
export const MATERIAL_MIC_KEY = "namicut.quickCapture.mic";
export type MaterialMic = { on: boolean; id: string };
export function readMaterialMic(get: (key: string) => string | null): MaterialMic {
  return { on: get(MATERIAL_MIC_KEY) !== "off", id: get(MATERIAL_MIC_KEY + "Id") || "" };
}
export function writeMaterialMic(set: (key: string, value: string) => void, mic: MaterialMic) {
  set(MATERIAL_MIC_KEY, mic.on ? "on" : "off");
  set(MATERIAL_MIC_KEY + "Id", mic.id);
}
