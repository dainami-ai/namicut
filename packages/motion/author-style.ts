import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { binary, confined, run, type ProjectStore } from "../project-core/store";
import { readDelivery, resolveExportPath } from "../project-core/delivery";
import { privatePackDirectory, resolveLibraryItem } from "./catalogue";
import { approvedFile, assetRoots } from "../project-core/asset-roots";
import { operationScope } from "../project-core/operation-scope";
import { graphicSettings } from "../project-core/graphic-matches";
import type { Motion } from "../project-core";
import { loadSourcePackage, validateVariables, type Variable } from "./source-package";
import { saveGraphic } from "./portable-graphic";
import { draftPack, prose } from "./private-pack";
import { editItem, itemDigest, portable, type Changes, type ReadyScene, type ReadySound } from "./own-items";

type Choice = { clipId: string; name: string; when: string; kind: "graphic" | "scene" | "transition" };
type Sound = { assetId?: string; libraryId?: string; name: string; when: string; music?: boolean };
/** An export of the open video, the newest export of any video, or a file. */
export type Film = { exportId: string } | { projectId: string } | { path: string };
type Extras = { needs?: string[]; category?: string; sample?: Film; cover?: { sceneId: string } | { at: number } };
type Kit = Extras & { name: string; purpose?: string; look: string; workflow: string; components: Choice[]; sounds?: Sound[]; previousStyleId?: string };
/** What an agent asks for. Clips, sounds and films are named here and read from the open video. */
export type RequestedChanges = Omit<Changes, "addScenes" | "addSounds" | "sample" | "cover"> & Extras & { addScenes?: Choice[]; addSounds?: Sound[] };

const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
const SAMPLE = 24_000_000;

// An inline clip has no dependency root. Give the loader only the source itself,
// never the project directory or neighbouring drafts.
async function prepareInline(motion: Motion, temp: string) {
  const root = await fs.mkdtemp(path.join(temp, "inline-"));
  const entry = path.join(root, "index.html");
  if (!/<html[\s>]/i.test(motion.source) || !/<\/html>/i.test(motion.source))
    throw new Error("Supply a complete HTML document for the inline graphic.");
  await fs.writeFile(entry, motion.source, { flag: "wx" });
  try {
    const copy = await loadSourcePackage({entry, projectRoot:root, destination:temp, duration:motion.duration,
      roots:[{id:"inline", name:"Inline graphic", path:root}]});
    const fields = copy.package!.variables;
    if (fields.some(v => v.default === undefined))
      throw new Error("Give each inline design control a neutral default before saving.");
    validateVariables(fields, motion.parameters);
    return {...copy, parameters:{...copy.parameters, ...motion.parameters}};
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("Missing inline graphic dependency. Import the HTML with its local files.");
    throw e;
  }
}

// pinProjectImages keeps every past replacement for undo. Do not publish
// those project copies with the authored artwork, even after a manual reset.
function sourceDesign(motion: Motion, projectImages: Set<string>) {
  const pkg = motion.package!;
  const files = pkg.files.filter(f => {
    const image = /^materials\/([\w-]+)\.(png|jpe?g|webp|svg)$/i.exec(f.path);
    return !image || (!projectImages.has(image[1]) && !/^[a-f0-9-]{36}$/i.test(image[1]))
      || pkg.variables.some(v => v.type === "image" && v.default === f.path);
  });
  return {...motion, package:{...pkg, files}};
}

