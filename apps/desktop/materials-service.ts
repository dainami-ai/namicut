import { words } from "../../packages/project-core/platform-words";
import { checkOperation } from '../../packages/project-core/operation-scope';
import { promises as fs } from "node:fs";
import path from "node:path";
import { uid, type Asset, type Project } from "../../packages/project-core/index";
import { MATERIALS_LIMIT, pairName, readMaterials, replaceMaterials, splitRecordedPairs, updateMaterials, suggestedFilm, takeFilm, type Materials, type MaterialEntry, type MaterialSource } from "../../packages/project-core/materials";
import { clipName, nextTarget, placeMaterialsOps, type MaterialTarget, type PlacedMaterial } from "../../packages/project-core/material-place";
import { addPageFile, editPage, pageAssetIds, readPage, repointPage } from "../../packages/project-core/project-home";
import { applyPageOps, attachToCell, newId } from "../../packages/project-core/page";
import { approvedFile, assetRoots } from "../../packages/project-core/asset-roots";
import type { CaptureRole } from "../../packages/project-core/capture-take";
import { appKind, classifyMedia, filmIds, sortOlderMedia } from "../../packages/project-core/media-buckets";
import { searchIndexes, normalize, type SourceIndex } from "../../packages/project-core/source-index";
import { binary, run, type ProjectStore } from "../../packages/project-core/store";
import { checkFramesArgs, sourceFrames } from "./source-frames";
import type { IndexStatus, SourceIndexer } from "./source-indexer";

/** A file being copied into a project (big files on Nami Cloud take minutes). */
export type Copy = { id: string; kind: "film" | "material"; name: string; bytes: number; total: number; error?: string };
export type FilmJob = { state: "transcribing" | "failed"; message: string; percent?: number };
export type MaterialView = {
  assetId: string; name: string; kind?: Asset["kind"]; duration?: number; width?: number; height?: number;
  missing?: boolean; index: IndexStatus | null;
  /** On the timeline. */
  used?: boolean;
  /** "user", "recorded" or an agent's name (Details → Added by). */
  by?: string; addedAt?: string; bytes?: number;
  /** Files recorded with it (camera, microphone) that drop with it as one linked set. */
  with?: string[];
  /** The camera video of its set (the card shows a small face): the one recorded as the camera. */
  cameraId?: string;
  /** The other card of a screen + camera recording (shown side by side; "with its pair" adds both in sync). */
  pair?: string;
  /** Which card of the pair this is. */
  role?: "screen" | "camera";
  /** Sound recorded with it (the camera's microphone) and the picture's start, on the recorder's clock: the preview plays them together. */
  sounds?: { assetId: string; offset: number }[]; offset?: number;
  /** Every file this card has used (its file and the ones it replaced): Page `asset:` refs to any of them show it. */
  ids?: string[];
};
export type FilmView = {
  assetId: string; name: string; duration: number; width?: number; height?: number; fps?: number; bytes?: number;
  words: number; missing?: boolean; job?: FilmJob;
  /** True when the filmed video currently sits on the Screen lane instead of the Camera lane. */
  onScreenLane?: boolean;
};
/** `suggested`: with no film set, the footage on the timeline the card offers to use (never saved until the user says so). */
export type MaterialsView = { version: number; film: FilmView | null; suggested: FilmView | null; items: MaterialView[]; copying: Copy[] };

type Deps = {
  /** A store bound to one project (loads it hidden if needed). */
  viewFor: (projectId: string) => Promise<ProjectStore>;
  emit: (event: unknown) => void;
  indexer: SourceIndexer;
  /** Native file picker; null when cancelled. */
  pick: (title: string, multiple: boolean, kind: "film" | "material") => Promise<string[] | null>;
  /** Transcribes one asset with the local model and commits the words (one undo step). */
  transcribe: (view: ProjectStore, assetId: string, modelId: string | undefined, notify: (message: string) => void, manual?: boolean) => Promise<void>;
  /** Swaps the media under the edit (Replace footage); returns the new asset id. */
  replace: (view: ProjectStore, oldAssetId: string, file: string, pickedInApp: boolean) => Promise<string>;
  /** Moves a file or folder to the Trash. */
  trash: (file: string) => Promise<void>;
};

const fpsCache = new Map<string, number>();
const percentOf = (message: string) => Number(/(\d+)%/.exec(message)?.[1] ?? NaN);

/** The Page's Filmed video card and Materials tray: copies, the list, indexing and the agent source tools. */
export class MaterialsService {
  private copies = new Map<string, Copy[]>();
  private filmJobs = new Map<string, FilmJob>();
  constructor(private readonly d: Deps) {}

  pending(projectId:string) {
    return !!this.copies.get(projectId)?.some(copy=>!copy.error) || this.filmJobs.get(projectId)?.state==="transcribing";
  }

  private changed(projectId: string, extra: Record<string, unknown> = {}) {
    this.d.emit({ type: "materials", projectId, ...extra });
  }
  private job(view: ProjectStore, asset: Asset, file: string) {
    return { projectId: view.project!.id, directory: view.directory, file, asset: { id: asset.id, name: asset.name, kind: asset.kind as "video" | "audio" | "image", duration: asset.duration, hasAudio: asset.hasAudio } };
  }

