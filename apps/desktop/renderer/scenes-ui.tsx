import React, { useState, useEffect } from "react";
import {
  Project,
  Command,
  seconds,
} from "../../../packages/project-core/index";
import "./navigation-scenes.css";
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      className={open ? "is-open" : ""}
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 5 7 7-7 7" />
    </svg>
  );
}
function Arrow({ right = false }: { right?: boolean }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ transform: right ? "rotate(180deg)" : undefined }}
    >
      <path d="M19 12H5m6-6-6 6 6 6" />
    </svg>
  );
}
export function Scenes({
  project,
  selected,
  onSelect,
  onRecord,
  edit,
  busy,
  compact = false,
  captureSetup = false,
}: {
  project: Project;
  selected: string;
  onSelect: (id: string) => void;
  onRecord: () => void;
  edit: (c: Command) => Promise<any>;
  busy: boolean;
  compact?: boolean;
  captureSetup?: boolean;
}) {
  const [expanded, setExpanded] = useState(
    () => !compact || localStorage.getItem("scenesExpanded") !== "false",
  );
  useEffect(() => {
    if (captureSetup) setExpanded(false);
  }, [captureSetup]);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  async function addScene() {
    const v = await edit({
      type: "scene",
      name: `Scene ${(project.scenes?.length || 0) + 1}`,
    });
    if (v?.project) {
      const id = v.project.scenes.at(-1).id;
      onSelect(id);
      setClosed((c) => ({ ...c, [id]: false }));
      setExpanded(true);
    }
  }
  return (
    <section
      className={`nami-scenes-panel ${compact ? "is-compact" : "is-studio"} ${expanded ? "is-expanded" : "is-collapsed"}`}
      aria-label="Recording scenes"
    >
      <div className="nami-scenes-heading">
        <button
          className="nami-scenes-toggle"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
            if (compact)
              localStorage.setItem("scenesExpanded", String(!expanded));
          }}
        >
          <Chevron open={expanded} />
          <span>Scenes</span>
          <span className="scene-count">{project.scenes?.length || 0}</span>
        </button>
        <button
          className="nami-scene-add"
          disabled={busy}
          onClick={() => void addScene()}
          title="Add scene"
          aria-label="Add scene"
        >
          ＋
        </button>
      </div>
      {expanded && (
        <div className="nami-scene-collection">
          {project.scenes?.map((scene) => {
            const takes = project.takes
              .filter((t) => t.sceneId === scene.id)
              .map((t) => {
                const assets = project.assets.filter((a) =>
                  t.assetIds.includes(a.id),
                );
                const clips = project.clips.filter(
                  (c) => c.assetId && t.assetIds.includes(c.assetId),
                );
                return {
                  ...t,
                  assets,
                  used: !!clips.length,
                  first: clips.length
                    ? Math.min(...clips.map((c) => c.start))
                    : Infinity,
                };
              })
              .sort((a, b) => a.first - b.first);
            const activeTakes = takes.filter((t) => t.used),
              isOpen = !closed[scene.id];
            return (
              <section
                className={`nami-scene-card ${selected === scene.id ? "is-selected" : ""}`}
                key={scene.id}
              >
                <div className="nami-scene-header">
                  <button
                    className="scene-disclosure"
                    aria-label={`${isOpen ? "Collapse" : "Expand"} ${scene.name}`}
                    aria-expanded={isOpen}
                    onClick={() => {
                      setClosed((c) => ({ ...c, [scene.id]: isOpen }));
                      onSelect(scene.id);
                    }}
                  >
                    <Chevron open={isOpen} />
                  </button>
                  <input
                    aria-label="Scene name"
                    key={scene.name}
                    defaultValue={scene.name}
                    disabled={busy}
                    onFocus={() => onSelect(scene.id)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") {
                        e.currentTarget.value = scene.name;
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={(e) => {
                      if (
                        e.target.value.trim() &&
                        e.target.value !== scene.name
                      )
                        void edit({
                          type: "scene",
                          id: scene.id,
                          name: e.target.value,
                        });
                    }}
                  />
                  <span className="scene-count">{takes.length}</span>
                  <button
                    className="nami-scene-record"
                    disabled={busy}
                    onClick={() => {
                      onSelect(scene.id);
                      onRecord();
                    }}
                  >
                    <span className="scene-record-dot" />
                    Record
                  </button>
                </div>
                {isOpen && (
                  <div className="nami-takes">
                    {takes.map((t) => {
                      const video = t.assets.find((a) => a.kind === "video"),
                        length = Math.max(
                          0,
                          ...t.assets.map((a) => a.duration + (a.offset || 0)),
                        ),
                        order = activeTakes.findIndex((a) => a.id === t.id);
                      return (
                        <div
                          className={`nami-take ${t.used ? "is-used" : ""}`}
                          key={t.id}
                        >
                          <div className="nami-take-preview">
                            {video ? (
                              <video
                                src={`nami-media://asset/${video.id}`}
                                preload="metadata"
                                muted
                              />
                            ) : (
                              <span>Audio</span>
                            )}
                            <span className="nami-take-duration">
                              {Math.floor(seconds(length) / 60)}:
                              {String(
                                Math.floor(seconds(length) % 60),
                              ).padStart(2, "0")}
                            </span>
                          </div>
                          <div className="nami-take-title">
                            <span title={t.name}>{t.name}</span>
                            {t.used && (
                              <span
                                className="take-on-timeline"
                                title="Included on timeline"
                              >
                                ✓
                              </span>
                            )}
                          </div>
                          <div className="nami-take-actions">
                            <button
                              className="take-add"
                              disabled={busy}
                              title={
                                t.used
                                  ? "Append another copy of this take"
                                  : "Append this take to the timeline"
                              }
                              onClick={() =>
                                void edit({ type: "useTake", takeId: t.id })
                              }
                            >
                              {t.used ? "Add again" : "Add to edit"}
                            </button>
                            {t.used && (
                              <>
                                <button
                                  disabled={busy || order <= 0}
                                  title="Move take earlier"
                                  aria-label={`Move ${t.name} earlier`}
                                  onClick={() =>
                                    void edit({
                                      type: "moveTake",
                                      takeId: t.id,
                                      direction: "earlier",
                                    })
                                  }
                                >
                                  <Arrow />
                                </button>
                                <button
                                  disabled={
                                    busy || order >= activeTakes.length - 1
                                  }
                                  title="Move take later"
                                  aria-label={`Move ${t.name} later`}
                                  onClick={() =>
                                    void edit({
                                      type: "moveTake",
                                      takeId: t.id,
                                      direction: "later",
                                    })
                                  }
                                >
                                  <Arrow right />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {!takes.length && (
                      <button
                        className="nami-empty-take"
                        disabled={busy}
                        onClick={() => {
                          onSelect(scene.id);
                          onRecord();
                        }}
                      >
                        ＋ Record first take
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
