import React, { useEffect, useRef } from "react";
import {
  Project,
  Command,
} from "../../../packages/project-core/index";
import { deleteClipCommand, type TimelineGap } from "../../../packages/project-core/timeline-gaps";
import { clipSettings, layerChoices } from "./panel-values";
export function TimelineMenu({
  context,
  project,
  selectedIds,
  time,
  edit,
  onDeleteClip,
  onCloseGap,
  close,
  openClip,
}: {
  context: { x: number; y: number; clipId?: string; trackId?: string; cutId?: string; cutIds?: string[]; gap?: TimelineGap };
  project: Project;
  selectedIds: string[];
  time: number;
  edit: (c: Command) => Promise<any>;
  onDeleteClip?: (clipId: string) => unknown;
  onCloseGap?: (gap: TimelineGap) => unknown;
  close: () => void;
  /** Open Clip › Timing on this clip, scrolled to the section (Speed… / Transition…). */
  openClip: (clipId: string, section: "speed" | "transitions") => void;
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
    track = project.tracks.find((t) => t.id === context.trackId),
    deleteCmd = clip ? deleteClipCommand(project, clip.id) : null;
  // Same rule as Clip › Track: screen, camera and audio clips stay on their lane.
  // Same rules as the Clip panel: no Speed… on graphics, no Mute on clips without sound.
  const settings = clip ? clipSettings(clip, project.assets, project.motions) : { speed: false, transitions: false, sound: false };
  const layers = clip ? layerChoices(clip, project.tracks, project.assets.find((a) => a.id === clip.assetId)?.kind) : null;
  const run = (c: Command) => {
    close();
    void edit(c);
  };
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
      {(context.cutIds ?? (context.cutId ? [context.cutId] : [])).map(id => {
        const cut = project.removedMedia?.find(c => c.id === id);
        return cut && <button key={id} role="menuitem" onClick={()=>run({type:"restoreMedia",id})}>
          Restore media <kbd>{(cut.duration / 1e6).toFixed(cut.duration < 10e6 ? 1 : 0)} s</kbd>
        </button>;
      })}
      {context.gap && (
        <button
          role="menuitem"
          onClick={() => {
            const gap = context.gap!;
            close();
            if (onCloseGap) void onCloseGap(gap);
            else void edit({ type: "cutRange", start: gap.start, end: gap.end, ripple: true });
          }}
        >
          Close gap <kbd>⌫</kbd>
        </button>
      )}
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
          {settings.speed && (
            <button role="menuitem" onClick={() => { close(); openClip(clip.id, "speed"); }}>
              Speed…
            </button>
          )}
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
          {settings.transitions && (
            <button role="menuitem" onClick={() => { close(); openClip(clip.id, "transitions"); }}>
              Transition…
            </button>
          )}
          {settings.sound && (
            <button
              role="menuitem"
              onClick={() =>
                run({ type: "patch", id: clip.id, value: { muted: !clip.muted } })
              }
            >
              {clip.muted ? "Unmute clip" : "Mute clip"}
            </button>
          )}
          <button
            role="menuitem"
            className="danger"
            onClick={() => {
              close();
              if (onDeleteClip) void onDeleteClip(clip.id);
              else if (deleteCmd) void edit(deleteCmd);
            }}
          >
            {deleteCmd?.type === "cutRange"
              ? "Delete & close gap"
              : `Remove ${clip.linkId ? "linked clips" : "clip"}`}{" "}
            <kbd>⌫</kbd>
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
