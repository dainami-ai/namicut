import { checkOperation } from "../project-core/operation-scope";
// Tastes learnt from review notes, saved into a style pack's prefs.json. Only into a library folder the user made
// writable in NamiCut, only with the digest the writer last read, never through the project's pinned copy.
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import { listLibrary, resolveLibraryItem } from "./catalogue";
import { validateGraphicDefaults, type GraphicDefault, type GuidancePin } from "../project-core/library-context";
import { packInstruction, packSource } from "./style-pack";
import { assessFeedback, permitsLessonChange, validateLessons, type StyleLesson } from "../project-core/style-lessons";
import type { Motion, Project } from "../project-core";
import { graphicFingerprint, graphicSettings, validateGraphicStyle } from "../project-core/graphic-matches";

export type StylePref = { note: string; date: string; source: string; project?: string | null };
const hash = (v: Buffer) => createHash("sha256").update(v).digest("hex");
const writing = new Map<string, Promise<unknown>>();
function styleScope({ ref: { collectionId, itemId, version, digest } }: GuidancePin) {
  return hash(Buffer.from(JSON.stringify([collectionId, itemId, version, digest])));
}

async function serialize<T>(file: string, run: () => Promise<T>) {
  const next = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(run);
  writing.set(file, next);
  try { return await next; } finally { if (writing.get(file) === next) writing.delete(file); }
}

async function prefsFile(workspace: string, styleId: string) {
  const { item, root, file } = await resolveLibraryItem(workspace, styleId);
  if (item.kind !== "style" || !file.endsWith(".json")) throw new Error("Choose a style pack");
  const manifest = JSON.parse(await fs.readFile(file, "utf8"));
  if (typeof manifest.prefs !== "string") throw new Error("This style has no tastes file");
  const name = path.posix.join(path.posix.dirname(item.path), manifest.prefs);
  return { root, name, file: await confined(root.path, path.join(root.path, name)) };
}
/** The style's tastes and the digest a writer must send back. */
export async function readStylePrefs(workspace: string, styleId: string) {
  const { file } = await prefsFile(workspace, styleId);
  const bytes = await fs.readFile(file);
  if (bytes.length > 1_000_000) throw new Error("Tastes file exceeds 1 MB");
  const data = JSON.parse(bytes.toString("utf8"));
  return { styleId, prefs: (Array.isArray(data.prefs) ? data.prefs : []) as StylePref[], digest: hash(bytes) };
}
/** The connected library style a project's pinned style came from. */
export async function styleIdForPin(workspace: string, pin: GuidancePin) {
  const listing = await listLibrary(workspace, { kind: "style", limit: 200 });
  const match = listing.items.find(i => i.kind === "style" && i.itemId === pin.ref.itemId && i.collectionId.slice(i.rootId.length + 1) === pin.ref.collectionId);
  if (!match) throw new Error("Connect the library folder this style came from");
  return match.id;
}
export async function addStylePref(workspace: string, r: { styleId: string; note: string; project?: string; expectedDigest: string }) {
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (!note || note.length > 500) throw new Error("A taste is 1 to 500 characters");
  const { root, file } = await prefsFile(workspace, r.styleId);
  const config = JSON.parse(await fs.readFile(await confined(workspace, path.join(workspace, ".nami-editor/workspace.json")), "utf8"));
  if (!config.libraryWriteRoots?.includes(root.id)) throw new Error("Make this library folder writable in NamiCut first (Library → choose a save folder)");
  const run = async () => {
    const bytes = await fs.readFile(file);
    if (hash(bytes) !== r.expectedDigest) throw new Error("Tastes changed. Read them again, then retry.");
    const data = JSON.parse(bytes.toString("utf8"));
    const prefs: StylePref[] = Array.isArray(data.prefs) ? data.prefs : [];
    if (prefs.length >= 500) throw new Error("This style has 500 tastes. Remove some first.");
    prefs.push({ note, date: new Date().toISOString().slice(0, 10), source: "review", ...(r.project ? { project: String(r.project).slice(0, 200) } : {}) });
    await atomic(file, { ...data, schema: data.schema || "namicut.style-prefs/1", prefs }, checkOperation);
    return { styleId: r.styleId, prefs, digest: hash(await fs.readFile(file)) };
  };
  return serialize(file, run);
}

