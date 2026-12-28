import { moveFile } from "../project-core/files";
import { checkOperation } from "../project-core/operation-scope";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseHTML } from "linkedom";
import { confined, type ProjectStore } from "../project-core/store";
import type { Motion, Project, Rect } from "../project-core";
import { type ClipEffect, isBuiltIn } from "../project-core/effects";
import { heldAfter } from "../project-core/scene-length";
import { privatePackDirectory, resolveLibraryItem } from "./catalogue";
import { encodeCommunityArchive } from "./community";
import { loadGraphic, type GraphicManifest } from "./portable-graphic";
import { packageAsset, validateVariables } from "./source-package";

const hash = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
const roles = ["heading", "result"] as const;
export type Role = typeof roles[number];
type Component = { manifest: GraphicManifest; html: string; rect: Rect; slots: string[] };
export type SceneRules = {
  heading: "speechStart" | "phrase" | "visual";
  result: "click" | "phrase" | "visual";
  requires: string[];
  triggers?: Partial<Record<Role, string>>;
};
type Pack = {
  rules?: SceneRules;
  name: string; look: string; workflow: string; generation: number; series: string;
  delay: number; effect?: Pick<ClipEffect, "type" | "params">;
  graphics: Record<Role, Component>;
};
export type PackSpec = {
  rules?: SceneRules;
  name?: string; look?: string; workflow?: string; headingClipId?: string; resultClipId?: string;
  effectId?: string; delay?: number; headingSize?: number; accent?: string;
};

export function prose(value: unknown, max = 4000) {
  if (typeof value !== "string" || !value.trim() || value.length > max ||
      /[\x00-\x08\x0b-\x1f]|file:\/\/|(?:^|\s)(?:\/(?:Users|home|private|Volumes)\/|[A-Za-z]:\\)/i.test(value))
    throw new Error("Provide reusable wording without local paths, up to " + max + " characters.");
  return value.trim();
}

function checkedRules(value?: SceneRules, legacy = false): SceneRules {
  if (!value || !["speechStart", "phrase", "visual"].includes(value.heading) ||
      !["click", "phrase", "visual"].includes(value.result) ||
      Object.keys(value).some(k => !["heading", "result", "requires", "triggers"].includes(k)) ||
      !Array.isArray(value.requires) || !value.requires.length || value.requires.length > 8)
    throw new Error("Set rules.heading (speechStart, phrase or visual), rules.result (click, phrase or visual) and 1–8 required observations in rules.requires.");
  const requires = value.requires.map(key => prose(key, 100));
  if (new Set(requires.map(k => k.toLowerCase())).size !== requires.length)
    throw new Error("Name each required observation once.");
  if (value.triggers !== undefined && (!value.triggers || typeof value.triggers !== "object" ||
      Array.isArray(value.triggers) || Object.keys(value.triggers).some(k => !roles.includes(k as Role) || value[k as Role] !== "visual")))
    throw new Error("Name triggers only for visual roles.");
  const triggers: SceneRules["triggers"] = {};
  for (const role of roles) if (value[role] === "visual") {
    if (legacy && value.triggers === undefined) continue;
    const action = value.triggers?.[role];
    if (typeof action !== "string" || requires.some(r => r.toLowerCase() === action.trim().toLowerCase()))
      throw new Error("Describe the precise action in rules.triggers." + role + " separately from the required observations.");
    triggers[role] = prose(action, 160);
  }
  return { heading: value.heading, result: value.result, requires, ...(Object.keys(triggers).length ? { triggers } : {}) };
}

// Render from the structured fields every time, so a version update cannot keep an old delay.
function timingInstructions(rules: SceneRules | undefined, delay: number) {
  if (!rules?.triggers) return "";
  const lines = roles.flatMap(role => rules.triggers?.[role] ? [role + " trigger — " + rules.triggers[role]] : []);
  return ["", "", "## Visual timing", ...lines,
    "Inspect consecutive frames around each action. Set verifiedAt to the action itself. NamiCut adds the result delay of " + delay + " µs once.",
    "Check these separately by the result entrance — " + rules.requires.join(", ") + ".",
    "Supply each observation time in evidence. Never use readiness as the trigger or add the delay yourself. Stop if the action is ambiguous or proof is missing."
  ].join("\n");
}

export function checkPlacement(rect: Rect) {
  const { x, y, width, height } = rect;
  if (![x,y,width,height].every(Number.isFinite) || width <= 0 || height <= 0 ||
      x < 0 || y < 0 || x + width > 1.000001 || y + height > 1.000001)
    throw new Error("The graphic extends outside the canvas. Fit its box inside the video before saving or placing.");
}

