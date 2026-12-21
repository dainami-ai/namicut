import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { apply, timelineTranscript, type Clip, type Command, type Motion, type Project } from "../project-core";
import { isBuiltIn } from "../project-core/effects";
import { loadCursorTracks } from "../project-core/cursor-file";
import type { ProjectStore } from "../project-core/store";
import { checkGraphic, loadLibraryGraphic, pinLibraryStyle } from "./library-items";
import { pinLibraryInstruction } from "./library-instructions";
import { readPrivatePack, type Role } from "./private-pack";

type Cue = { phrase: string } | { click: true } | { verifiedAt: number };
export type Binding = {
  sceneId: string; digest: string; clipId: string;
  heading: { cue: Cue; values: Motion["parameters"] };
  result: { cue: Cue; values: Motion["parameters"] };
};

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const within = (c: Clip, t: number) => t >= c.start && t < c.start + c.duration;

async function cueTime(p: Project, dir: string, clip: Clip, cue: Cue, role: Role) {
  const times: number[] = [];
  if (!cue || typeof cue !== "object" || Object.keys(cue).length !== 1)
    throw new Error("Supply one explicit cue for " + role + ".");
  if ("phrase" in cue && typeof cue.phrase === "string" && normalize(cue.phrase)) {
    const words = timelineTranscript(p).filter(w => within(clip, w.start)).flatMap(w =>
      normalize(w.text).split(" ").filter(Boolean).map(token => ({ token, start: w.start, uncertain: w.timingUncertain })));
    const wanted = normalize(cue.phrase).split(" ");
    words.forEach((word, i) => {
      if (wanted.every((token, j) => words[i + j]?.token === token)) {
        if (words.slice(i, i + wanted.length).some(w => w.uncertain)) throw new Error("Uncertain speech timing. Verify the event in frames first.");
        times.push(word.start);
      }
    });
  } else if ("click" in cue && cue.click === true) {
    const track = (await loadCursorTracks(p, dir)).find(t => t.assetId === clip.assetId);
    for (const click of track?.clicks ?? []) {
      const t = clip.start + Math.round((click.t * 1e6 - clip.in) / (clip.speed ?? 1));
      if (within(clip, t)) times.push(t);
    }
  } else if ("verifiedAt" in cue && Number.isSafeInteger(cue.verifiedAt) && within(clip, cue.verifiedAt)) {
    times.push(cue.verifiedAt);
  }
  if (times.length !== 1)
    throw new Error(`${role} cue ${times.length ? "is ambiguous" : "is missing"}. Inspect this recording and supply a unique phrase or verifiedAt timeline µs. Matches: ${times.slice(0, 8).join(", ") || "none"}.`);
  return times[0];
}

type SceneCommand = Extract<Command, { type: "applyWalkthrough" }>;