  /**
   * Materials as stored, after the one-time sort of an older project's imported files.
   * `fresh`: files being added right now; the sort leaves them to the caller (their name, who added them, their set).
   */
  private async listed(view: ProjectStore, fresh: string[] = []): Promise<Materials> {
    const m = await this.paired(view, await readMaterials(view.directory));
    if (m.sorted) return m;
    const s = sortOlderMedia(view.project!, m);
    // Never past the Materials limit (room left for the files being added): the rest stay unlisted.
    const room = Math.max(0, MATERIALS_LIMIT - m.materials.length - fresh.length);
    const add = s.add.filter((id) => !fresh.includes(id)).slice(0, room);
    try {
      const next = await updateMaterials(view.directory, [{ op: "add", assetIds: add }, { op: "sorted", was: s.was }]);
      if (add.length) console.log(`[materials] ${view.project!.id}: sorted ${add.length} imported files into Materials`);
      return next;
    } catch (e) {
      // A sort that can't be saved is skipped for good, so Materials keep working.
      console.warn(`[materials] ${view.project!.id}: couldn't sort older files`, e);
      return updateMaterials(view.directory, [{ op: "sorted" }]);
    }
  }
  /**
   * Older screen + camera recordings become two cards (see splitRecordedPairs), saved once; the Page gets the camera
   * right after each place that shows the screen. Never blocks Materials when it can't be saved.
   */
  private splitFailed = new Map<string, string>();
  private async paired(view: ProjectStore, m: Materials): Promise<Materials> {
    const split = splitRecordedPairs(m, view.project!.assets);
    if (!split.pairs.length) return m;
    // A split that couldn't be saved is not retried (and not logged) on every refresh; a changed list tries again.
    const key = `${m.version}:${JSON.stringify(split.pairs)}`;
    if (this.splitFailed.get(view.project!.id) === key) return m;
    try {
      const next = await replaceMaterials(view.directory, m.version, split.materials);
      if (!next) return readMaterials(view.directory);
      console.log(`[materials] ${view.project!.id}: showed the camera of ${split.pairs.length} recording(s) as its own card`);
      await this.pairOnPage(view, split.pairs).catch((e) => console.warn(`[materials] ${view.project!.id}: couldn't add the camera to the Page`, e));
      return next;
    } catch (e) {
      console.warn(`[materials] ${view.project!.id}: couldn't split recordings into screen and camera`, e);
      this.splitFailed.set(view.project!.id, key);
      return m;
    }
  }
  /** Puts each pair's camera on the Page right after its screen (a block after the block, a chip after the chip). */
  private async pairOnPage(view: ProjectStore, pairs: { screen: string; camera: string }[]) {
    for (let i = 0; ; i++) {
      const page = await readPage(view.directory);
      const p = view.project!, m = await readMaterials(view.directory);
      const name = (id: string) => m.materials.find((x) => x.assetId === id)?.name || "";
      const ops: import("../../packages/project-core/page").PageOp[] = [];
      const added = new Set<string>();
      for (const { screen, camera } of pairs) {
        const ref = `asset:${screen}`, cam = `asset:${camera}`, kind = p.assets.find((a) => a.id === camera)?.kind;
        if (kind !== "video") continue;
        for (const b of page.blocks) {
          if (b.path === ref && !added.has(cam) && !page.blocks.some((x) => x.path === cam) && added.add(cam))
            ops.push({ op: "add", after: b.id, block: { type: "video", path: cam, name: name(camera).slice(0, 500), caption: "", id: newId() } });
          let table = b;
          for (const f of b.files ?? [])
            if (f.paths.includes(ref) && !f.paths.includes(cam)) {
              const patch = attachToCell(table, f.r, f.c, cam);
              table = { ...table, ...patch };
              ops.push({ op: "update", id: b.id, patch });
            }
        }
      }
      if (!ops.length) return;
      try {
        const next = await editPage(view.directory, ops, page.version, { by: "user" });
        this.d.emit({ type: "page", projectId: p.id, version: next.version });
        return;
      } catch (e) {
        if (i >= 4 || !/changed/i.test(String(e))) throw e;
      }
    }
  }
  /** The asset an entry shows: its file, or (after an undone swap) the newest earlier file still in the project. */
  private static resolve(p: Pick<Project, "assets">, entry: MaterialEntry) {
    for (const id of [entry.assetId, ...[...(entry.was ?? [])].reverse()]) {
      const asset = p.assets.find((a) => a.id === id);
      if (asset) return asset;
    }
    return undefined;
  }

