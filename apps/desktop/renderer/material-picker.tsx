import React, { createContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MaterialsView, MaterialView } from "../materials-service";
import type { Asset } from "../../../packages/project-core/index";
import type { MaterialTarget, PlacedMaterial } from "../../../packages/project-core/material-place";
import { length } from "./materials-grid";

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
const clean = (e: unknown) => String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "");
type Kind = "all" | "video" | "image" | "audio";
const KINDS: [Kind, string][] = [["all", "All"], ["video", "Video"], ["image", "Image"], ["audio", "Audio"]];

/** What the full Page knows about Materials: the list (names and thumbnails of asset: chips) and Record material. */
export type PageMaterials = {
  view: MaterialsView | null;
  /** The project's files, for `asset:` refs to a file that isn't a Material (a style sound, a take). */
  assets?: Pick<Asset, "id" | "name" | "kind">[];
  /** Opens the Record window (Record material) aimed at a line or cell; the clip lands there. */
  record: (place: MaterialTarget) => void;
};
export const PageMaterialsContext = createContext<PageMaterials | null>(null);

/**
 * What a Page `asset:<id>` shows: its Material (also when the card has since swapped to a newer file, or back to an
 * older one after an undo), else the project file by its own name and kind, else nothing (the file is gone).
 */
export function pageItem(mats: PageMaterials | null, id: string): MaterialView | undefined {
  const items = mats?.view?.items ?? [];
  const item = items.find((i) => i.assetId === id) ?? items.find((i) => i.ids?.includes(id));
  if (item) return item;
  const a = mats?.assets?.find((x) => x.id === id);
  return a ? { assetId: a.id, name: a.name, kind: a.kind, index: null } : undefined;
}
export const placed = (m: Pick<MaterialView, "assetId" | "name" | "kind">): PlacedMaterial =>
  ({ assetId: m.assetId, name: m.name, kind: m.kind === "video" || m.kind === "image" || m.kind === "audio" ? m.kind : undefined });

/** Thumbnail of a Material at any size (video frame, image, ♪ for sound). */
export function MaterialThumb({ item, className }: { item: Pick<MaterialView, "assetId" | "kind" | "missing">; className?: string }) {
  return (
    <span className={className} aria-hidden>
      {item.missing ? null
        : item.kind === "image" ? <img src={media(item.assetId)} alt="" draggable={false} />
        : item.kind === "audio" ? <i>♪</i>
        : <video src={media(item.assetId) + "#t=0.5"} muted preload="metadata" playsInline />}
    </span>
  );
}

/** A Material shown big: video and sound play, images open full size. Click outside or Esc closes. */
export function MaterialPreview({ item, onClose }: { item: Pick<MaterialView, "assetId" | "kind" | "name">; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);
  return createPortal(
    <div className="page-lightbox mat-preview" role="dialog" aria-label={item.name} onClick={(e) => e.target === e.currentTarget && onClose()}>
      {item.kind === "image" ? <img src={media(item.assetId)} alt={item.name} onClick={onClose} />
        : item.kind === "audio" ? <audio src={media(item.assetId)} controls autoPlay />
        : <video src={media(item.assetId)} controls autoPlay playsInline />}
    </div>,
    document.body,
  );
}

/**
 * Add material: search, type chips and a 4-column grid of the project's Materials.
 * Add (or double-click) places the pick; Upload… adds a file to Materials and places it; Record… opens Record material.
 */
export function MaterialPicker({ projectId, view, onPick, onRecord, onClose }: {
  projectId: string;
  view: MaterialsView | null;
  onPick: (m: PlacedMaterial) => void;
  onRecord: () => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState(""), [kind, setKind] = useState<Kind>("all"), [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const ref = useRef<HTMLElement>(null);
  const items = (view?.items ?? []).filter((i) => !i.missing);
  const needle = q.trim().toLowerCase();
  const shown = items.filter((i) => (kind === "all" || i.kind === kind) && (!needle || i.name.toLowerCase().includes(needle)));
  const pick = (id = sel) => {
    const item = items.find((i) => i.assetId === id);
    if (item) { onPick(placed(item)); onClose(); }
  };
  useEffect(() => {
    ref.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
      else if (e.key === "Enter" && sel && !busy) { e.preventDefault(); pick(); }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [sel, busy, items.length]);
  async function upload() {
    setBusy(true);
    setError("");
    try {
      const got: { assetId: string; name: string; kind?: MaterialView["kind"] }[] = await window.nami.call("materialsAddNow", { projectId });
      if (got[0]) { onPick(placed(got[0])); onClose(); }
    } catch (e) {
      setError(clean(e));
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={ref} className="modal mat-dialog mat-picker" role="dialog" aria-modal="true" aria-label="Add material">
        <div className="mat-picker-head">
          <h3>Add material</h3>
          <button className="mat-picker-x" aria-label="Close" title="Close" onClick={onClose}>✕</button>
        </div>
        <div className="mat-panel mat-picker-tools">
          <div className="mat-tools">
            <input aria-label="Search materials" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="mat-chips" role="group" aria-label="Type">
            {KINDS.map(([k, label]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>)}
          </div>
        </div>
        <div className="mat-picker-grid" role="listbox" aria-label="Materials">
          {shown.map((item) => (
            <button key={item.assetId} role="option" aria-selected={sel === item.assetId} className="mat-picker-card"
              onClick={() => setSel(item.assetId)} onDoubleClick={() => pick(item.assetId)}>
              <span className="mat-thumb">
                <MaterialThumb item={item} className="mat-picker-media" />
                {item.kind !== "image" && !!item.duration && <span className="mat-len">{length(item.duration)}</span>}
              </span>
              <span className="mat-picker-name" title={item.name}>{item.name}</span>
            </button>
          ))}
          {!shown.length && <p className="mat-empty">{items.length ? "No matches." : view ? "No materials yet." : "Loading…"}</p>}
        </div>
        {error && <p className="mat-error" role="alert">{error}</p>}
        <div className="mat-dialog-actions mat-picker-foot">
          <button disabled={busy} onClick={() => void upload()}>{busy ? "Copying…" : "Upload…"}</button>
          <button className="mat-picker-rec" disabled={busy} onClick={() => { onClose(); onRecord(); }}><span aria-hidden />Record…</button>
          <span className="mat-picker-gap" />
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!sel || busy} onClick={() => pick()}>Add</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