const signatureOf = (m: Motion) => hash(Buffer.from(graphicFingerprint(m)));
type Remember = { clipId: string; keys: string[]; revision: number };

export function graphicDefault(project: Project, request: Remember): GraphicDefault {
  if (request.revision !== project.revision) throw new Error("Read the current graphic before saving its style");
  const clip = project.clips.find(c => c.id === request.clipId);
  const m = project.motions.find(m => m.id === clip?.motionId);
  if (!m?.templateId || !m.templateVersion || !m.package?.sourceId || !m.package.files.length ||
      m.media?.length || clip?.bindings?.length || clip?.needsSync?.length)
    throw new Error("Choose an unbound pinned library graphic");
  if (!Array.isArray(request.keys) || request.keys.some(k => typeof k !== "string"))
    throw new Error("Specify the approved controls");
  const settings = graphicSettings(m);
  const parameters = Object.fromEntries(request.keys.map(k => [k, settings[k]]));
  validateGraphicStyle(m, parameters);
  return { signature: signatureOf(m), parameters };
}

export function withGraphicDefaults(m: Motion, preferences?: GraphicDefault[]): Motion {
  if (!preferences?.length || !m.templateId || !m.templateVersion || !m.package?.files.length || m.media?.length) return m;
  const signature = signatureOf(m);
  const pref = preferences.find(p => p.signature === signature);
  if (!pref) return m;
  validateGraphicStyle(m, pref.parameters);
  return { ...m, parameters: { ...m.parameters, ...pref.parameters } };
}

type PreferenceRequest = { action: "read"; clipId?: string } |
  ({ action: "remember"; expectedDigest: string; userSaid: string } & Remember) |
  { action: "forget"; expectedDigest: string; userSaid: string; signature: string; keys?: string[]; revision: number };

// Private workspace data, never a write to an installed pack. The pin's immutable
// identity scopes the defaults. Copy them into each project only at style selection.
export async function graphicPreferences(workspace: string, pin: GuidancePin,
  request: PreferenceRequest = { action: "read" }, current?: () => Project | undefined) {
  if (!request || !["read", "remember", "forget"].includes(request.action)) throw new Error("Choose read, remember or forget");
  const scope = styleScope(pin);
  const folder = path.join(workspace, ".nami-editor");
  const file = path.join(folder, "graphic-" + scope + ".json");
  const read = async () => {
    const bytes = await fs.lstat(file).then(async stat => {
      if (!stat.isFile() || stat.size > 1_000_000) throw new Error("Invalid graphic preferences file");
      return fs.readFile(await confined(workspace, file));
    }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return Buffer.from("[]");
    });
    const defaults: unknown = JSON.parse(bytes.toString("utf8"));
    validateGraphicDefaults(defaults);
    return { defaults, digest: hash(bytes) };
  };
  if (request.action === "read") {
    const state = await read();
    if (request.clipId === undefined) return state;
    const project = current?.();
    const clip = project?.clips.find(c => c.id === request.clipId);
    const motion = project?.motions.find(m => m.id === clip?.motionId);
    if (!motion?.package || project?.library?.style !== pin) throw new Error("Read the current library graphic again.");
    return { ...state, selectedSignature: signatureOf(motion) };
  }
  // Require an explicit user instruction from the client. Never persist the quote.
  if (typeof request.userSaid !== "string" || !request.userSaid.trim() || request.userSaid.length > 1000)
    throw new Error("Quote the user's instruction to remember or forget this default. Otherwise keep the change in this video.");
  const run = async () => {
    const state = await read();
    if (request.expectedDigest !== state.digest) throw new Error("Graphic defaults changed. Read them again.");
    await confined(workspace, folder);
    const project = current?.();
    if (!project || project.library?.style !== pin || project.revision !== request.revision)
      throw new Error("Read the current graphic and selected style again.");
    const prior = state.defaults;
    const saved = request.action === "remember" ? graphicDefault(project, request) : undefined;
    const signature = request.action === "forget" ? request.signature : saved!.signature;
    const parameters = { ...prior.find(d => d.signature === signature)?.parameters };
    if (saved) Object.assign(parameters, saved.parameters);
    else {
      const keys = request.keys ?? Object.keys(parameters);
      if (!Array.isArray(keys) || !keys.length || keys.some(k => typeof k !== "string" || !Object.hasOwn(parameters, k)))
        throw new Error("Choose saved graphic controls to forget");
      for (const key of keys) delete parameters[key];
    }
    const defaults = prior.filter(d => d.signature !== signature);
    if (Object.keys(parameters).length) defaults.push({ signature, parameters });
    validateGraphicDefaults(defaults);
    if (Buffer.byteLength(JSON.stringify(defaults, null, 2)) > 1_000_000) throw new Error("Graphic preferences exceed 1 MB");
    await atomic(file, defaults, checkOperation);
    return read();
  };
  return serialize(file, run);
}

