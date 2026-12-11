import React from "react";
import { createRoot } from "react-dom/client";
import { AgentLightTimeline } from "../../apps/desktop/renderer/agent-light";

const callbacks = new Set();
window.nami = { subscribe(callback) { callbacks.add(callback); return () => callbacks.delete(callback); } };
const row = { id: "graphics", projectId: "demo", client: "Graphics", state: "editing", lastContact: Date.now() };
const project = { id: "demo", revision: 1, clips: [{ id: "graphic" }] };

createRoot(document.querySelector("main")).render(<>
  <div className="timeline-scroll" style={{ width: 500, height: 140, overflow: "auto" }}>
    <div className="timeline-content" style={{ width: 1000, height: 400, position: "relative" }}>
      <div className="track" style={{ position: "relative", top: 70, height: 40 }}>
        <div className="timeline-clip" data-clip-id="graphic"
          style={{ position: "absolute", left: 260, width: 200, height: 28, overflow: "hidden" }}>Title</div>
      </div>
    </div>
  </div>
  <AgentLightTimeline project={project} rows={[row]} zoom={40} />
</>);

const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
window.checkScroll = async () => {
  for (let i = 0; !callbacks.size && i < 60; i++) await frame();
  for (const callback of callbacks) callback({ type: "agentActivity", projectId: project.id,
    sessionId: row.id, phase: "changed", targets: [{ kind: "clip", id: "graphic" }] });
  const clip = document.querySelector("[data-clip-id=graphic]");
  for (let i = 0; !document.querySelector(".al-cursor") && i < 60; i++) await frame();
  const offsets = () => {
    const item = clip.getBoundingClientRect();
    const edge = document.querySelector(".al-box").getBoundingClientRect();
    const arrow = document.querySelector(".al-arrow path");
    const tip = arrow.getPointAtLength(0).matrixTransform(arrow.getScreenCTM());
    return [edge.left - item.left, edge.top - item.top, tip.x - item.left, tip.y - item.top];
  };
  const before = offsets();
  const strip = document.querySelector(".timeline-scroll");
  strip.scrollBy(65, 17);
  // Read synchronously, before a scroll listener or animation frame can correct a detached overlay.
  return { before, after: offsets(), scroll: [strip.scrollLeft, strip.scrollTop] };
};
