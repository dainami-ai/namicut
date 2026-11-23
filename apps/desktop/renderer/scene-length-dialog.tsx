import React from "react";
import type { SceneLength, SceneLengthPlan } from "../../../packages/project-core/scene-length";

const seconds = (us: number) => `${+(us / 1e6).toFixed(2)}s`;

/** Asked when Update source finds the file declares a different length. Nothing changes until a choice is made. */
export function SceneLengthDialog({ name, plan, choose, cancel }: {
  name: string; plan: SceneLengthPlan; choose: (length: SceneLength) => void; cancel: () => void;
}) {
  const canUseFile = plan.choices.includes("file"), canKeep = plan.choices.includes("clip");
  // Suggest the choice that never cuts clips short.
  const suggested: SceneLength = canKeep && (!canUseFile || plan.file < plan.current) ? "clip" : "file";
  return (
    <div className="modal-backdrop" onClick={e => e.target === e.currentTarget && cancel()}>
      <section className="modal scene-length-modal" role="dialog" aria-modal="true" aria-labelledby="scene-length-title">
        <div className="modal-heading">
          <h2 id="scene-length-title">“{name}” changed length</h2>
        </div>
        <p className="panel-copy">
          The file now says <b>{seconds(plan.file)}</b>. In this video {plan.shortest === plan.current
            ? <>it's <b>{seconds(plan.current)}</b></>
            : <>its copies are <b>{seconds(plan.shortest)}</b> to <b>{seconds(plan.current)}</b></>}. Which length should it use?
        </p>
        <div className="scene-length-choices">
          <button className={suggested === "file" ? "primary" : ""} disabled={!canUseFile} onClick={() => choose("file")}>
            <span>Use the file's length · {seconds(plan.file)}</span>
            <small>
              {plan.blocked
                ? `Not possible: ${plan.blocked}.`
                : plan.clips.length
                  ? plan.clips.map(c => `“${c.name}” ${seconds(c.from)} → ${seconds(c.to)}${c.note ? ` (${c.note})` : ""}`).join(" · ")
                  : "No clip on the timeline changes length."}
            </small>
          </button>
          {canKeep && (
            <button className={suggested === "clip" ? "primary" : ""} onClick={() => choose("clip")}>
              <span>Keep {seconds(plan.current)}</span>
              <small>Nothing on the timeline moves. The new file is baked at {seconds(plan.current)} to match it.</small>
            </button>
          )}
          <button className="scene-length-cancel" onClick={cancel}>Cancel</button>
        </div>
      </section>
    </div>
  );
}
