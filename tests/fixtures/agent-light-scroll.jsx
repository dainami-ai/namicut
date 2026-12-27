import { onApp } from "../../apps/desktop/renderer/app-events";
import React from "react";
import { createRoot } from "react-dom/client";
import { AgentLightTimeline, edited, hearEdits, setAgentLight } from "../../apps/desktop/renderer/agent-light";

const root = createRoot(document.querySelector("main"));
const beforeEdit = { id: "demo", revision: 1, tracks: [{ id: "overlay", kind: "motion" }], clips: [] };
const afterEdit = { ...beforeEdit, revision: 2, clips: [
  { id: "intro", trackId: "overlay", start: 0, duration: 2000000 },
  { id: "graphic", trackId: "overlay", start: 2900000, duration: 5000000 },
] };

let jumped;
const render = project => root.render(<>
  <div className="timeline-scroll" style={{ width: 500, height: 140, overflow: "auto" }}>
    <div className="timeline-content" style={{ width: 1000, height: 400, position: "relative" }}>
      <div className="track" style={{ position: "relative", top: 70, height: 40 }}>
        {project.clips.map(c => <div key={c.id} className="timeline-clip" data-clip-id={c.id}
          style={{ position: "absolute", left: 144 + c.start * 40 / 1e6, width: c.duration * 40 / 1e6, height: 28, overflow: "hidden" }}>Title</div>)}
      </div>
    </div>
  </div>
  <AgentLightTimeline project={project} onJump={time => { jumped = time; }} zoom={40} />
</>);

render(beforeEdit);
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
window.checkScroll = async () => {
  for (let i = 0; !document.querySelector(".al-layer") && i < 60; i++) await frame();
  await frame();
  hearEdits({ projectId: "demo", revision: 2, items: ["intro", "graphic"],
    by: { id: "a", client: "Graphics", name: "Graphics", color: 1, named: true } });
  edited(beforeEdit, afterEdit);
  render(afterEdit);
  for (let i = 0; !document.querySelector(".al-cursor") && i < 60; i++) await frame();
  const clip = document.querySelector("[data-clip-id=graphic]");
  const trip = document.querySelector(".al-cursor").getAnimations()[0];
  trip.pause();
  trip.currentTime = trip.effect.getTiming().duration - 500;
  const offsets = () => {
    const item = clip.getBoundingClientRect();
    const arrow = document.querySelector(".al-arrow path");
    const tip = arrow.getPointAtLength(0).matrixTransform(arrow.getScreenCTM());
    return [tip.x - item.left, tip.y - item.top, item.width];
  };
  const before = offsets();
  const strip = document.querySelector(".timeline-scroll");
  strip.scrollBy(65, 17);
  // Read synchronously, before a scroll listener or animation frame can correct a detached overlay.
  return { before, after: offsets(), scroll: [strip.scrollLeft, strip.scrollTop] };
};

window.checkLight = async () => {
  const by = { id: "b", client: "Codex", name: "Codex", color: 2, named: true };
  const far = { ...afterEdit, revision: 3, clips: [...afterEdit.clips,
    { id: "far", trackId: "overlay", start: 16000000, duration: 1000000 }] };
  hearEdits({ projectId: "demo", revision: 3, items: ["far"], by });
  edited(afterEdit, far);
  render(far);
  for (let i = 0; !document.querySelector(".al-far-right") && i < 60; i++) await frame();
  document.querySelector(".al-far-right").click();
  setAgentLight(false);
  await frame();
  const next = { ...far, revision: 4, clips: [...far.clips,
    { id: "extra", trackId: "overlay", start: 8500000, duration: 500000 }] };
  hearEdits({ projectId: "demo", revision: 4, items: ["extra"], by });
  edited(far, next);
  render(next);
  for (let i = 0; !document.querySelector("[data-clip-id=extra]") && i < 60; i++) await frame();
  const disabled = !document.querySelector(".al-cursor, .al-far, [data-clip-id=extra] .al-wash");
  let calls = 0, delivered = 0, removed = 0, dispatch;
  window.nami = { subscribe(fn) { calls++; dispatch = fn; return () => removed++; } };
  const listen = () => delivered++;
  const off1 = onApp(listen), off2 = onApp(listen);
  dispatch({ type: "state" });
  off1();
  dispatch({ type: "state" });
  off2();
  return { jumped, disabled, calls, delivered, removed };
};