type Permission = { revision: number; expectedDigest: string; userSaid: string };
type Feedback = { action: "read" } |
  { action: "assess"; revision: number; noteId?: string; text?: string } |
  ({ action: "remember" | "replace"; rule: StyleLesson } & Permission) |
  ({ action: "forget"; key: string } & Permission);

export async function styleLessons(workspace: string, pin: GuidancePin, request: Feedback = {action:"read"},
  current?: () => Project | undefined, directory?: string) {
  const scope = styleScope(pin);
  const folder = path.join(workspace, ".nami-editor");
  const file = path.join(folder, "lessons-" + scope + ".json");
  const read = async () => {
    const bytes = await fs.lstat(file).then(async stat => {
      if (!stat.isFile() || stat.size > 100_000) throw new Error("Invalid style lesson file.");
      return fs.readFile(await confined(workspace, file));
    }).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return Buffer.from("[]");
    });
    const rules: unknown = JSON.parse(bytes.toString("utf8"));
    validateLessons(rules, pin.pack?.members);
    return { rules, digest: hash(Buffer.concat([Buffer.from(scope),bytes])) };
  };
  if (request?.action === "read") return read();
  const active = () => {
    const p = current?.();
    if (!p || p.library?.style !== pin || p.revision !== request.revision)
      throw new Error("Refresh the current style and revision before using feedback.");
    return p;
  };
  if (request?.action === "assess") {
    const state = await read();
    const p = active();
    if ((request.noteId === undefined) === (request.text === undefined))
      throw new Error("Supply one current review note ID or chat text.");
    const text = request.noteId === undefined ? request.text : p.reviews?.find(n => n.id === request.noteId)?.text;
    if (!text) throw new Error("Read the current feedback again.");
    return { ...state, scope: assessFeedback(text), saved: false,
      next: "Check intent and exceptions. A suggested scope never authorizes a future rule. Keep a local edit local." };
  }
  if (!request || !["remember","replace","forget"].includes(request.action))
    throw new Error("Choose read, assess, remember, replace or forget.");
  if (!permitsLessonChange(request.action, request.userSaid))
    throw new Error("Quote the user's explicit request to save for future videos or forget a rule. Otherwise keep this local.");
  return serialize(file, async () => {
    const state = await read();
    if (state.digest !== request.expectedDigest) throw new Error("Style rules changed. Read them again before writing.");
    const rules = state.rules.slice();
    const key = request.action === "forget" ? request.key : request.rule?.key;
    const index = rules.findIndex(r => r.key === key);
    if (request.action === "remember" && index !== -1) throw new Error("This rule exists. Review it before replacing.");
    if (request.action !== "remember" && index === -1) throw new Error("Choose an existing rule key.");
    if (request.action === "forget") rules.splice(index,1);
    else rules[index < 0 ? rules.length : index] = request.rule;
    validateLessons(rules, pin.pack?.members);
    // Verify actual project-owned files before recommending this component in another edit.
    if (request.action !== "forget" && (request.rule.referenceId || request.rule.componentId)) {
      const { referenceId, componentId, example } = request.rule;
      if (!directory) throw new Error("Open the selected pack in its project first.");
      if (componentId) await packSource(directory, pin, componentId);
      if (referenceId) {
        const skill = await packInstruction(directory, pin, referenceId);
        if (example && !skill.files.some(f => f.path.endsWith("/" + example) && ["video","image","reference"].includes(f.role)))
          throw new Error("Choose an example from the reference skill's media.");
      }
    }
    await confined(workspace, folder);
    active();
    await atomic(file, rules, checkOperation);
    return { ...await read(), saved: true, applies: "Future selections of this exact style. Existing projects keep their selections." };
  });
}