async function capture(project: Project, directory: string, clipId: string | undefined, role: Role): Promise<Component> {
  const clip = project.clips.find(c => c.id === clipId);
  const motion = project.motions.find(m => m.id === clip?.motionId);
  const pkg = motion?.package;
  if (!clip || !motion || !pkg || pkg.files.length !== 1 || pkg.files[0].path !== pkg.entry ||
      !/\.html$/i.test(pkg.entry) || pkg.files[0].bytes > 2_000_000 || motion.media?.length || pkg.skipped?.length)
    throw new Error(`Choose a self-contained, editable HTML graphic for the ${role}. Keep footage and other assets on the timeline.`);
  if (clip.in || clip.duration !== motion.duration || (clip.speed ?? 1) !== 1 || heldAfter(motion) !== undefined)
    throw new Error("Use a full, untrimmed graphic to save its animation.");
  const file = await packageAsset(directory, [pkg], pkg.id, pkg.entry);
  const bytes = await fs.readFile(file);
  if (bytes.length !== pkg.files[0].bytes || hash(bytes) !== pkg.files[0].hash) throw new Error("Graphic source changed. Review the updated source first.");
  const html = bytes.toString("utf8");
  if (/(?:nami-(?:media|motion):|file:\/\/|data:(?:audio|video|image)|\/(?:Users|Volumes|home|private)\/|[a-z]:\\|<video\b|<audio\b)/i.test(html))
    throw new Error("Remove local references and embedded media from the reusable graphic.");
  const root = parseHTML(html).document.querySelector("[data-composition-id]");
  const width = Number(root?.getAttribute("data-width") || 1920), height = Number(root?.getAttribute("data-height") || 1080);
  if (!root || Math.abs(width / height - project.canvas.width / project.canvas.height) > .01)
    throw new Error("Match the graphic format to the original video before saving.");
  // Only explicit design controls inherit the current values. All copy and data
  // start at the component's authored defaults and must be supplied again on use.
  const parameters: Motion["parameters"] = {};
  const slots: string[] = [];
  for (const variable of pkg.variables) {
    const { id, type } = variable;
    if (!/^[A-Za-z][\w-]{0,63}$/.test(id) || type === "image") throw new Error("Use portable text, colour and numeric controls.");
    if (["color", "boolean", "enum"].includes(type) || (id === "size" && type === "number")) {
      parameters[id] = motion.parameters[id];
    } else {
      slots.push(id);
      if (variable.default !== undefined) parameters[id] = variable.default;
    }
  }
  if (!slots.length) throw new Error(`The ${role} needs editable text or data.`);
  validateVariables(pkg.variables, parameters);
  const manifest: GraphicManifest = {
    schema: "namicut.graphic/1", id: role, name: role === "heading" ? "Walkthrough heading" : "Walkthrough result",
    version: "1.0.0", engine: "hyperframes/1", entry: "index.html", width, height, duration: motion.duration,
    parameters, variables: pkg.variables, files: [{ path: "index.html", hash: hash(bytes), bytes: bytes.length }],
    ...(pkg.provenance ? { provenance: pkg.provenance } : {}),
  };
  checkPlacement(clip.rect);
  const { x, y, width: w, height: h } = clip.rect;
  return { manifest, html, rect: { x, y, width: w, height: h }, slots };
}

async function extract(project: Project, directory: string, spec: PackSpec): Promise<Pack> {
  const name = prose(spec.name, 80);
  const rules = checkedRules(spec.rules);
  let { headingClipId, resultClipId } = spec;
  if (headingClipId === undefined && resultClipId === undefined) {
    const clips = project.clips.filter(c => c.motionId && !project.tracks.find(t => t.id === c.trackId)?.hidden)
      .sort((a,b) => a.start - b.start);
    if (clips.length !== 2 || clips[0].start + clips[0].duration > clips[1].start)
      throw new Error("Choose an unambiguous headingClipId and resultClipId. Automatic selection needs exactly two sequential graphics.");
    headingClipId = clips[0].id;
    resultClipId = clips[1].id;
  }
  if (!headingClipId || !resultClipId || headingClipId === resultClipId) throw new Error("Choose separate heading and result graphics.");
  const graphics = {
    heading: await capture(project, directory, headingClipId, "heading"),
    result: await capture(project, directory, resultClipId, "result"),
  };
  const effect = project.clips.flatMap(c => c.effects ?? []).find(e => e.id === spec.effectId);
  if (spec.effectId && (!effect || !isBuiltIn(effect.type) || effect.keys?.length || effect.masks?.length))
    throw new Error("Choose an existing native effect without masks or keyframes, or omit it.");
  return {
    name, rules, series: hash(name.toLowerCase()).slice(0, 20), generation: 1,
    look: prose(spec.look), workflow: prose(spec.workflow), delay: 0, graphics,
    ...(effect ? { effect: { type: effect.type, params: { ...effect.params } } } : {}),
  };
}

