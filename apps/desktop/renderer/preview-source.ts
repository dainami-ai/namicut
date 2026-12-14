import { useSyncExternalStore } from "react";

/**
 * Which file the preview plays for each video: its light preview copy (Fast, once the copy is ready) or the
 * original (Full, or no copy yet). The choice only changes while paused, never mid-play. Picture and sound
 * use the same choice.
 */
export type PreviewQuality = "fast" | "full";
/** `required`: the preview's decoder can't play the original, so the copy plays in Full too. */
export type PreviewRow = { assetId: string; state: "waiting" | "making" | "ready" | "failed"; progress: number; error?: string; required?: boolean };

const KEY = "previewQuality";
let quality: PreviewQuality = readQuality();
let rows: PreviewRow[] = [];
let paused = false;
let playing = false;
let originals = false;
let copies = new Set<string>();
let required = new Set<string>();
let version = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

function readQuality(): PreviewQuality {
  try {
    return localStorage.getItem(KEY) === "full" ? "full" : "fast";
  } catch {
    return "fast";
  }
}
function commit() {
  if (playing) return;
  const all = quality === "fast" && !originals;
  const next = new Set(rows.filter((r) => r.state === "ready" && (all || r.required)).map((r) => r.assetId));
  const must = new Set(rows.filter((r) => r.required).map((r) => r.assetId));
  if (next.size === copies.size && [...next].every((id) => copies.has(id)) && must.size === required.size && [...must].every((id) => required.has(id))) return;
  copies = next;
  required = must;
  version++;
}

export function previewURL(assetId: string) {
  const id = encodeURIComponent(assetId);
  return copies.has(assetId) ? `nami-media://preview/${id}` : `nami-media://asset/${id}`;
}
/** Changes whenever any source choice changes (the sound plan rebuilds on it). */
export const previewSourceVersion = () => version;

export function setPreviewRows(next: PreviewRow[] | undefined, isPaused?: boolean) {
  rows = next ?? [];
  if (isPaused !== undefined) paused = isPaused;
  commit();
  notify();
}
export function setPreviewPlaying(value: boolean) {
  if (playing === value) return;
  playing = value;
  commit();
  notify();
}
export function setPreviewQuality(value: PreviewQuality) {
  quality = value;
  try {
    localStorage.setItem(KEY, value);
  } catch {}
  commit();
  notify();
}
/** Review captures read the originals; the editor is paused while they run. */
export function setPreviewOriginals(value: boolean) {
  originals = value;
  commit();
  notify();
}

export function usePreviewSource(assetId: string) {
  return useSyncExternalStore(subscribe, () => previewURL(assetId));
}
export function usePreviewVersion() {
  return useSyncExternalStore(subscribe, previewSourceVersion);
}
export function usePreviewQuality() {
  return useSyncExternalStore(subscribe, () => quality);
}
export function usePreviewRow(assetId: string) {
  return useSyncExternalStore(subscribe, () => rows.find((r) => r.assetId === assetId));
}
let summaryCache = { key: "", value: { total: 0, ready: 0, making: false, paused: false, index: 0 } };
/** "Making preview copies 1 of 3": the one being made, counted among those not ready when work began. */
export function usePreviewSummary() {
  return useSyncExternalStore(subscribe, () => {
    const key = JSON.stringify([rows.map((r) => r.state), paused]);
    if (key !== summaryCache.key) {
      const making = rows.findIndex((r) => r.state === "making");
      const ready = rows.filter((r) => r.state === "ready").length;
      summaryCache = { key, value: { total: rows.length, ready, making: making >= 0, paused, index: ready + 1 } };
    }
    return summaryCache.value;
  });
}

/**
 * Sharp when paused: in Fast, a video playing from its copy also keeps its original loaded on top. The original
 * shows only while paused and only once it shows the exact frame asked for; until then (and while playing or
 * dragging the playhead) the copy underneath shows, so there is never an empty picture.
 */
export function stillURL(assetId: string) {
  return copies.has(assetId) && !required.has(assetId) ? `nami-media://asset/${encodeURIComponent(assetId)}` : undefined;
}
/** The original can't be played here: its copy plays, or nothing until the copy is ready. */
export const previewRequired = (assetId: string) => required.has(assetId);
export function usePreviewStill(assetId: string) {
  return useSyncExternalStore(subscribe, () => stillURL(assetId));
}
export function showStill(o: { paused: boolean; stillAt: number | null; time: number }) {
  return o.paused && o.stillAt !== null && Math.abs(o.stillAt - o.time) < 1e-6;
}