  async view(projectId: string): Promise<MaterialsView> {
    const view = await this.d.viewFor(projectId);
    const p = view.project!, m = await this.listed(view);
    const used = new Set(p.clips.flatMap(c => [c.assetId, c.denoise?.voiceId]));
    const items: MaterialView[] = [];
    for (const entry of m.materials) {
      const asset = MaterialsService.resolve(p, entry);
      const meta = { addedAt: entry.addedAt, ...(entry.by ? { by: entry.by } : {}) };
      // An undone import took the file record away: the card goes too (redo brings it back).
      if (!asset && !(entry.was?.length)) continue;
      if (!asset) { items.push({ assetId: entry.assetId, name: entry.name || "Missing file", missing: true, index: null, ...meta, ...(entry.was?.length ? { ids: [entry.assetId, ...entry.was] } : {}) }); continue; }
      const assetId = asset.id;
      const file = await view.assetPath(assetId).catch(() => null);
      const stat = file ? await fs.stat(file).catch(() => null) : null;
      const with_ = entry.with?.filter((id) => p.assets.some((a) => a.id === id));
      const isVideo = (id: string) => p.assets.find((a) => a.id === id)?.kind === "video";
      // The file recorded as the camera; older sets without roles fall back to a video named like one.
      const cameraId = entry.sources?.find((x) => x.role === "camera" && with_?.includes(x.assetId) && isVideo(x.assetId))?.assetId
        ?? with_?.find((id) => isVideo(id) && /camera/i.test(p.assets.find((a) => a.id === id)!.name));
      const base: MaterialView = {
        assetId, name: entry.name || displayName(asset), kind: asset.kind, duration: asset.duration, width: asset.width, height: asset.height,
        index: null, ...meta, ...(stat ? { bytes: stat.size } : {}), ...(used.has(assetId) ? { used: true } : {}),
        ...(with_?.length ? { with: with_ } : {}),
        ...(cameraId ? { cameraId } : {}), ...(entry.was?.length ? { ids: [entry.assetId, ...entry.was] } : {}),
        ...(with_?.some((id) => p.assets.find((a) => a.id === id)?.kind === "audio") ? {
          offset: asset.offset ?? 0,
          sounds: with_.flatMap((id) => { const a = p.assets.find((x) => x.id === id); return a?.kind === "audio" ? [{ assetId: id, offset: a.offset ?? 0 }] : []; }),
        } : {}),
        ...(entry.pair && p.assets.some((a) => a.id === entry.pair) && m.materials.some((x) => x.assetId === entry.pair)
          ? { pair: entry.pair, role: (entry.role ?? entry.sources?.find((x) => x.assetId === assetId)?.role ?? (/ · Camera$/.test(entry.name ?? "") ? "camera" : "screen")) === "camera" ? "camera" as const : "screen" as const } : {}),
      };
      if (!stat) { items.push({ ...base, missing: true }); continue; }
      // Listing a sparse, unused video must not fetch its entire contents for
      // speculative indexing. Explicit search and retry can still request it.
      if (!used.has(assetId) && stat.size > 0 && stat.blocks === 0 && !await this.d.indexer.fresh(view.directory, assetId, file!).catch(() => false)) {
        items.push(base);
        continue;
      }
      items.push({ ...base, index: await this.d.indexer.ensure(this.job(view, asset, file!)) });
    }
    const suggestion = suggestedFilm(view.project!, m);
    return {
      version: m.version, film: m.film ? await this.film(view, m.film.assetId) : null,
      suggested: suggestion ? await this.film(view, suggestion) : null, items, copying: this.copies.get(projectId) ?? [],
    };
  }
  private async film(view: ProjectStore, assetId: string): Promise<FilmView> {
    const p = view.project!, asset = p.assets.find((a) => a.id === assetId);
    const job = this.filmJobs.get(p.id);
    if (!asset) return { assetId, name: "Missing file", duration: 0, words: 0, missing: true, job };
    const file = await view.assetPath(asset.id).catch(() => null);
    const stat = file ? await fs.stat(file).catch(() => null) : null;
    let fps = fpsCache.get(asset.id);
    if (fps === undefined && file && stat && asset.kind === "video") {
      try {
        const r = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate", "-of", "json", file]));
        const [a, b] = String(r.streams?.[0]?.avg_frame_rate || "0/1").split("/").map(Number);
        fps = b ? Math.round((a / b) * 100) / 100 : 0;
        fpsCache.set(asset.id, fps);
      } catch {}
    }
    const onScreenLane = p.clips.some((c) => c.assetId === asset.id && c.trackId === "video");
    return {
      assetId: asset.id, name: asset.name, duration: asset.duration, width: asset.width, height: asset.height, fps, bytes: stat?.size,
      words: p.transcript.filter((w) => w.assetId === asset.id).length, ...(stat ? {} : { missing: true }), ...(job ? { job } : {}),
      ...(onScreenLane ? { onScreenLane: true } : {}),
    };
  }

  /** Copies one file into the project with progress, then adds it in one revision-checked step. */
  private async importOne(view: ProjectStore, file: string, kind: Copy["kind"], insert: boolean, trackId?: "video" | "camera"): Promise<Asset> {
    const projectId = view.project!.id;
    const copy: Copy = { id: uid(), kind, name: file.split("/").at(-1) || "file", bytes: 0, total: 0 };
    const list = this.copies.get(projectId) ?? [];
    this.copies.set(projectId, [...list, copy]);
    const tell = () => this.changed(projectId, { copy: { ...copy } });
    tell();
    try {
      const asset = await view.readMedia(file, { trusted: true, mode: "copy", onCopy: (bytes, total) => { copy.bytes = bytes; copy.total = total; tell(); } });
      // The copy ran outside the project's queue (the user kept working); add it at the revision current now.
      for (let i = 0; ; i++) {
        try {
          await view.commit({ type: "import", insert, assets: [asset], ...(trackId ? { trackId } : {}) } as any, view.project!.revision, { projectId, directory: view.directory });
          break;
        } catch (e) {
          if (i >= 4 || !/Project changed/.test(String(e))) throw e;
        }
      }
      this.copies.set(projectId, (this.copies.get(projectId) ?? []).filter((c) => c.id !== copy.id));
      return asset;
    } catch (e) {
      copy.error = (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "");
      tell();
      throw e;
    }
  }
  /** Clears a failed copy row. */
  dismiss(projectId: string, copyId: string) {
    this.copies.set(projectId, (this.copies.get(projectId) ?? []).filter((c) => c.id !== copyId));
    this.changed(projectId);
  }

