import { promises as fs } from "node:fs";
import { uid, type Asset } from "../../packages/project-core/index";
import { readMaterials, updateMaterials, suggestedFilm, takeFilm, type Materials } from "../../packages/project-core/materials";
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
  transcribe: (view: ProjectStore, assetId: string, modelId: string | undefined, notify: (message: string) => void) => Promise<void>;
  /** Swaps the media under the edit (Replace footage); returns the new asset id. */
  replace: (view: ProjectStore, oldAssetId: string, file: string, pickedInApp: boolean) => Promise<string>;
};

const fpsCache = new Map<string, number>();
const percentOf = (message: string) => Number(/(\d+)%/.exec(message)?.[1] ?? NaN);

/** The Page's Filmed video card and Materials tray: copies, the list, indexing and the agent source tools. */
export class MaterialsService {
  private copies = new Map<string, Copy[]>();
  private filmJobs = new Map<string, FilmJob>();
  constructor(private readonly d: Deps) {}

  private changed(projectId: string, extra: Record<string, unknown> = {}) {
    this.d.emit({ type: "materials", projectId, ...extra });
  }
  private job(view: ProjectStore, asset: Asset, file: string) {
    return { projectId: view.project!.id, directory: view.directory, file, asset: { id: asset.id, name: asset.name, kind: asset.kind as "video" | "audio" | "image", duration: asset.duration, hasAudio: asset.hasAudio } };
  }

  async view(projectId: string): Promise<MaterialsView> {
    const view = await this.d.viewFor(projectId);
    const p = view.project!, m = await readMaterials(view.directory);
    const items: MaterialView[] = [];
    for (const { assetId } of m.materials) {
      const asset = p.assets.find((a) => a.id === assetId);
      if (!asset) { items.push({ assetId, name: "Missing file", missing: true, index: null }); continue; }
      const file = await view.assetPath(assetId).catch(() => null);
      const base = { assetId, name: asset.name, kind: asset.kind, duration: asset.duration, width: asset.width, height: asset.height };
      if (!file || !(await fs.stat(file).then(() => true, () => false))) { items.push({ ...base, missing: true, index: null }); continue; }
      // A missing or outdated index (for example after .cache was deleted) is rebuilt.
      items.push({ ...base, index: await this.d.indexer.ensure(this.job(view, asset, file)) });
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
  async add(projectId: string, files?: string[]) {
    const view = await this.d.viewFor(projectId);
    const chosen = files?.length ? files : await this.d.pick("Add materials (NamiCut keeps a copy)", true, "material");
    if (!chosen?.length) return { started: 0 };
    if (chosen.length > 50) throw new Error("Add up to 50 files at a time");
    void (async () => {
      for (const file of chosen) {
        try {
          const asset = await this.importOne(view, file, "material", false);
          await updateMaterials(view.directory, [{ op: "add", assetIds: [asset.id] }]);
          this.changed(projectId);
          const path = await view.assetPath(asset.id);
          await this.d.indexer.ensure(this.job(view, asset, path));
        } catch {}
      }
    })();
    return { started: chosen.length };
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
        await this.transcribe(projectId, modelId);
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
    void this.transcribe(projectId, modelId).catch(() => {});
    return { started: 1 };
  }
  async transcribe(projectId: string, modelId?: string) {
    const view = await this.d.viewFor(projectId);
    const m = await readMaterials(view.directory);
    if (!m.film) throw new Error("Add the filmed video first");
    const job: FilmJob = { state: "transcribing", message: "Transcribing on this Mac…" };
    this.filmJobs.set(projectId, job);
    this.changed(projectId);
    let last = 0;
    try {
      await this.d.transcribe(view, m.film.assetId, modelId, (message) => {
        job.message = message;
        const pct = percentOf(message);
        if (!Number.isNaN(pct)) job.percent = pct;
        if (Date.now() - last > 300) { last = Date.now(); this.changed(projectId); }
      });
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
    if (!view.project!.transcript.some((w) => w.assetId === assetId)) void this.transcribe(projectId, modelId).catch(() => {});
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

export function clock(us: number) {
  const s = us / 1e6, h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s - h * 3600 - m * 60;
  const sec = r.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}