function contents(pack: Pack, legacy = false) {
  const { name, look, workflow, series, generation, graphics, delay, effect } = pack;
  const version = `1.0.${generation - 1}`, id = `pack-${series}-v${generation}`;
  const files: { path: string; data: Buffer }[] = [];
  const add = (file: string, value: unknown) => files.push({ path: file, data: Buffer.from(typeof value === "string" ? value : JSON.stringify(value, null, 2)) });
  const items = [
    { id: "look", kind: "style", manifest: "style.json" },
    { id: "walkthrough", kind: "instruction", manifest: "instruction.json" },
    { id: "demo", kind: "scene", manifest: "scene.json" },
    ...roles.map(role => ({ id: role, kind: "graphic", manifest: role + "/graphic.json" })),
  ].map(item => ({ ...item, version }));
  const scene = {
    schema: "namicut.scene/1", id: "demo", version, name: name + " demonstration",
    media: "A video clip on the new timeline", delay, effect, rules: pack.rules,
    graphics: roles.map(role => {
      const { manifest, slots, rect } = graphics[role];
      return { role, slots, rect, duration: manifest.duration, defaults: manifest.parameters, width: manifest.width, height: manifest.height };
    }),
  };
  add("collection.json", { schema: "namicut.collection/1", id, version, name: name + " · " + version, items });
  add("style.json", { schema: "namicut.style/1", id: "look", version, name, guide: "STYLE.md",
    ...(legacy ? {} : { entryInstruction: "walkthrough" }), graphics: roles, instructions: ["walkthrough"], scenes: ["demo"], materials: [{ path: "scene.json", role: "reference" }] });
  add("STYLE.md", look);
  add("instruction.json", { schema: "namicut.instruction/1", id: "walkthrough", version, name: name + " walkthrough",
    description: "Edit a demonstration using this private pack. Inspect the demo scene and bind new footage and words.", entry: "SKILL.md" });
  const timing = timingInstructions(pack.rules, delay);
  add("SKILL.md", workflow + timing);
  add("scene.json", scene);
  for (const role of roles) {
    const { manifest, html } = graphics[role];
    add(role + "/graphic.json", { ...manifest, version });
    add(role + "/index.html", html);
  }
  // Exercise the same archive limits and format as a portable collection.
  const digest = hash(encodeCommunityArchive(files));
  return { files, info: { id: `private:${id}:demo`, name, version, digest, look, workflow, scene,
    ...(timing ? { timing: timing.trim(), fallback: "stop" } : {}),
    fields: roles.map(role => {
      const { slots, manifest } = graphics[role];
      return { role, inputs: slots.map(key => ({ key, type: manifest.variables.find(v => v.id === key)?.type })) };
    }),
    includes: files.map(f => f.path), excludes: ["recordings", "episode control overrides", "crop", "source times", "reviews", "chat"],
    note: "Includes the two HTML templates with their original code and defaults. Review them for private content before saving." } };
}

/** Reconstruct only known files. No archive, user path or arbitrary scene script is accepted. */
export async function readPrivatePack(workspace: string, ref: string, source?: string | { file: string }) {
  const match = typeof ref === "string" && /^[a-z0-9-]+:(pack-([a-f0-9]{20})-v([1-9]\d{0,5})):demo$/.exec(ref);
  if (!match) throw new Error("Choose the full walkthrough scene ID from editor_library_list.");
  // A connected collection can live under versions/<version>. A pinned
  // scene must always resolve inside the verified project copy.
  const file = typeof source === "string" ? await confined(source, path.join(source, match[1], "scene.json"))
    : (source ?? await resolveLibraryItem(workspace, ref)).file;
  if (path.basename(file) !== "scene.json") throw new Error("Expected a walkthrough scene manifest.");
  const dir = path.dirname(file);
  async function text(name: string) {
    const file = await confined(dir, path.join(dir, name));
    if ((await fs.stat(file)).size > 2_000_000) throw new Error("Pack file exceeds its limit.");
    return fs.readFile(file, "utf8");
  }
  const scene = JSON.parse(await text("scene.json"));
  async function component(role: Role) {
    const manifest: GraphicManifest = JSON.parse(await text(role + "/graphic.json"));
    const html = await text(role + "/index.html");
    const { rect, slots } = scene.graphics.find((g: any) => g.role === role);
    if (manifest.files.length !== 1 || manifest.files[0].hash !== hash(html)) throw new Error("Graphic changed. Restore this pack version.");
    return { manifest, html, rect, slots };
  }
  const rules = scene.rules === undefined ? undefined : checkedRules(scene.rules, true);
  const timing = timingInstructions(rules, scene.delay);
  const instructions = await text("SKILL.md");
  if (!instructions.endsWith(timing)) throw new Error("Scene and trigger instructions disagree. Restore this pack version.");
  const style = JSON.parse(await text("style.json"));
  const pack: Pack = {
    name: style.name, series: match[2], generation: Number(match[3]),
    rules,
    look: await text("STYLE.md"), workflow: instructions.slice(0, instructions.length - timing.length), delay: scene.delay, effect: scene.effect,
    graphics: { heading: await component("heading"), result: await component("result") },
  };
  const { info, files } = contents(pack, style.entryInstruction === undefined);
  info.id = ref;
  for (const f of files) if (await text(f.path) !== f.data.toString()) throw new Error("Pack files disagree. Restore the saved version.");
  return { pack, info, files };
}