  /** Adds materials (picker when no files). Copies run in the background; the tray follows events. */
  async add(projectId: string, files?: string[], by = "user") {
    const view = await this.d.viewFor(projectId);
    const chosen = files?.length ? files : await this.d.pick("Add materials (NamiCut keeps a copy)", true, "material");
    if (!chosen?.length) return { started: 0 };
    if (chosen.length > 50) throw new Error("Add up to 50 files at a time");
    void (async () => {
      for (const file of chosen) {
        try {
          const asset = await this.importOne(view, file, "material", false);
          await updateMaterials(view.directory, [{ op: "add", assetIds: [asset.id], by }]);
          this.changed(projectId);
          const path = await view.assetPath(asset.id);
          await this.d.indexer.ensure(this.job(view, asset, path));
        } catch {}
      }
    })();
    return { started: chosen.length };
  }
  /**
   * Adds files and waits until they are Materials (Upload… in the picker, Finder drops on the Page).
   * Returns each new Material so the caller can place it. No files opens the picker (one file).
   */
  async addNow(projectId: string, files?: string[], by = "user"): Promise<{ assetId: string; name: string; kind: Asset["kind"] }[]> {
    const view = await this.d.viewFor(projectId);
    const chosen = files?.length ? files : await this.d.pick("Add material (NamiCut keeps a copy)", false, "material");
    if (!chosen?.length) return [];
    if (chosen.length > 50) throw new Error("Add up to 50 files at a time");
    await this.listed(view);
    const out: { assetId: string; name: string; kind: Asset["kind"] }[] = [];
    for (const file of chosen) {
      const asset = await this.importOne(view, file, "material", false);
      await updateMaterials(view.directory, [{ op: "add", assetIds: [asset.id], by }]);
      out.push({ assetId: asset.id, name: displayName(asset), kind: asset.kind });
      const where = await view.assetPath(asset.id).catch(() => null);
      if (where) void this.d.indexer.ensure(this.job(view, asset, where)).catch(() => {});
    }
    this.changed(projectId);
    return out;
  }
  /** The name the next recording at this spot will get ("Proof · clip 2"), shown on the recorder bar. */
  async nextName(view: ProjectStore, target?: MaterialTarget) {
    const p = view.project!, m = await readMaterials(view.directory);
    const page = await readPage(view.directory).catch(() => null);
    return clipName(page, target, m.materials.map((x) => x.name || displayName(p.assets.find((a) => a.id === x.assetId) ?? { name: "" })));
  }
  /**
   * A recorded Material (Record material): its files become one Material (the screen, else the camera, with the rest kept as its linked
   * set), named for where it was started and placed there on the Page. Never Film, never on the timeline.
   */
  async recorded(view: ProjectStore, assetIds: string[], roles: Record<string, CaptureRole>, startOffsets: Record<string, number>, target?: MaterialTarget) {
    const p = view.project!;
    const ids = assetIds.filter((id) => p.assets.some((a) => a.id === id));
    if (!ids.length) throw new Error("No recorded files were saved");
    const video = (role: CaptureRole) => ids.find((id) => roles[id] === role && p.assets.find((a) => a.id === id)?.kind === "video");
    const screen = video("screen"), camera = video("camera");
    const source = (id: string): MaterialSource[] => (roles[id] ? [{ assetId: id, role: roles[id], startOffset: Math.max(0, Math.round(startOffsets[id] ?? 0)) }] : []);
    const m = await this.listed(view, ids);
    const page = await readPage(view.directory).catch(() => null);
    const names = m.materials.map((x) => x.name || displayName(p.assets.find((a) => a.id === x.assetId) ?? { name: "" }));
    const name = clipName(page, target, names);
    // Screen + camera: two cards side by side, the camera with the microphone, the screen with any system sound.
    // Otherwise one card (the screen, else the camera) holding the rest of its set.
    // Two cards need two free slots; with one left, the camera stays inside the screen's card as before.
    const room = MATERIALS_LIMIT - m.materials.length;
    const cards: { id: string; name: string; with: string[]; pair?: string; role?: "screen" | "camera" }[] = screen && camera && room >= 2
      ? [
        { id: screen, name: pairName(name, "screen"), with: ids.filter((id) => id !== screen && id !== camera && roles[id] !== "microphone"), pair: camera, role: "screen" },
        { id: camera, name: pairName(name, "camera"), with: ids.filter((id) => roles[id] === "microphone"), pair: screen, role: "camera" },
      ]
      : [{ id: screen || camera || ids[0], name, with: ids.filter((id) => id !== (screen || camera || ids[0])) }];
    await updateMaterials(view.directory, [{
      op: "add", assetIds: cards.map((c) => c.id), by: "recorded",
      name: Object.fromEntries(cards.map((c) => [c.id, c.name])),
      with: Object.fromEntries(cards.filter((c) => c.with.length).map((c) => [c.id, c.with])),
      sources: Object.fromEntries(cards.map((c) => [c.id, [c.id, ...c.with].flatMap(source)]).filter(([, v]) => (v as MaterialSource[]).length)),
      pair: Object.fromEntries(cards.filter((c) => c.pair).map((c) => [c.id, c.pair!])),
      role: Object.fromEntries(cards.filter((c) => c.role).map((c) => [c.id, c.role!])),
    }]);
    this.changed(p.id);
    const placed: PlacedMaterial[] = cards.map((c) => ({ assetId: c.id, kind: p.assets.find((a) => a.id === c.id)!.kind as "video" | "audio" | "image", name: c.name }));
    const next = target ? await this.place(view, target, placed) : undefined;
    for (const c of cards) {
      const asset = p.assets.find((a) => a.id === c.id)!, file = await view.assetPath(c.id).catch(() => null);
      if (file) void this.d.indexer.ensure(this.job(view, asset, file)).catch(() => {});
    }
    return { assetId: cards[0].id, name, with: cards[0].with, ...(cards[1] ? { pair: cards[1].id } : {}), ...(next ? { next } : {}) };
  }
  /**
   * Puts a Material on the Page at a line or cell (one Page edit, merged into an open Page like an agent's).
   * Returns where the next clip from that spot goes.
   */
  async place(view: ProjectStore, target: MaterialTarget, m: PlacedMaterial | PlacedMaterial[]) {
    for (let i = 0; ; i++) {
      const page = await readPage(view.directory);
      try {
        const ops = placeMaterialsOps(page, target, Array.isArray(m) ? m : [m], newId);
        const next = await editPage(view.directory, ops, page.version, { by: "user" });
        this.d.emit({ type: "page", projectId: view.project!.id, version: next.version });
        return nextTarget(target, ops);
      } catch (e) {
        if (i >= 4 || !/changed/i.test(String(e))) throw e;
      }
    }
  }
  /**
   * editor_materials_add: copies an agent's files into the project as Materials (revision-checked, one undo step).
   * Untrusted: each path must be in the workspace or an approved asset folder. Nothing goes on the timeline.
   */
  async importForAgent(view: ProjectStore, files: string[], revision: number, by: string) {
    if (!Array.isArray(files) || !files.length || files.length > 50 || files.some((f) => typeof f !== "string" || !path.isAbsolute(f)))
      throw new Error("files is a list of 1 to 50 absolute paths");
    if (!Number.isSafeInteger(revision)) throw new Error("Read the current revision before adding materials");
    const before = new Set(view.project!.assets.map((x) => x.id));
    await view.importFiles(files, revision, { trusted: false, insert: false });
    const added = view.project!.assets.filter((x) => !before.has(x.id));
    await this.addImported(view, added.map((x) => x.id), by);
    return {
      projectId: view.project!.id, revision: view.project!.revision,
      materials: added.map((x) => ({ assetId: x.id, path: `asset:${x.id}`, name: x.name, kind: x.kind, duration: x.duration })),
    };
  }
  /**
   * editor_page_write: agents' page edits. A `source` image or video becomes a Material (the block points at
   * asset:<id>); a file NamiCut can't read as that kind (GIF, SVG, HEIC …) and any other file is copied into
   * page-files/ as before. Everything is checked against the Page first; the files are imported in one undo step
   * (the agent's), and they become Materials only once the Page is saved.
   */
  async pageWriteForAgent(view: ProjectStore, ops: unknown, version: number, agent: string) {
    const projectId = view.project!.id, directory = view.directory;
    if (!Array.isArray(ops)) throw new Error("ops must be a list of page edits");
    const page = await readPage(directory);
    if (page.version !== version) throw new Error("This page changed. Refresh before saving. Call editor_page_read for the current version.");
    const roots = await assetRoots(view.root);
    type Plan = { op: any; from: string; block: any; media?: Asset };
    const plans: (Plan | { op: any })[] = [];
    for (const op of ops) {
      if (!(op?.op === "add" && op.block?.source !== undefined)) { plans.push({ op }); continue; }
      if (!["image", "video", "file"].includes(op.block.type)) throw new Error("source only works on image, video and file blocks");
      const from = await approvedFile(roots, String(op.block.source));
      const { source: _s, ...block } = op.block;
      // Probe only (no copy yet): a kind that doesn't match goes to page-files/ like before.
      const media = op.block.type === "file" ? undefined
        : await view.readMedia(from, { trusted: true }, false).then((a) => (a.kind === op.block.type ? a : undefined), () => undefined);
      plans.push({ op, from, block, media });
    }
    const author = { by: "agent" as const, agent };
    const withPath = (p: Plan | { op: any }, path_: (x: Plan) => Record<string, string>) =>
      "from" in p ? { ...p.op, block: { ...p.block, ...path_(p) } } : p.op;
    // Dry run with stand-in paths: a bad edit is refused before anything is copied or imported.
    applyPageOps(page, plans.map((p) => withPath(p, (x) => (x.media ? { path: `asset:${x.media.id}`, name: path.basename(x.from) } : { path: "page-files/check", name: path.basename(x.from) }))), author);
    const media = plans.filter((p): p is Plan & { media: Asset } => "from" in p && !!p.media);
    const assets = new Map<Plan, Asset>();
    for (const p of media) assets.set(p, await view.readMedia(p.from, { trusted: true }));
    if (assets.size)
      await view.commit({ type: "import", insert: false, assets: [...assets.values()] } as any, view.project!.revision, { projectId, directory });
    const final = [];
    for (const p of plans) {
      if (!("from" in p)) { final.push(p.op); continue; }
      const a = assets.get(p);
      final.push(a ? { ...p.op, block: { ...p.block, path: `asset:${a.id}`, name: path.basename(p.from) } }
        : { ...p.op, block: { ...p.block, ...(await addPageFile(directory, path.basename(p.from), { from: p.from })) } });
    }
    checkOperation();
    const saved = await editPage(directory, final, version, author);
    this.d.emit({ type: "page", projectId, version: saved.version });
    if (assets.size) await this.addImported(view, [...assets.values()].map((a) => a.id), agent).catch((e) => console.warn("[materials] page files", e));
    return { projectId, version: saved.version, blocks: saved.blocks.length };
  }
  /** Files the editor or an agent imported: they are Materials too (takes and app files are not). */
  async addImported(view: ProjectStore, assetIds: string[], by: string) {
    const p = view.project!;
    const m = await this.listed(view, assetIds);
    const film = filmIds(p, m, false), listed = new Set(m.materials.map((x) => x.assetId));
    const ids = assetIds.filter((id) => { const a = p.assets.find((x) => x.id === id); return a && !appKind(p, a) && !film.has(id) && !listed.has(id); });
    if (!ids.length) return;
    await updateMaterials(view.directory, [{ op: "add", assetIds: ids, by }]);
    this.changed(p.id);
    for (const id of ids) {
      const asset = p.assets.find((a) => a.id === id);
      const file = asset && (await view.assetPath(id).catch(() => null));
      if (asset && file) void this.d.indexer.ensure(this.job(view, asset, file)).catch(() => {});
    }
  }
  /** After Replace footage: the same Materials card (and the filmed video) now uses the new file. */
  async swapped(view: ProjectStore, pairs: { from: string; to: string }[]) {
    if (!pairs.length) return;
    const live = view.project!.assets.map((a) => a.id);
    await updateMaterials(view.directory, pairs.map((x) => ({ op: "swap" as const, ...x, live })));
    // Page blocks and cell chips that showed the old file show the new one.
    const page = await repointPage(view.directory, Object.fromEntries(pairs.map((x) => [x.from, x.to])));
    if (page) this.d.emit({ type: "page", projectId: view.project!.id, version: page.version });
    this.changed(view.project!.id);
  }
  async rename(projectId: string, assetId: string, name: string) {
    const view = await this.d.viewFor(projectId);
    await updateMaterials(view.directory, [{ op: "rename", assetId, name }]);
    this.changed(projectId);
    return true;
  }
  /** Film, Materials (used or not, who added them) and how many app files are left unlisted: what agents see. */
  async summary(view: ProjectStore) {
    const p = view.project!, m = await this.listed(view);
    const buckets = classifyMedia(p, m), used = new Set(p.clips.flatMap(c => [c.assetId, c.denoise?.voiceId]));
    const film = p.assets.filter((a) => buckets.get(a.id)?.bucket === "film").map((a) => ({ assetId: a.id, name: a.name, kind: a.kind, used: used.has(a.id) }));
    const materials = m.materials.flatMap((entry) => {
      const a = MaterialsService.resolve(p, entry);
      return a ? [{ assetId: a.id, name: entry.name || displayName(a), kind: a.kind, duration: a.duration, used: used.has(a.id), addedBy: entry.by ?? null,
        ...(entry.with?.length ? { with: entry.with } : {}), ...(entry.pair ? { pair: entry.pair } : {}) }] : [];
    });
    return { film, materials, appFiles: p.assets.filter((a) => buckets.get(a.id)?.bucket === "app").length };
  }