/** Turn placed graphics into reusable scenes. Footage, remote files and this video's own words stay out. */
async function readyScenes(store: ProjectStore, choices: Choice[], temp: string): Promise<ReadyScene[]> {
  const p = store.project, directory = store.directory, names = new Set<string>(), scenes: ReadyScene[] = [];
  if (!p) throw new Error("Open the video that has these scenes first.");
  if (!Array.isArray(choices) || !choices.length || choices.length > 99) throw new Error("Choose 1–99 components and up to 50 optional sounds.");
  const projectImages = new Set(p.assets.filter(a => a.kind === "image").map(a => a.id));
  for (const c of choices) {
    const clip = p.clips.find(v => v.id === c?.clipId), motion = p.motions.find(v => v.id === clip?.motionId);
    if (!motion || !["graphic","scene","transition"].includes(c.kind)) throw new Error("Choose a graphic, scene or transition clip. Use sample for a video preview.");
    if (clip?.bindings?.length || motion.media?.length) throw new Error("Remove footage and media bindings from the reusable graphic.");
    const name = prose(c.name,100), when = prose(c.when,240);
    if (names.has(name)) throw new Error("Give each component a unique name.");
    names.add(name);
    const prepared = motion.package ? sourceDesign(motion, projectImages) : await prepareInline(motion, temp), pkg = prepared.package!;
    if (pkg.skipped?.length) throw new Error("Missing graphic dependency: " + pkg.skipped[0]);
    if (pkg.files.some(f => f.bytes > 64_000_000 || /\.(?:wav|mp3|m4a|aac|ogg|mkv|m4v)$/i.test(f.path)))
      throw new Error("Keep sounds separate and each graphic file under 64 MB.");
    const saved = await saveGraphic({motion:prepared,projectRoot:motion.package ? directory : temp,parent:temp,values:"source"}), files = [];
    for (const f of saved.manifest.files) {
      const data = await fs.readFile(path.join(saved.directory, f.path));
      if (/\.(?:html|js|css|json|md|svg)$/i.test(f.path)) {
        const text = portable(f.path, data.toString());
        if (/<(?:video|audio)\b|data:(?:video|audio)\//i.test(text)) throw new Error("Remove embedded footage or sound from " + f.path);
        if (/(?:\b(?:src|href|poster)\s*=\s*|\b(?:url|fetch|import)\(\s*|@import\s+)["']?(?:https?:)?\/\//i.test(text))
          throw new Error("Replace remote resources with local files in " + f.path);
      }
      files.push({ path: f.path, data });
    }
    const design = { ...saved.manifest, parameters: { ...saved.manifest.parameters, ...graphicSettings(prepared) } };
    portable(name, JSON.stringify(design));
    scenes.push({ name, when, kind: c.kind, design, files });
  }
  return scenes;
}

async function readySounds(store: ProjectStore, sounds: Sound[]): Promise<ReadySound[]> {
  if (!Array.isArray(sounds) || sounds.length > 50) throw new Error("Choose 1–99 components and up to 50 optional sounds.");
  const names = new Set<string>(), result: ReadySound[] = [];
  for (const s of sounds) {
    const name = prose(s?.name,100), when = prose(s.when,160);
    if (names.has(name)) throw new Error("Give each sound a unique name.");
    names.add(name);
    let file: string, seconds: number;
    if (s.libraryId !== undefined) {
      const { item, file: source } = await resolveLibraryItem(store.root, s.libraryId);
      if (item.kind !== "material" || !/\.(mp3|wav|m4a)$/i.test(source)) throw new Error("Choose a sound from the Library.");
      file = source; seconds = Number(await run(binary("ffprobe"), ["-v","error","-show_entries","format=duration","-of","csv=p=0",file]));
    } else {
      const asset = store.project?.assets.find(a=>a.id===s.assetId);
      if (!asset || asset.kind!=="audio" || !/\.(mp3|wav|m4a)$/i.test(asset.path)) throw new Error("Choose a project sound (MP3, WAV or M4A under 10 minutes).");
      file = await store.assetPath(asset.id); seconds = asset.duration / 1e6;
    }
    if (!(seconds > 0 && seconds < 600)) throw new Error("Choose a sound under 10 minutes.");
    if ((await fs.stat(file)).size > 64_000_000) throw new Error("Choose a smaller audio file.");
    result.push({ name, when, seconds, extension: path.extname(file).toLowerCase(), data: await fs.readFile(file), ...(s.music === true ? { music: true } : {}) });
  }
  return result;
}

const newestFilm = async (directory: string) => (await readDelivery(directory)).exports.filter(r => !r.kind || r.kind === "video").sort((a, b) => a.createdAt < b.createdAt ? 1 : -1)[0]?.id;
/** Agents name an export of the open video or a file they may read. A person picks one of their videos or any file. */
async function filmFile(store: ProjectStore, film: Film, agent: boolean) {
  if ("path" in film) return agent ? approvedFile(await assetRoots(store.root), film.path) : film.path;
  if ("exportId" in film) {
    if (!store.project) throw new Error("Open the video with this export first.");
    const record = (await readDelivery(store.directory)).exports.find(r => r.id === film.exportId);
    if (!record || (record.kind && record.kind !== "video")) throw new Error("Choose a finished video export of the open video.");
    return resolveExportPath(store.directory, film.exportId);
  }
  if (agent) throw new Error("Give an exportId of the open video, or a path.");
  const directory = await store.directoryFor(film.projectId), id = await newestFilm(directory);
  if (!id) throw new Error("This video has no export yet. Export it first.");
  return resolveExportPath(directory, id);
}
async function probe(file: string) {
  const { streams = [], format } = JSON.parse(await run(binary("ffprobe"), ["-v","error","-show_entries","stream=codec_type,codec_name,pix_fmt:stream_disposition=attached_pic:format=duration","-of","json",file]).catch(() => "{}"));
  const picture = streams.find((s: any) => s.codec_type === "video" && !s.disposition?.attached_pic), seconds = Number(format?.duration);
  if (!picture || !(seconds > 0)) throw new Error("Choose a video file.");
  return { seconds, picture, sound: streams.find((s: any) => s.codec_type === "audio") };
}
/** The film as the Library keeps it: an mp4 that plays everywhere, under 24 MB. */
async function readySample(file: string, temp: string) {
  const { seconds, picture, sound } = await probe(file);
  if (/\.mp4$/i.test(file) && picture.codec_name === "h264" && picture.pix_fmt === "yuv420p" && (!sound || sound.codec_name === "aac") && (await fs.stat(file)).size <= SAMPLE) return { file, data: await fs.readFile(file) };
  const out = path.join(temp, "sample.mp4"), rate = Math.floor(Math.min(3_000_000, SAMPLE * 0.88 * 8 / Math.max(1, seconds) - 128_000)), long = "The style preview must fit in 24 MB. Choose a shorter clip under 7 minutes.";
  if (rate < 250_000) throw new Error(long);
  await run(binary("ffmpeg"), ["-v","error","-nostdin","-y","-i",file,"-map","0:V:0","-map","0:a:0?","-vf","scale=w=1280:h=1280:force_original_aspect_ratio=decrease:force_divisible_by=2",
    "-c:v","libx264","-preset","veryfast","-b:v",String(rate),"-maxrate",String(rate),"-bufsize",String(rate),"-pix_fmt","yuv420p","-c:a","aac","-b:a","128k","-ac","2","-movflags","+faststart",out]);
  const data = await fs.readFile(out);
  if (data.length > SAMPLE) throw new Error(long);
  return { file: out, data };
}
/** One picture of a film. Without a time, a clear moment near the start. */
async function frameAt(file: string, seconds: number | undefined, temp: string, width = 1280) {
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds < 0)) throw new Error("Give the cover time in seconds from the start of the sample.");
  const out = path.join(temp, "cover.jpg"), size = `scale=w=${width}:h=${width}:force_original_aspect_ratio=decrease`;
  await run(binary("ffmpeg"), ["-v","error","-nostdin","-y","-ss",(seconds ?? (await probe(file)).seconds * 0.2).toFixed(3),"-i",file,"-frames:v","1","-vf",seconds === undefined ? "thumbnail=60," + size : size,"-q:v","3",out]);
  const data = await fs.readFile(out).catch(() => { throw new Error("The sample is shorter than that. Choose an earlier time."); });
  return { data, extension: ".jpg" };
}
/** What the chooser shows for a file from the computer. */
export const filmPicture = (file: string) => inTemp(async temp => "data:image/jpeg;base64," + (await frameAt(file, undefined, temp, 480)).data.toString("base64"));

const FIELDS = ["name","description","category","needs","text","look","workflow","mix","scenes","sounds","addScenes","addSounds","menu","kit","sample","cover"];
/** Read what a change needs from the open video. Nothing is written to it. */
export async function readyChanges(store: ProjectStore, r: RequestedChanges, itemId: string | undefined, temp: string, agent = true): Promise<Changes> {
  if (!r || typeof r !== "object" || Array.isArray(r) || Object.keys(r).some(k => !FIELDS.includes(k))) throw new Error("Use only these changes: " + FIELDS.join(", ") + ".");
  const { addScenes, addSounds, sample, cover, ...words } = r, ready: Changes = { ...words };
  if (addScenes) {
    // Inline graphics and their validation copies use their own isolated roots.
    // The agent's shared folders apply to the sample, never to graphic dependencies.
    const scope = operationScope.getStore();
    const scenes = () => readyScenes(store, addScenes, temp);
    ready.addScenes = await (scope?.inputs ? operationScope.run({ check: scope.check }, scenes) : scenes());
  }
  if (addSounds) ready.addSounds = await readySounds(store, addSounds);
  const film = sample && await readySample(await filmFile(store, sample, agent), temp);
  if (film) ready.sample = film.data;
  if (cover && "sceneId" in cover) ready.cover = { sceneId: cover.sceneId };
  else if (!cover && film) ready.cover = await frameAt(film.file, undefined, temp);
  else if (cover) {
    let file = film?.file;
    if (!file && itemId) {
      const { item, root } = await resolveLibraryItem(store.root, itemId);
      if (item.previewPath) file = await confined(root.path, path.join(root.path, item.previewPath));
    }
    if (!file) throw new Error("Add a sample first, or use a scene as the cover.");
    ready.cover = await frameAt(file, cover.at, temp);
  }
  return ready;
}
export async function inTemp<T>(work: (temp: string) => Promise<T>) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-style-")));
  try { return await work(temp); } finally { await fs.rm(temp, { recursive: true, force: true }); }
}

// The walkthrough path also binds cues. A free-form style offers choices to
// the editor instead. Both paths publish ordinary local collections.
export async function authorPack(store: ProjectStore, request: Parameters<typeof draftPack>[1] | { revision: number; spec: Kit; digest?: string; sceneId?: never }, save = false) {
  if (!request.spec || typeof request.spec !== "object" || !("components" in request.spec))
    return draftPack(store, request as Parameters<typeof draftPack>[1], save);
  const spec = request.spec;
  if (request.sceneId || Object.keys(spec).some(k => !["components","name","purpose","look","workflow","sounds","previousStyleId","needs","category","sample","cover"].includes(k)))
    throw new Error("Use components for a style or sceneId and rules for a walkthrough. Keep the two requests separate.");
  const p = store.project, workspace = store.root;
  if (!p) throw new Error("Open the project containing the approved graphics.");
  const current = () => {
    if (store.root !== workspace || store.project?.id !== p.id || store.project.revision !== request.revision)
      throw new Error("Project changed. Review a fresh draft.");
  };
  current();
  const id = spec.previousStyleId, name = prose(spec.name, 100), look = prose(spec.look), workflow = prose(spec.workflow);
  const purpose = spec.purpose === undefined ? undefined : prose(spec.purpose, 220);
  let key: string | undefined;
  if (id === undefined) {
    const packs = await privatePackDirectory(workspace, true), base = "style-" + hash(name.toLowerCase()).slice(0, 20);
    for (let n = 1; ; n++) {
      key = n === 1 ? base : `${base}-${n}`;
      const text = await fs.readFile(path.join(packs, key, "collection.json"), "utf8").catch(() => null);
      if (text === null && !await fs.lstat(path.join(packs, key)).then(() => true, () => false)) break;
      if (text && JSON.parse(text).name?.toLowerCase() === name.toLowerCase()) throw new Error("This style already exists. Supply previousStyleId to save its next version.");
    }
  }
  return inTemp(async temp => {
    const { needs, category, sample, cover } = spec;
    const changes = await readyChanges(store, { name, description: purpose, look, workflow, addScenes: spec.components,
      ...(spec.sounds?.length ? { addSounds: spec.sounds } : {}), needs, category, sample, cover }, id, temp);
    current();
    const added = new Set(changes.addScenes!.map(s => s.name)), heard = new Set((changes.addSounds ?? []).map(s => s.name));
    const { review, ...result } = await editItem(workspace, { id, digest: id && await itemDigest(workspace, id), kind: "style", changes, review: request.digest }, save, { key, describe(read, entries) {
      const main = read(entries[0].manifest), audio = main.sounds ? read(main.sounds).library.files as { id: string; name: string; group: string; path: string; seconds: number }[] : [];
      const choices = entries.filter(e => e.kind === "graphic").map(e => {
        const m = read(e.manifest), controls = (m.variables as Variable[]).filter(v => Object.hasOwn(m.parameters, v.id)).map(({ id, type, label }) => ({ id, type, label }));
        const art = changes.addScenes!.find(s => s.name === m.name)?.files.some(f => /\.(?:html|js|css|json|svg)$/i.test(f.path) && /data:image\/|<svg\b/i.test(f.data.toString()));
        return { id: e.id, name: m.name as string, kind: m.tags?.[0] as string, when: m.description as string, defaults: m.parameters, controls,
          sourceOnly: !controls.length, embeddedArt: !!art, retained: !added.has(m.name), files: m.files.map((f: any) => f.path) as string[] };
      });
      return { purpose: main.description as string | undefined, choices, audio, retainedSounds: audio.map(s => s.name).filter(n => !heard.has(n)) };
    } });
    if (!save) current();
    return { ...result, id: result.id!, look, workflow, review, digest: result.digest ?? review,
      scope: "Includes source text, embedded artwork and listed files. Review private material and source-only designs before saving. Personal rules stay on their original version. No timeline changes." };
  });
}