export async function draftPack(store: ProjectStore, request: {
  revision: number; spec: PackSpec; sceneId?: string; digest?: string;
}, save = false) {
  const project = store.project, workspace = store.root, directory = store.directory;
  function current() {
    if (!project || store.root !== workspace || store.project?.id !== project.id || store.project?.revision !== request.revision)
      throw new Error("Project changed. Review a fresh draft.");
  }
  current();
  const { spec, sceneId } = request;
  const fields = ["rules", "name", "look", "workflow", "headingClipId", "resultClipId", "effectId", "delay", "headingSize", "accent"];
  if (!spec || typeof spec !== "object" || Array.isArray(spec) || Object.keys(spec).some(k => !fields.includes(k)))
    throw new Error("Provide the reusable setup using only " + fields.join(", ") + ".");
  if (sceneId && [spec.name, spec.headingClipId, spec.resultClipId, spec.effectId].some(v => v !== undefined))
    throw new Error("A new version updates design values or guidance. Start a separate pack to change the templates.");
  const pack = sceneId ? (await readPrivatePack(workspace, sceneId)).pack : await extract(project!, directory, spec);
  if (sceneId) {
    if (!Object.keys(spec).length) throw new Error("Choose a design or guidance change for the next version.");
    pack.generation++;
  }
  if (spec.rules !== undefined) pack.rules = checkedRules(spec.rules);
  if (spec.look !== undefined) pack.look = prose(spec.look);
  if (spec.workflow !== undefined) pack.workflow = prose(spec.workflow);
  if (spec.delay !== undefined) {
    if (!Number.isSafeInteger(spec.delay) || spec.delay < 0 || spec.delay > 5_000_000) throw new Error("Use a result delay from zero to five seconds in µs.");
    pack.delay = spec.delay;
  }
  if (spec.headingSize !== undefined) {
    const heading = pack.graphics.heading.manifest;
    if (!heading.variables.some(v => v.id === "size" && v.type === "number") ||
        !Number.isFinite(spec.headingSize) || spec.headingSize < 1 || spec.headingSize > heading.height)
      throw new Error("Choose a heading with a numeric size control and a size that fits the video.");
    heading.parameters.size = spec.headingSize;
  }
  for (const role of roles) {
    const { manifest } = pack.graphics[role];
    if (spec.accent !== undefined) {
      if (!manifest.variables.some(v => v.id === "accent" && v.type === "color")) throw new Error("Both graphics need an accent colour control.");
      manifest.parameters.accent = spec.accent;
    }
    validateVariables(manifest.variables, manifest.parameters);
  }
  const { files, info } = contents(pack);
  const review = hash(JSON.stringify([project!.id, request.revision, sceneId, info.digest]));
  if (save && request.digest !== review) throw new Error("Draft changed. Show a fresh draft before saving.");
  // Stage outside the discoverable tree. Cancel by discarding the digest. No draft persists.
  const parent = await confined(workspace, path.join(workspace, ".nami-editor"));
  const temp = await fs.mkdtemp(path.join(parent, ".namicut-draft-"));
  try {
    const folder = path.join(temp, "collection");
    for (const f of files) {
      const filename = path.join(folder, f.path);
      await fs.mkdir(path.dirname(filename), { recursive: true });
      await fs.writeFile(filename, f.data, { flag: "wx" });
    }
    for (const role of roles) await loadGraphic(path.join(folder, role), path.join(temp, "verify"));
    current();
    if (!save) return { ...info, review, saved: false };
    const root = await privatePackDirectory(workspace, true);
    const target = path.join(root, info.id.split(":")[1]);
    if (await fs.lstat(target).then(() => true, e => { if (e.code !== "ENOENT") throw e; return false; }))
      throw new Error("That version already exists. Start from the latest version or choose another name.");
    current();
    checkOperation();
    await moveFile(folder, target);
    return { ...info, review, saved: true };
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
}