  /* ---------- Clean up ---------- */

  /** Replaced files nobody uses, and graphic renders no graphic needs. Never Film, Materials or anything on the timeline. */
  async cleanupPlan(projectId: string) {
    const view = await this.d.viewFor(projectId);
    const p = view.project!, m = await this.listed(view);
    const buckets = classifyMedia(p, m);
    const referenced = referencedAssets(p);
    // A file the Page shows (a block or a cell chip) is used too.
    for (const id of pageAssetIds(await readPage(view.directory))) referenced.add(id);
    const replaced: { assetId: string; file: string; bytes: number }[] = [];
    for (const a of p.assets) {
      if (buckets.get(a.id)?.app !== "replaced" || referenced.has(a.id) || a.linked) continue;
      const file = path.join(view.directory, a.path);
      if (!file.startsWith(view.directory + path.sep)) continue;
      const stat = await fs.stat(file).catch(() => null);
      // A file another asset still points at stays.
      if (p.assets.some((b) => b.id !== a.id && b.path === a.path && !(buckets.get(b.id)?.app === "replaced" && !referenced.has(b.id)))) continue;
      replaced.push({ assetId: a.id, file, bytes: stat?.size ?? 0 });
    }
    const renders = await unusedRenders(view.directory, p);
    const sum = (xs: { bytes: number }[]) => xs.reduce((n, x) => n + x.bytes, 0);
    return {
      replaced: { count: replaced.length, bytes: sum(replaced), assetIds: replaced.map((x) => x.assetId), files: [...new Set(replaced.map((x) => x.file))] },
      renders: { count: renders.length, bytes: sum(renders), folders: renders.map((x) => x.folder) },
    };
  }