/** Resolve against the current cut, never the example project's source times. */
export async function prepareWalkthrough(store: ProjectStore, p: Project, binding: Binding, destination: string, expectedReview?: string) {
  const workspace = store.root, directory = store.directory;
  const { pack, info } = await readPrivatePack(workspace, binding?.sceneId);
  if (binding.digest !== info.digest) throw new Error("Read the exact scene version with editor_library_get before using it.");
  const clip = p.clips.find(c => c.id === binding.clipId);
  if (!clip || clip.sourceStream === "audio" || !p.assets.some(a => a.id === clip.assetId && a.kind === "video") ||
      p.tracks.find(t => t.id === clip.trackId)?.hidden)
    throw new Error("Choose a visible video clip in the new project.");
  const placements = [];
  for (const role of ["heading", "result"] as const) {
    const { slots, manifest, rect } = pack.graphics[role];
    const input = binding[role];
    const values = input?.values;
    if (!values || typeof values !== "object" || Array.isArray(values) ||
        slots.some(key => !Object.hasOwn(values, key) || String(values[key]).trim() === "") ||
        Object.keys(values).some(key => !slots.includes(key)))
      throw new Error(`Supply fresh ${role} values for exactly these slots: ${slots.join(", ")}.`);
    validateSceneValues(manifest.parameters, values);
    const cue = await cueTime(p, directory, clip, input.cue, role);
    const start = cue + (role === "result" ? pack.delay : 0);
    const end = start + manifest.duration;
    if (end > clip.start + clip.duration) throw new Error(`The ${role} would run past its picture. Choose a longer shot or shorter graphic.`);
    if (p.clips.some(c => c.motionId && c.start < end && c.start + c.duration > start))
      throw new Error("An existing graphic overlaps the proposed scene. Review the target area before placing.");
    placements.push({ role, cue, start, end, rect, values });
  }
  const [heading, result] = placements;
  if (heading.end > result.start) throw new Error("The heading must finish before the result. Check the cues or shorten the heading.");
  const sourceAt = (t: number) => clip.in + Math.round((t - clip.start) * (clip.speed ?? 1));
  if (pack.effect && !isBuiltIn(pack.effect.type)) throw new Error("Choose a native picture effect.");
  const effect: SceneCommand["effect"] = pack.effect && { type: "effectAdd", clipId: clip.id,
    effect: { type: pack.effect.type, params: pack.effect.params, from: sourceAt(result.start), to: sourceAt(result.end) } };
  const prefix = info.id.slice(0, info.id.lastIndexOf(":") + 1);
  const summary = { sceneId: info.id, version: info.version, clipId: clip.id, placements, effect,
    replacesStyle: p.library?.style?.name, style: info.name, skill: info.name + " walkthrough" };
  const review = createHash("sha256").update(JSON.stringify([p.id, p.revision, info.digest, summary])).digest("hex");
  if (expectedReview !== undefined && review !== expectedReview) throw new Error("The placement changed. Preview the scene again.");
  const graphics: SceneCommand["graphics"] = [];
  try {
    for (const { role, start, rect, values } of placements) {
      const loaded = await loadLibraryGraphic(workspace, prefix + role, destination);
      const graphic = { motion: loaded.motion, start, rect };
      graphics.push(graphic);
      graphic.motion = checkGraphic(loaded, { version: info.version, parameters: values }, p.canvas);
    }
    const style = await pinLibraryStyle(workspace, prefix + "look", destination);
    const skill = await pinLibraryInstruction(workspace, prefix + "walkthrough", destination);
    const instructions = (p.library?.instructions ?? []).filter(pin =>
      !(pin.ref.collectionId.startsWith("pack-" + pack.series + "-v") && pin.ref.itemId === "walkthrough"));
    instructions.push(skill);
    const command: SceneCommand = { type: "applyWalkthrough", style, instructions, graphics, effect };
    if ((await readPrivatePack(workspace, info.id)).info.digest !== info.digest) throw new Error("The pack changed. Inspect it again.");
    const project = apply(p, command, p.revision);
    return { command, project, summary, review };
  } catch (error) {
    await removeUnplacedGraphics(destination, graphics);
    throw error;
  }
}

function validateSceneValues(defaults: Motion["parameters"], values: Motion["parameters"]) {
  for (const [key, value] of Object.entries(values)) {
    if ((Object.hasOwn(defaults, key) && typeof defaults[key] !== typeof value) ||
        (typeof value === "string" && value.length > 1000)) throw new Error("Check the type and length of " + key + ".");
  }
}

async function removeUnplacedGraphics(directory: string, graphics: SceneCommand["graphics"]) {
  for (const { motion } of graphics) if (motion.package)
    await fs.rm(path.join(directory, "motion-sources", motion.package.id), { force: true, recursive: true });
}

export async function applyWalkthrough(store: ProjectStore, revision: number, binding: Binding, review: string) {
  const p = store.snapshot(), directory = store.directory;
  if (!p || revision !== p.revision || !review) throw new Error("Preview the walkthrough on the current revision first.");
  const prepared = await prepareWalkthrough(store, p, binding, directory, review);
  const { command, summary } = prepared;
  let saved: Project;
  try {
    saved = await store.commit(command, revision, { projectId: p.id, directory });
  } catch (error) {
    await removeUnplacedGraphics(directory, command.graphics);
    throw error;
  }
  return { ...summary, revision: saved.revision, projectId: p.id, graphics: command.graphics.map(({ motion }) => ({
    motionId: motion.id, clipId: saved.clips.find(c => c.motionId === motion.id)!.id, templateId: motion.templateId,
  })) };
}
