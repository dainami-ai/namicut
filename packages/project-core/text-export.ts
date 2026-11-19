import type { Project } from "./index";
import { captionSegments } from "./captions";
import { transcriptPlayback } from "./speech";
function stamp(t: number) {
  const ms = Math.max(0, Math.round(t / 1000));
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}
export function exportText(p: Project, format: "srt" | "txt", range?: {start:number;end:number}) {
  if (format === "txt") {
    const words = transcriptPlayback(p).filter(w=>!range||(w.start<range.end && w.end>range.start)).sort((a, b) => a.start - b.start);
    if (!words.length)
      throw new Error(
        "No edited transcript is available. Transcribe your media first.",
      );
    return words.map((w) => w.text).join(" ") + "\n";
  }
  const cues = captionSegments(p)
    .map(c=>range?{...c,start:Math.max(range.start,c.start)-range.start,duration:Math.min(range.end,c.start+c.duration)-Math.max(range.start,c.start)}:c)
    .filter((c) => c.text.trim() && c.duration >= 1000)
    .sort((a, b) => a.start - b.start);
  if (!cues.length)
    throw new Error(
      "No timed captions are available. Generate captions first.",
    );
  return cues
    .map(
      (c, i) =>
        `${i + 1}\n${stamp(c.start)} --> ${stamp(c.start + c.duration)}\n${c.text.replace(/\r/g, "")}\n`,
    )
    .join("\n");
}