  /** Moves the planned files to the Trash. The file records go in one undo step first; nothing else changes. */
  async cleanup(projectId: string) {
    const view = await this.d.viewFor(projectId);
    const plan = await this.cleanupPlan(projectId);
    if (plan.replaced.assetIds.length) {
      for (let i = 0; ; i++) {
        try {
          await view.commit({ type: "forgetAssets", assetIds: plan.replaced.assetIds }, view.project!.revision, { projectId, directory: view.directory });
          break;
        } catch (e) {
          if (i >= 4 || !/Project changed/.test(String(e))) throw e;
        }
      }
    }
    let moved = 0;
    for (const target of [...plan.replaced.files, ...plan.renders.folders]) {
      try { await this.d.trash(target); moved++; } catch (e) { console.warn("[cleanup] couldn't move to Trash", target, e); }
    }
    this.changed(projectId);
    return { moved, files: plan.replaced.count + plan.renders.count, bytes: plan.replaced.bytes + plan.renders.bytes };
  }

  async remove(projectId: string, assetId: string) {
    const view = await this.d.viewFor(projectId);
    await updateMaterials(view.directory, [{ op: "remove", assetId }]);
    this.d.indexer.cancel(projectId, assetId);
    this.changed(projectId);
    return true;
  }
  async retry(projectId: string, assetId: string) {
    const view = await this.d.viewFor(projectId);
    const asset = view.project!.assets.find((a) => a.id === assetId);
    if (!asset) throw new Error("That file isn't in this project");
    this.d.indexer.retry(this.job(view, asset, await view.assetPath(assetId)));
    return true;
  }

