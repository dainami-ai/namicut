import React from "react";
import {
  Project,
  Command,
  seconds,
} from "../../../packages/project-core/index";
export function Scenes({
  project,
  selected,
  onSelect,
  onRecord,
  edit,
  busy,
  compact = false,
}: {
  project: Project;
  selected: string;
  onSelect: (id: string) => void;
  onRecord: () => void;
  edit: (c: Command) => Promise<any>;
  busy: boolean;
  compact?: boolean;
}) {
  return (
    <div className={`scenes ${compact ? "compact" : ""}`}>
      {project.scenes?.map((scene) => (
        <section
          className={`scene ${selected === scene.id ? "selected" : ""}`}
          key={scene.id}
        >
          <div className="scene-heading">
            <input
              aria-label="Scene name"
              key={scene.name}
              defaultValue={scene.name}
              onFocus={() => onSelect(scene.id)}
              onBlur={(e) => {
                if (e.target.value.trim() && e.target.value !== scene.name)
                  void edit({
                    type: "scene",
                    id: scene.id,
                    name: e.target.value,
                  });
              }}
            />
            <button
              disabled={busy}
              onClick={() => {
                onSelect(scene.id);
                onRecord();
              }}
            >
              ＋ Record
            </button>
          </div>
          <div className="take-list">
            {project.takes
              .filter((t) => t.sceneId === scene.id)
              .map((t) => {
                const assets = project.assets.filter((a) =>
                    t.assetIds.includes(a.id),
                  ),
                  video = assets.find((a) => a.kind === "video"),
                  length = Math.max(
                    0,
                    ...assets.map((a) => a.duration + (a.offset || 0)),
                  ),
                  used = project.clips.some(
                    (c) => c.assetId && t.assetIds.includes(c.assetId),
                  );
                return (
                  <div className={`take-card ${used ? "used" : ""}`} key={t.id}>
                    {video && (
                      <video
                        src={`nami-media://asset/${video.id}`}
                        preload="metadata"
                        muted
                      />
                    )}
                    <span>
                      {t.name} · {Math.floor(seconds(length) / 60)}:
                      {String(Math.floor(seconds(length) % 60)).padStart(
                        2,
                        "0",
                      )}
                    </span>
                    <button
                      disabled={busy || used}
                      onClick={() => edit({ type: "useTake", takeId: t.id })}
                    >
                      {used ? "On timeline" : "Use take"}
                    </button>
                  </div>
                );
              })}
            {!project.takes.some((t) => t.sceneId === scene.id) && (
              <span className="muted">No takes yet</span>
            )}
          </div>
        </section>
      ))}
      <button
        className="add-scene"
        disabled={busy}
        onClick={async () => {
          const v = await edit({
            type: "scene",
            name: `Scene ${(project.scenes?.length || 0) + 1}`,
          });
          if (v?.project) onSelect(v.project.scenes.at(-1).id);
        }}
      >
        ＋ Add scene
      </button>
    </div>
  );
}
