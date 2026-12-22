import { frameIndexAt, frameTime, type FrameRange } from "./frames";

const roles = {
  build: ["problem", "input", "action", "result"],
  process: ["input", "action", "result"],
  choice: ["input", "action", "result"],
  presenter: ["presenter"],
} as const;

type Step = { role: typeof roles[keyof typeof roles][number]; at: number; expect: string; text?: string };
export type Story = {
  kind: keyof typeof roles; goal: string; subject: string; source: "recording" | "illustration";
  steps: Step[]; through: number; carryText?: string;
};

const phrase = (s: unknown, max = 180) => typeof s === "string" && !!s.trim() && s.length <= max;
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const anchor = (s: unknown) => typeof s === "string" && phrase(s, 80) && !!normalize(s);

/** Times are absolute timeline µs. 'through' ends the last explanatory phrase, exclusive. */
export function storySamples(plan: Story, range: FrameRange, fps: number) {
  if (!plan || typeof plan.kind !== "string" || !Object.hasOwn(roles, plan.kind) ||
      !phrase(plan.goal) || !phrase(plan.subject) || !["recording","illustration"].includes(plan.source))
    throw new Error("Give the story kind, viewer goal, subject and source (recording or illustration).");
  const expected = roles[plan.kind];
  if (!Array.isArray(plan.steps) || plan.steps.length !== expected.length ||
      expected.some((role, i) => plan.steps[i]?.role !== role))
    throw new Error("Show the required steps in order: " + expected.join(" → ") + ". Name missing evidence before rendering.");
  if (plan.kind === "presenter" && (plan.source !== "recording" || plan.carryText !== undefined))
    throw new Error("Use the recorded presenter without a demonstration anchor.");
  if (plan.carryText !== undefined && !anchor(plan.carryText)) throw new Error("Choose a short visible identifier to follow.");
  if (plan.kind === "choice") {
    const labels = [plan.carryText, plan.steps[1].text, plan.steps[2].text];
    if (!labels.every(anchor) || new Set(labels.map(label => normalize(label!))).size !== labels.length)
      throw new Error("For a choice supply distinct visible phrases for the item (carryText), deciding detail (action.text) and outcome (result.text).");
  }
  if (!Number.isSafeInteger(plan.through) || plan.through > range.end || plan.through <= range.start)
    throw new Error("Include the last explanatory word in the preview. Set through to its end in timeline µs.");
  let previous = -1;
  const samples = plan.steps.map(step => {
    const frame = frameIndexAtSafe(step.at, range, fps);
    if (frame <= previous || step.at >= plan.through || !phrase(step.expect))
      throw new Error("Choose distinct ordered frames with a visible expectation before through for " + step.role + ".");
    const request = plan.kind === "build" && step.role === "input";
    if (((step.text !== undefined || request) && !anchor(step.text)) || (request && normalize(step.text!).length < 3))
      throw new Error("Supply a short visible phrase from the actual request for " + step.role + ". A product name alone is insufficient.");
    previous = frame;
    const follow = plan.kind === "choice" || step.role === "input" || step.role === "result";
    const words = [step.text, follow && step.text !== plan.carryText ? plan.carryText : undefined];
    return { role: step.role as Step["role"] | "hold", at: frameTime(range, fps, frame), frame,
      expect: step.expect, words: words.filter((s): s is string => !!s) };
  });
  const last = samples[samples.length - 1];
  const frame = frameIndexAtSafe(plan.through - 1, range, fps);
  if (frame <= last.frame) throw new Error("Leave time to read the result or see the reaction through the final word.");
  samples.push({ ...last, role: "hold", at: frameTime(range, fps, frame), frame });
  return samples;
}

function frameIndexAtSafe(time: number, range: FrameRange, fps: number) {
  if (!Number.isSafeInteger(time) || time < range.start || time >= range.end || !Number.isFinite(fps) || fps <= 0)
    throw new Error("Choose a cue in timeline µs inside this preview.");
  return frameIndexAt(time - range.start, fps);
}

export type StorySample = ReturnType<typeof storySamples>[number];
type Observation = { lines?: string[]; changed?: boolean };

/** Missing OCR is uncertainty. A text match never certifies the action or the claim. */
export function compareStory(plan: Story, samples: StorySample[], observed: Observation[]) {
  const issues: { role: string; at: number; reason: string }[] = [];
  let unread = false;
  const evidence = samples.map(({ role, at, expect, words }, i) => {
    const frame = observed[i];
    if (!frame) throw new Error("Missing rendered sample for " + role);
    const recognized = frame.lines?.map(normalize);
    const checks = words.map(text => {
      const found = recognized?.some(line => (" " + line + " ").includes(" " + normalize(text) + " "));
      if (found === undefined) unread = true;
      if (found === false) issues.push({ role, at, reason: "Text not detected: " + text + ". Inspect the frame and timing." });
      return { text, found: found ?? "unavailable" };
    });
    if (role === "action" || role === "result") {
      if (frame.changed === false) issues.push({ role, at, reason: "No visible change from the preceding step. Check the operation." });
      if (frame.changed === undefined) unread = true;
    }
    return { role, at, expect, checks, changedSincePrevious: frame.changed };
  });
  return { kind: plan.kind, subject: plan.subject, goal: plan.goal, source: plan.source, through: plan.through,
    status: issues.length ? "flagged" : unread ? "unverified" : "visual_review_required", issues, evidence,
    next: plan.kind === "presenter" ? "Watch the reaction and listen for a clean join. No demonstration is required." :
      plan.kind === "choice" ? "Watch the operation and final hold. Check the deciding detail and outcome belong to the chosen item, even when the same words appear beside another option. Compare the alternative and resolve flags or report missing evidence." :
      "Inspect the video and sheet. Confirm the same subject, actual operation, legible result and final hold. Resolve flags or report the missing evidence. Text and frame changes cannot prove meaning." };
}