  /** Adds the filmed video on the Camera lane (speaker role) and transcribes it on this Mac. */
  async addFilm(projectId: string, file: string | undefined, modelId?: string) {
    const view = await this.d.viewFor(projectId);
    const chosen = file ? [file] : await this.d.pick("Add the filmed video (NamiCut keeps a copy)", false, "film");
    if (!chosen?.length) return { started: 0 };
    void (async () => {
      try {
        const asset = await this.importOne(view, chosen[0], "film", true, "camera");
        await updateMaterials(view.directory, [{ op: "film", assetId: asset.id }]);
        this.changed(projectId);
        await this.transcribe(projectId, modelId, false);
      } catch {}
    })();
    return { started: 1 };
  }
  /** Replace…: swaps the file under the edit when the film is on the timeline; otherwise adds the new one. */
  async replaceFilm(projectId: string, file: string | undefined, modelId?: string) {
    const view = await this.d.viewFor(projectId);
    const m = await readMaterials(view.directory);
    const old = m.film && view.project!.assets.find((a) => a.id === m.film!.assetId);
    if (!old || !view.project!.clips.some((c) => c.assetId === old.id)) return this.addFilm(projectId, file, modelId);
    const chosen = file ? [file] : await this.d.pick(`Choose the new file for ${old.name}`, false, "film");
    if (!chosen?.length) return { started: 0 };
    this.filmJobs.set(projectId, { state: "transcribing", message: "Replacing the filmed video…" });
    this.changed(projectId);
    try {
      const next = await this.d.replace(view, old.id, chosen[0], file === undefined);
      await updateMaterials(view.directory, [{ op: "film", assetId: next }]);
      this.filmJobs.delete(projectId);
      this.changed(projectId);
    } catch (e) {
      this.filmJobs.set(projectId, { state: "failed", message: String(e).replace(/^Error: /, "") });
      this.changed(projectId);
      throw e;
    }
    void this.transcribe(projectId, modelId, false).catch(() => {});
    return { started: 1 };
  }
  async transcribe(projectId: string, modelId?: string, manual = true) {
    const view = await this.d.viewFor(projectId);
    const m = await readMaterials(view.directory);
    if (!m.film) throw new Error("Add the filmed video first");
    const job: FilmJob = { state: "transcribing", message: `Transcribing on this ${words.computer}…` };
    this.filmJobs.set(projectId, job);
    this.changed(projectId);
    let last = 0;
    try {
      await this.d.transcribe(view, m.film.assetId, modelId, (message) => {
        job.message = message;
        const pct = percentOf(message);
        if (!Number.isNaN(pct)) job.percent = pct;
        if (Date.now() - last > 300) { last = Date.now(); this.changed(projectId); }
      }, manual);
      this.filmJobs.delete(projectId);
      this.changed(projectId);
    } catch (e) {
      this.filmJobs.set(projectId, { state: "failed", message: String(e).replace(/^Error: /, "") });
      this.changed(projectId);
      throw e;
    }
  }
  /** Moves the filmed video's clips from the Screen lane to the Camera lane in one undoable step. */
  async filmToCamera(projectId: string, assetId?: string) {
    const view = await this.d.viewFor(projectId);
    const m = await readMaterials(view.directory);
    const targetId = assetId ?? m.film?.assetId;
    if (!targetId) throw new Error("Add the filmed video first");
    if (!view.project!.clips.some((c) => c.assetId === targetId && c.trackId === "video")) return false;
    await view.commit(
      { type: "placePart", moveFilmToCamera: targetId },
      view.project!.revision,
      { projectId, directory: view.directory },
    );
    this.changed(projectId);
    return true;
  }
  /** "Use the recording on the timeline": sets the suggested footage as the film on the Camera lane; transcribes it if it has no words yet. */
  async useSuggested(projectId: string, assetId: string, modelId?: string) {
    const view = await this.d.viewFor(projectId);
    const m = await readMaterials(view.directory);
    if (m.film) throw new Error("This project already has a filmed video");
    if (suggestedFilm(view.project!, m) !== assetId) throw new Error("The timeline changed. Look again and retry.");
    // Put the talking-head film on the Camera lane (one undoable step) if it is currently on Screen.
    if (view.project!.clips.some((c) => c.assetId === assetId && c.trackId === "video")) {
      await view.commit(
        { type: "placePart", moveFilmToCamera: assetId },
        view.project!.revision,
        { projectId, directory: view.directory },
      );
    }
    await updateMaterials(view.directory, [{ op: "film", assetId }]);
    this.changed(projectId);
    if (!view.project!.transcript.some((w) => w.assetId === assetId)) void this.transcribe(projectId, modelId, false).catch(() => {});
    return true;
  }
  /** After a recording lands in a project that has no filmed video: the take's camera (else screen) file. */
  async filmFromTake(view: ProjectStore, takeId: string | undefined) {
    const p = view.project;
    const take = p?.takes.find((t) => t.id === takeId);
    if (!p || !take) return;
    const m = await readMaterials(view.directory);
    if (m.film) return;
    const pick = takeFilm(p, take);
    if (!pick) return;
    await updateMaterials(view.directory, [{ op: "film", assetId: pick }]);
    this.changed(p.id);
  }

