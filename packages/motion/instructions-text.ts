/** A style keeps its look, its editing steps and its song note in three files. People and agents read them as one text. */
export type InstructionParts = { look: string; workflow: string; mix?: string };
const LOOK = "## The look", STEPS = "## How to edit", SONG = "## The song";

/** Markdown without front matter and without the title the page already shows. */
export function instructionBody(text: string) {
  return text.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\s*/, "").trim().replace(/^# [^\n]*(?:\n|$)/, "").trim();
}
export function joinInstructions(look: string, workflow: string, mix?: string) {
  return [LOOK, instructionBody(look), STEPS, instructionBody(workflow), ...(mix?.trim() ? [SONG, mix.trim()] : [])].filter(Boolean).join("\n\n");
}
/** Words are never dropped. Without both headings, the whole text becomes the editing steps. */
export function splitInstructions(text: string, fallbackLook: string): InstructionParts {
  const clean = text.replace(/\r\n/g, "\n").trim(), find = (title: string, last = false) => {
    const all = [...clean.matchAll(new RegExp("^" + title + "[ \\t]*$", "gm"))];
    return all.at(last ? -1 : 0);
  };
  const look = find(LOOK), steps = find(STEPS), after = (m: RegExpMatchArray) => m.index! + m[0].length;
  if (!look || !steps || look.index! > steps.index!) return { look: fallbackLook, workflow: clean };
  const before = clean.slice(0, look.index).trim(), song = find(SONG, true), end = song && song.index! > steps.index! ? song.index! : clean.length;
  const parts = { look: clean.slice(after(look), steps.index).trim(), workflow: clean.slice(after(steps), end).trim() };
  if (!parts.look || !parts.workflow) return { look: fallbackLook, workflow: clean };
  return { look: [before, parts.look].filter(Boolean).join("\n\n"), workflow: parts.workflow, ...(end < clean.length ? { mix: clean.slice(after(song!)).trim() } : {}) };
}
