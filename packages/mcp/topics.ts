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
export const GUIDE_TOPICS = [...topics.keys()];
export function guide(topic?: string) {
  if (topic === undefined) return AGENT_GUIDE;
  const text = topics.get(topic);
  if (!text) throw new ToolFailure("unsupported", "Unknown guide topic. Choose from " + GUIDE_TOPICS.join(", "));
  return text;
}
