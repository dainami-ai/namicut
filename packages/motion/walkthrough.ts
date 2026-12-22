import { createHmac, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { apply, timelineTranscript, type Clip, type Command, type Motion, type Project } from "../project-core";
import { isBuiltIn } from "../project-core/effects";
import { loadCursorTracks } from "../project-core/cursor-file";
import type { ProjectStore } from "../project-core/store";
import { packSource } from "./style-pack";
import { checkGraphic, loadLibraryGraphic, pinLibraryStyle } from "./library-items";
import { pinLibraryInstruction } from "./library-instructions";
import { checkPlacement, readPrivatePack, type Role, type SceneRules } from "./private-pack";

type Cue = { phrase: string } | { click: true } | { verifiedAt: number };
export type Binding = {
  sameFields?: string[];
  sceneId: string; digest: string; clipId?: string;
  intent?: "preview" | "apply";
  evidence?: { name: string; at: number }[];
  heading: { cue?: Cue; values: Motion["parameters"] };
  result: { cue?: Cue; values: Motion["parameters"] };
};

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const within = (c: Clip, t: number) => t >= c.start && t < c.start + c.duration;

// A review is usable only in the same running editor, project and agent session.
const reviewKey = randomBytes(32);

// Different MCP clients can serialize the same object keys in different orders.
function orderedKeys(_key: string, value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0))
    : value;
}

function openingSpeech(p: Project, clip: Clip) {
  const word = timelineTranscript(p, [clip.assetId!]).find(w => w.clipId === clip.id);
  if (!word) throw new Error("Missing opening speech. Transcribe the audible picture clip before previewing.");
  const speech = p.assets.find(a => a.id === clip.assetId)?.speech;
  if (speech?.method === "silero-vad") {
    const activity = speech.activity.find(a => a.end > clip.in && a.start < clip.in + clip.duration * (clip.speed ?? 1));
    if (activity) {
      const rate = clip.speed ?? 1;
      const onset = clip.start + Math.round((Math.max(activity.start, clip.in) - clip.in) / rate);
      // A word's end may straddle a long pause. Only use the independently
      // measured onset when the recognizer agrees within 150 ms of source time.
      if (Math.abs(onset - word.start) * rate <= 150000 && within(clip, onset)) return onset;
    }
    throw new Error("Opening speech and transcript disagree. Check the recording and realign the transcript.");
  }
  if (word.timingUncertain) throw new Error("Uncertain opening speech. Verify the transcript timing before placing.");
  return word.start;
}

function checkEvidence(rules: SceneRules, proof: Binding["evidence"], cue: number, start: number) {
  if (!Array.isArray(proof) || proof.length !== rules.requires.length ||
      !rules.requires.every(name => proof.filter(entry => entry?.name === name &&
        Number.isSafeInteger(entry.at) && entry.at >= cue && entry.at <= start).length === 1))
    throw new Error("Verify each required observation once between the result cue and its entrance: " + rules.requires.join(", "));
}

