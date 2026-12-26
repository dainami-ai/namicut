import { AGENT_GUIDE } from "./guide";
import { ToolFailure } from "./failures";

const topics = new Map([["start", `Call editor_discover first. Confirm the target with editor_open before editing. Use editor_projects if there is no target.
Check editor_project_context for selected guidance. Read editor_state before editing. Use timeline microseconds and the latest revision. Inspect the result with editor_frame.
Use editor_discover with a tool name for inputs, an example and side effects. Ask before sending media or publishing. Stop if access is denied.`]]);
for (const section of AGENT_GUIDE.split(/^## /m).slice(1)) {
  const heading = section.split("\n", 1)[0];
  const id = heading.toLowerCase().replace(/^\d+[a-z]?\. /, "").replace(/[^a-z0-9]+/g, "-").replace(/-$/, "");
  topics.set(id, "## " + section.trim());
}
/** How to put a picture edit on the lane the viewer sees. Open to every connection that can edit. */
export const PICTURE_TOPIC = "layers-zooms-and-transitions";
/** Returned with picture edits: a saved change is not a seen one. */
export const LOOK = "Saved, not yet checked. Look at it with editor_frame or editor_preview before saying it is done.";
/** Added when a new graphic registers no timeline. Fine for a still card, a mistake for anything scripted. */
export const STILL = " This graphic registers no window.__timelines, so only CSS animation will move. A still card is fine.";
const pictureEdits = new Set(["slowZoom", "layerBlend", "zoomRepair", "zoomAdd", "zoomUpdate", "zoomAuto", "cutTransition", "effectAdd", "effectUpdate",
  "layoutAdd", "layoutUpdate", "layout", "insert", "moveTrack", "background", "trackMask"]);
export const changesPicture = (command: any): boolean => pictureEdits.has(command?.type) ||
  (command?.type === "batch" && Array.isArray(command.commands) && command.commands.some(changesPicture)) ||
  (command?.type === "patch" && ["transition", "crop", "rect", "trackId", "appearance"].some(k => command.value?.[k] !== undefined));
export const GUIDE_TOPICS = [...topics.keys()];
export function guide(topic?: string) {
  if (topic === undefined) return AGENT_GUIDE;
  const text = topics.get(topic);
  if (!text) throw new ToolFailure("unsupported", "Unknown guide topic. Choose from " + GUIDE_TOPICS.join(", "));
  return text;
}
