import React, { useEffect, useRef } from "react";
import {
  Project,
  Command,
  Clip,
  ticks,
} from "../../../packages/project-core/index";
import { layerChoices } from "./panel-values";
export function TimelineMenu({
  context,
  project,
  selectedIds,
  time,
  edit,
  close,
}: {
  context: { x: number; y: number; clipId?: string; trackId?: string; cutId?: string };
  project: Project;
  selectedIds: string[];
  time: number;
  edit: (c: Command) => Promise<any>;
  close: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, []);
  const clip = project.clips.find((c) => c.id === context.clipId),
    track = project.tracks.find((t) => t.id === context.trackId);
  // Same rule as Clip › Track: screen, camera and audio clips stay on their lane.
  const layers = clip ? layerChoices(clip, project.tracks, project.assets.find((a) => a.id === clip.assetId)?.kind) : null;
  const run = (c: Command) => {
    close();
    void edit(c);
  };
  const transitions: [NonNullable<Clip["transition"]>["kind"], string][] = [
    ["fade", "Fade in"],
    ["slide-left", "Slide from right"],
    ["slide-right", "Slide from left"],
    ["slide-up", "Slide from bottom"],
    ["slide-down", "Slide from top"],
    ["wipe-left", "Reveal from right"],
    ["wipe-right", "Reveal from left"],
  ];
  return (
    <div
      className="editor-context-menu"
      ref={ref}
      role="menu"
      style={{
        left: Math.min(context.x, window.innerWidth - 250),
        top: Math.min(context.y, window.innerHeight - 430),
      }}
    >
      {context.cutId && <button role="menuitem" onClick={()=>run({type:"restoreMedia",id:context.cutId!})}>Restore media</button>}
      {clip && (
        <>
          <strong>
            {selectedIds.length > 1 ? `${selectedIds.length} clips` : clip.name}
          </strong>
          <button
            role="menuitem"
            disabled={time <= clip.start || time >= clip.start + clip.duration}
            onClick={() => run({ type: "split", id: clip.id, at: time })}
          >
            Split at playhead <kbd>S</kbd>
          </button>
          <button
            role="menuitem"
            onClick={() => run({ type: "duplicate", id: clip.id })}
          >
            Duplicate linked clips <kbd>⌘D</kbd>
          </button>
          <button
            role="menuitem"
            disabled={selectedIds.length < 2}
            onClick={() =>
              run({ type: "link", ids: selectedIds, linked: true })
            }
          >
            Link selected clips
          </button>
          <button
            role="menuitem"
            disabled={!clip.linkId}
            onClick={() => run({ type: "link", ids: [clip.id], linked: false })}
          >
            Unlink recording sources
          </button>
          <label>
            Clip speed
            <select
              aria-label="Clip speed"
              value={clip.speed ?? 1}
              onChange={(e) =>
                run({
                  type: "speed",
                  id: clip.id,
                  speed: Number(e.target.value),
                  wholeTake: true,
                })
              }
            >
              {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => (
                <option value={v} key={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
          {layers && (
            <label>
              Move to layer
              <select
                aria-label="Move clip to layer"
                value={clip.trackId}
                onChange={(e) =>
                  run({
                    type: "patch",
                    id: clip.id,
                    value: { trackId: e.target.value },
                  })
                }
              >
                {layers.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(clip.motionId ||
            project.assets.find((a) => a.id === clip.assetId)?.kind !==
              "audio") && (
            <>
              <label>
                Entrance
                <select
                  aria-label="Clip entrance transition"
                  value={clip.transition?.kind || ""}
                  onChange={(e) =>
                    run({
                      type: "patch",
                      id: clip.id,
                      value: {
                        transition: e.target.value
                          ? {
                              kind: e.target.value as any,
                              duration: clip.transition?.duration || ticks(0.4),
                            }
                          : undefined,
                      },
                    })
                  }
                >
                  <option value="">None</option>
                  {transitions.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {clip.transition && (
                <label>
                  Duration
                  <select
                    aria-label="Transition duration"
                    value={clip.transition.duration}
                    onChange={(e) =>
                      run({
                        type: "patch",
                        id: clip.id,
                        value: {
                          transition: {
                            ...clip.transition!,
                            duration: Number(e.target.value),
                          },
                        },
                      })
                    }
                  >
                    {[0.2, 0.4, 0.6, 1, 1.5, 2].map((v) => (
                      <option key={v} value={ticks(v)}>
                        {v}s
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          <button
            role="menuitem"
            onClick={() =>
              run({ type: "patch", id: clip.id, value: { muted: !clip.muted } })
            }
          >
            {clip.muted ? "Unmute clip" : "Mute clip"}
          </button>
          <button
            role="menuitem"
            className="danger"
            onClick={() => run({ type: "remove", id: clip.id })}
          >
            Remove {clip.linkId ? "linked clips" : "clip"} <kbd>⌫</kbd>
          </button>
        </>
      )}
      {track && (
        <>
          <strong>{track.name}</strong>
          <button
            onClick={() =>
              run({
                type: "track",
                id: track.id,
                value: { muted: !track.muted },
              })
            }
          >
            {track.muted ? "Unmute" : "Mute"} track
          </button>
          {track.kind !== "audio" && (
            <button
              onClick={() =>
                run({
                  type: "track",
                  id: track.id,
                  value: { hidden: !track.hidden },
                })
              }
            >
              {track.hidden ? "Show" : "Hide"} track
            </button>
          )}
          <button
            disabled={project.tracks[0].id === track.id}
            onClick={() =>
              run({
                type: "track",
                id: track.id,
                value: {},
                index: project.tracks.indexOf(track) - 1,
              })
            }
          >
            Move track up
          </button>
          <button
            disabled={project.tracks.at(-1)!.id === track.id}
            onClick={() =>
              run({
                type: "track",
                id: track.id,
                value: {},
                index: project.tracks.indexOf(track) + 1,
              })
            }
          >
            Move track down
          </button>
          <button onClick={() => run({ type: "overlayTrack" })}>
            Add overlay layer
          </button>
          {!["video", "camera", "audio", "microphone", "system-audio"].includes(
            track.id,
          ) && (
            <button
              className="danger"
              onClick={() => run({ type: "removeTrack", id: track.id })}
            >
              Delete layer and its clips
            </button>
          )}
        </>
      )}
    </div>
  );
}