async function cueTime(p: Project, dir: string, clip: Clip, cue: Cue | undefined, role: Role, rule?: SceneRules[Role]) {
  if (rule === "speechStart" || rule === "click") {
    if (cue !== undefined) throw new Error("Omit the " + role + " cue. The pack resolves " + rule + " from this recording.");
    if (rule === "speechStart") return openingSpeech(p, clip);
    cue = { click: true };
  }
  const times: number[] = [];
  if (!cue || typeof cue !== "object" || Object.keys(cue).length !== 1)
    throw new Error("Supply one explicit cue for " + role + ".");
  if ((rule === "phrase" && !("phrase" in cue)) || (rule === "visual" && !("verifiedAt" in cue)))
    throw new Error("The saved " + role + " requires " + (rule === "phrase" ? "a unique phrase." : "a frame-verified event."));
  if ("phrase" in cue && typeof cue.phrase === "string" && normalize(cue.phrase)) {
    const words = timelineTranscript(p, [clip.assetId!]).filter(w => w.clipId === clip.id).flatMap(w =>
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
    throw new Error(`${role} cue ${times.length ? "is ambiguous" : "is missing"}. Check the recorded events and the selected shot. Matches: ${times.slice(0, 8).join(", ") || "none"}.`);
  return times[0];
}

type SceneCommand = Extract<Command, { type: "applyWalkthrough" }>;

/** Resolve against the current cut, never the example project's source times. */
export async function prepareWalkthrough(store: ProjectStore, p: Project, binding: Binding, destination: string, expectedReview?: string, owner = "") {
  const workspace = store.root, directory = store.directory;
  const selected = p.library?.style;
  const linked = await packSource(directory, selected, binding?.sceneId);
  const { pack, info } = await readPrivatePack(workspace, binding?.sceneId, linked?.root.path);
  if (binding.digest !== info.digest) throw new Error("Read the exact scene version with editor_library_get before using it.");
  if (binding.intent !== undefined && binding.intent !== "apply" && binding.intent !== "preview")
    throw new Error("Choose preview or apply intent.");
  if (expectedReview !== undefined && binding.intent !== "apply")
    throw new Error("Preview only. Request a fresh placement preview after the user asks to apply.");
  const candidates = p.clips.filter(c => (binding.clipId === undefined || c.id === binding.clipId) &&
    c.sourceStream !== "audio" && p.assets.some(a => a.id === c.assetId && a.kind === "video") &&
    !p.tracks.find(t => t.id === c.trackId)?.hidden);
  if (candidates.length !== 1) throw new Error("Choose one visible video clip with clipId. Found " + candidates.length + ".");
  const [clip] = candidates;
  const placements = [];
  for (const role of ["heading", "result"] as const) {
    const { slots, manifest, rect } = pack.graphics[role];
    checkPlacement(rect);
    const input = binding[role];
    const values = input?.values;
    if (!values || typeof values !== "object" || Array.isArray(values) ||
        slots.some(key => !Object.hasOwn(values, key) || String(values[key]).trim() === "") ||
        Object.keys(values).some(key => !slots.includes(key)))
      throw new Error(`Supply fresh ${role} values for exactly these slots: ${slots.join(", ")}.`);
    validateSceneValues(manifest.parameters, values);
    const cue = await cueTime(p, directory, clip, input.cue, role, pack.rules?.[role]);
    const start = cue + (role === "result" ? pack.delay : 0);
    if (role === "result" && pack.rules) checkEvidence(pack.rules, binding.evidence, cue, start);
    const end = start + manifest.duration;
    if (end > clip.start + clip.duration) throw new Error(`The ${role} would run past its picture. Choose a longer shot or shorter graphic.`);
    if (p.clips.some(c => c.motionId && c.start < end && c.start + c.duration > start))
      throw new Error("An existing graphic overlaps the proposed scene. Review the target area before placing.");
    placements.push({ role, cue, start, end, rect, values });
  }
  const [heading, result] = placements;
  const shared = binding.sameFields;
  if (shared !== undefined && (!Array.isArray(shared) || shared.length > 20 ||
      shared.some(key => typeof key !== "string" || !pack.graphics.heading.slots.includes(key) ||
        !pack.graphics.result.slots.includes(key) || heading.values[key] !== result.values[key])))
    throw new Error("Keep each sameFields value identical in both steps. Use only shared replacement slots.");
  if (heading.end > result.start) throw new Error("The heading must finish before the result. Check the cues or shorten the heading.");
  const sourceAt = (t: number) => clip.in + Math.round((t - clip.start) * (clip.speed ?? 1));
  if (pack.effect && !isBuiltIn(pack.effect.type)) throw new Error("Choose a native picture effect.");
  const effect: SceneCommand["effect"] = pack.effect && { type: "effectAdd", clipId: clip.id,
    effect: { type: pack.effect.type, params: pack.effect.params, from: sourceAt(result.start), to: sourceAt(result.end) } };
  const prefix = info.id.slice(0, info.id.lastIndexOf(":") + 1);
  const style = linked ? selected! : await pinLibraryStyle(workspace, prefix + "look", destination, { existing: selected, standaloneScene: true });
  const summary = { ...(style.lessons ? { lessons: style.lessons } : {}),
    ...(style.graphicDefaults ? { graphicDefaults: style.graphicDefaults } : {}), intent: binding.intent ?? "preview", evidence: binding.evidence, sceneId: info.id, version: info.version, clipId: clip.id, placements, effect,
    ...(linked ? { style: style.name, preservesGuidance: true } :
      { replacesStyle: selected?.name, style: info.name, skill: info.name + " walkthrough" }) };
  const review = binding.intent === "apply" ? createHmac("sha256", reviewKey)
    .update(JSON.stringify([owner, directory, p.id, p.revision, info.digest, binding, summary], orderedKeys)).digest("hex") : undefined;
  if (expectedReview !== undefined && review !== expectedReview) throw new Error("The placement changed. Preview the scene again.");
  const graphics: SceneCommand["graphics"] = [];
  try {
    for (const { role, start, rect, values } of placements) {
      const loaded = await loadLibraryGraphic(workspace, prefix + role, destination, linked ? selected : undefined, directory);
      const graphic = { motion: loaded.motion, start, rect };
      graphics.push(graphic);
      graphic.motion = checkGraphic(loaded, { version: info.version, parameters: values }, p.canvas, style);
    }
    let instructions = p.library?.instructions ?? [];
    if (!linked) {
      const skill = await pinLibraryInstruction(workspace, prefix + "walkthrough", destination);
      instructions = instructions.filter(pin =>
        !(pin.ref.collectionId.startsWith("pack-" + pack.series + "-v") && pin.ref.itemId === "walkthrough"));
      instructions.push(skill);
    }
    const command: SceneCommand = { type: "applyWalkthrough", style, instructions, graphics, effect };
    if ((await readPrivatePack(workspace, info.id, linked?.root.path)).info.digest !== info.digest) throw new Error("The pack changed. Inspect it again.");
    const project = apply(p, command, p.revision);
    // Only the scratch render gets this flag. Never persist it in the command.
    if (expectedReview === undefined) {
      project.motions = project.motions.map(m => graphics.some(g => g.motion.id === m.id)
        ? { ...m, checkWalkthroughText: true } : m);
    }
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

export async function applyWalkthrough(store: ProjectStore, revision: number, binding: Binding, review: string, owner = "") {
  const p = store.snapshot(), directory = store.directory;
  if (!p || revision !== p.revision || !review) throw new Error("Preview the walkthrough on the current revision first.");
  const prepared = await prepareWalkthrough(store, p, binding, directory, review, owner);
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
