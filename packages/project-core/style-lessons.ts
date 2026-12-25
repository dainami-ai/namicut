// A preference is a condition and an editing decision, never an entire review packet.
export const lessonPhases = ["plan", "source", "design", "review"] as const;
export type StyleLesson = {
  key: string;
  phase: typeof lessonPhases[number];
  when: string;
  use: string;
  componentId?: string;
  referenceId?: string;
  example?: string;
};
type Members = readonly { id: string; kind: string; files: string[] }[];
const line = (s: unknown, limit: number) => typeof s === "string" && !!s.trim() && s === s.trim() &&
  s.length <= limit && !/[\x00-\x1f\x7f]/.test(s);
const wordsOf = (s: string) => s.toLowerCase().replace(/’/g,"'").replace(/\s+/g," ").trim();
const normalized = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\p{P}\s]+/gu, " ").trim();

export function validateLessons(data: unknown, members: Members = []): asserts data is StyleLesson[] {
  if (!Array.isArray(data) || data.length > 20) throw new Error("Keep up to 20 style rules. Consolidate or forget an old rule first.");
  const keys = new Set<string>(), conditions = new Set<string>();
  for (const r of data) {
    if (!r || typeof r.key !== "string" || !/^[a-z][a-z0-9-]{0,47}$/.test(r.key) ||
        !lessonPhases.includes(r.phase) || !line(r.when,100) || !line(r.use,280) ||
        Object.keys(r).some(k => !["key","phase","when","use","componentId","referenceId","example"].includes(k)))
      throw new Error("Give a short stable rule key, phase, condition and editing instruction.");
    const condition = r.phase + "/" + normalized(r.when);
    if (keys.has(r.key) || conditions.has(condition)) throw new Error("This rule or condition already exists. Review it and replace by key.");
    keys.add(r.key);
    conditions.add(condition);
    if (r.componentId !== undefined && !members.some(m => m.id === r.componentId && (m.kind === "scene" || m.kind === "graphic")))
      throw new Error("Choose an editable graphic or scene from this style pack.");
    const reference = members.find(m => m.id === r.referenceId && m.kind === "instruction");
    if (r.referenceId !== undefined && !reference) throw new Error("Choose a reference skill from this style pack.");
    if (r.example !== undefined && (!line(r.example,120) || /[\\/]/.test(r.example) ||
        reference?.files.filter(f => f.split("/").pop() === r.example).length !== 1))
      throw new Error("Choose one example filename from the reference skill.");
  }
}

// A hint is never permission. Keep ambiguous language local until the client can
// quote an affirmative instruction, including for replacement and removal.
const limited = /\b(?:this (?:one|time|video|project|edit) only|only (?:in |for )?this|just (?:for )?this|for now|one[- ]off|rest of this (?:video|edit|project))\b/;
const refusal = /\b(?:no|not|never|cannot|dont|wont|didnt|\w+n't|do not|no longer)\b/;
const uncertain = /\b(?:maybe|might|perhaps|consider|not sure|what if|should (?:we|i|you)|could we|do we|can we|would it)\b/;
const future = /\b(?:future|subsequent) (?:videos?|edits?|projects?|episodes?|demos?|walkthroughs?)\b|\b(?:from now on|going forward|next time|as (?:my |the |a )?(?:style )?default)\b/;
const politeRequest = /^(?:can|could|would) you /;
const ambiguous = (s: string) => uncertain.test(s) || (s.includes("?") && !politeRequest.test(s));

export function assessFeedback(text: string) {
  if (typeof text !== "string" || !text.trim()) throw new Error("Read a review note or quote the user's feedback.");
  const words = wordsOf(text);
  if (limited.test(words)) return "local";
  if (future.test(words)) return refusal.test(words) || ambiguous(words) ? "clarify" : "future-candidate";
  if (/\b(?:always|whenever|remember|every time|every video|every project|default|reuse)\b/.test(words)) return "clarify";
  const across = /\b(?:(?:throughout|across) (?:this|the) (?:video|edit|project)|all of these|for all of them|check (?:for )?the rest)\b/;
  const repeated = /\b(?:all (?:the |these |other |matching )?|every |each )(?:full screen|screen overlay|steps?|titles?|scenes?|clips?|headers?|overlays?|logos?|captions?|transitions?|graphics?)\b/;
  if (across.test(words) || repeated.test(words)) return "project";
  return "local";
}

// The agent owns the conversation. This guard cannot authenticate its quotation.
export function permitsLessonChange(action: "remember" | "replace" | "forget", quote: string) {
  if (typeof quote !== "string" || !quote.trim() || quote.length > 1000) return false;
  const words = wordsOf(quote);
  if (limited.test(words) || refusal.test(words) || ambiguous(words)) return false;
  const sentences = words.split(/[.!;]\s+/);
  // A correction may be followed by details about the rest of the edit.
  // Keep uncertainty and cancellation checks on the whole quote.
  if (/\b(?:cancel|scratch that|changed my mind|hold off|ignore that|wait a minute|on second thought|just this one)\b/.test(words)) return false;
  if (action !== "forget" && /\b(?:forget|stop remembering)\b/.test(words)) return false;
  const sentence = action === "forget" ? sentences.at(-1)! : sentences.find(s => future.test(s)) ?? "";
  const request = sentence.replace(politeRequest, "")
    .replace(/^(?:for (?:all )?future \w+|from now on|going forward|next time)[, ]+/, "")
    .replace(/^(?:please |i want you to |i'd like you to )/, "");
  const removal = /^(?:forget|stop remembering)\b|^(?:delete|remove)\b.{0,60}\b(?:default|preference|rule)\b/.test(request);
  if (action === "forget") return removal;
  return !removal && future.test(sentence) &&
    /^(?:remember|save|store|keep|use|apply|show|make|set|reuse|replace|change|switch|add|hold|zoom|prefer|update|include|default)\b/.test(request);
}