  /* ---------- Agent tools (read-only) ---------- */

  async frames(view: ProjectStore, a: any) {
    const asset = view.project!.assets.find((x) => x.id === a?.assetId);
    if (!asset) throw new Error("That file isn't in this project. Use an assetId from editor_state.");
    if (asset.kind === "audio") throw new Error(`${asset.name} has no pictures`);
    const req = checkFramesArgs(a, asset.duration);
    const pictures = await sourceFrames(binary("ffmpeg"), await view.assetPath(asset.id), req);
    return {
      assetId: asset.id, name: asset.name, times: req.times, at: req.times.map(clock), ...(req.crop ? { crop: req.crop } : {}), sheet: req.sheet,
      images: pictures.map((png) => ({ type: "image", mimeType: "image/png", data: png.toString("base64") })),
    };
  }
  async search(view: ProjectStore, a: any) {
    const query = typeof a?.query === "string" ? a.query.trim() : "";
    if (!query || query.length > 200 || !normalize(query).length) throw new Error("query is 1–200 characters of words to find");
    const limit = a?.limit === undefined ? 10 : Number(a.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("limit is 1–20");
    const p = view.project!, m = await readMaterials(view.directory);
    let ids: string[] = m.materials.map((x) => x.assetId);
    if (a?.assetIds !== undefined) {
      if (!Array.isArray(a.assetIds) || a.assetIds.length > 200) throw new Error("assetIds is a list of asset ids");
      ids = a.assetIds.map(String);
      for (const id of ids) if (!p.assets.some((x) => x.id === id)) throw new Error(`${id} isn't in this project`);
    }
    const indexes: SourceIndex[] = [], waiting: { assetId: string; name: string; state: string; percent?: number; error?: string }[] = [];
    for (const id of ids) {
      const asset = p.assets.find((x) => x.id === id);
      if (!asset) continue;
      const file = await view.assetPath(id).catch(() => null);
      if (!file) { waiting.push({ assetId: id, name: asset.name, state: "missing" }); continue; }
      const status = await this.d.indexer.ensure(this.job(view, asset, file));
      const idx = status.state === "ready" ? await this.d.indexer.read(view.directory, id) : null;
      if (idx) indexes.push(idx);
      else waiting.push({ assetId: id, name: asset.name, state: status.state, ...(status.percent !== undefined ? { percent: status.percent } : {}), ...(status.error ? { error: status.error } : {}) });
    }
    const hits = searchIndexes(indexes, query, { limit });
    const images: { type: "image"; mimeType: string; data: string }[] = [];
    const results = [];
    for (const [i, h] of hits.entries()) {
      let thumbnail: number | null = null;
      if (i < 5) {
        const idx = indexes.find((x) => x.assetId === h.assetId)!;
        const data = await fs.readFile(this.d.indexer.thumb(view.directory, idx, idx.frames[h.frame].thumb)).catch(() => null);
        if (data) { thumbnail = images.length; images.push({ type: "image", mimeType: "image/jpeg", data: data.toString("base64") }); }
      }
      const { frame: _f, ...rest } = h;
      results.push({ ...rest, at: `${clock(h.start)}–${clock(h.end)}`, thumbnail });
    }
    return { query, results, searched: indexes.map((x) => ({ assetId: x.assetId, name: x.name })), waiting, images };
  }
}

/** Agents render many files called render.mp4 into their own folders: the folder says which one it is. */
export function displayName(a: Pick<Asset, "name" | "originalPath">) {
  if (/^(render|output|out|final|video|index)\.[a-z0-9]+$/i.test(a.name) && a.originalPath) {
    const folder = path.basename(path.dirname(a.originalPath));
    if (folder && folder !== "." && folder !== "/") return folder;
  }
  return a.name;
}
/** Every asset id the project still points at anywhere (clips, takes, captions, words, layouts, removed pieces). */
export function referencedAssets(p: Project) {
  const ids = new Set(p.assets.map((a) => a.id)), hit = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") { if (ids.has(v)) hit.add(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (v && typeof v === "object") for (const x of Object.values(v)) walk(x);
  };
  for (const [k, v] of Object.entries(p)) if (k !== "assets") walk(v);
  return hit;
}
async function folderSize(dir: string): Promise<number> {
  let n = 0;
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const f = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    n += e.isDirectory() ? await folderSize(f) : (await fs.stat(f).catch(() => null))?.size ?? 0;
  }
  return n;
}
/**
 * motion/<graphic>/r<revision>-<hash>/ folders the project no longer needs: graphics that were deleted, and older
 * revisions of the ones still there. Saving writes the current revision's folder again, so nothing live is lost.
 */
export async function unusedRenders(directory: string, p: Project) {
  const root = path.join(directory, "motion"), out: { folder: string; bytes: number }[] = [];
  const live = new Map(p.motions.map((m) => [m.id, m.revision]));
  for (const e of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    if (!live.has(e.name)) { out.push({ folder: dir, bytes: await folderSize(dir) }); continue; }
    for (const r of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const rev = /^r(\d+)-/.exec(r.name);
      if (r.isDirectory() && rev && Number(rev[1]) !== live.get(e.name)) out.push({ folder: path.join(dir, r.name), bytes: await folderSize(path.join(dir, r.name)) });
    }
  }
  return out;
}

export function clock(us: number) {
  const s = us / 1e6, h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s - h * 3600 - m * 60;
  const sec = r.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
