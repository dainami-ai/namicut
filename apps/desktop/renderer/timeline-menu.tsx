import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Project,
  Command,
  type BatchableCommand,
  linkedClips,
} from "../../../packages/project-core/index";
import { deleteClipCommand, type TimelineGap } from "../../../packages/project-core/timeline-gaps";
import { cutsAtSeam, joinPairs, type Seam } from "../../../packages/project-core/seams";
import { EMPTY_QUEUE, type useTranscriptionState } from "./transcription-ui";
import { clipTranscribeLabel, laneTranscription } from "./transcript-status";
import { recordingAudio } from "./timeline-view";
import { clipSettings, layerChoices } from "./panel-values";
export function TimelineMenu({
  context,
  project,
  selectedIds,
  time,
  edit,
  onDeleteClip,
  onCloseGap,
  transcription,
  onTranscribeAsset,
  onTranscribeLane,
  close,
  openClip,
}: {
  context: { x: number; y: number; clipId?: string; trackId?: string; gap?: TimelineGap; seam?: Seam };
  project: Project;
  selectedIds: string[];
  time: number;
  edit: (c: Command) => Promise<any>;
  onDeleteClip?: (clipId: string) => unknown;
  onCloseGap?: (gap: TimelineGap) => unknown;
  transcription?: ReturnType<typeof useTranscriptionState>;
  onTranscribeAsset?: (assetId: string) => unknown;
  /** Same queue as Transcribe all: every sound on the lane that has no words yet. */
  onTranscribeLane?: (assetIds: string[]) => unknown;
  close: () => void;
  /** Open Clip › Timing on this clip, scrolled to the section (Speed… / Transition…). */
  openClip: (clipId: string, section: "speed" | "transitions" | "audio") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Open at the pointer; flip up only by the menu's real height when it would leave the window.
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => setHeight(ref.current?.offsetHeight ?? 0), [context]);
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
  const attachedAudio = recordingAudio(project);
  const sources = clip && track?.kind !== "audio" && project.tracks.find(t => t.id === clip.trackId)?.kind !== "audio"
    ? linkedClips(project,clip).filter(c => (project.tracks.find(t => t.id === c.trackId)?.kind === "audio" &&
        (!attachedAudio.owner.has(c.id) || attachedAudio.owner.get(c.id) === clip.id)) ||
        (c.id === clip.id && !c.sourceStream && project.assets.some(a => a.id === c.assetId && a.kind === "video" && a.hasAudio))) : [];
  const audioAssetId = clip && (attachedAudio.byPicture.get(clip.id)?.assetId ??
    (clip.sourceStream !== "picture" && project.assets.some(a => a.id === clip.assetId && a.hasAudio) ? clip.assetId : undefined));
  const skipped = audioAssetId && transcription?.excluded.includes(audioAssetId);
  const processing = audioAssetId && (transcription?.queue.active?.assetId===audioAssetId ||
    transcription?.queue.queued.some(q=>q.assetId===audioAssetId));
  const lane = track ? laneTranscription(project, track.id, transcription?.excluded) : { show: false, todo: [] };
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
        top: Math.max(8, context.y + height + 8 > window.innerHeight ? context.y - height : context.y),
      }}
    >
      {context.seam && <SeamItems seam={context.seam} project={project} run={run}
        runAll={async (list) => { close(); if (list.length) await edit(list.length === 1 ? list[0] : { type: "batch", commands: list as BatchableCommand[] }); }} />}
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
          {clip.needsSync && (
            <>
              <button role="menuitem" onClick={() => run({ type: "patch", id: clip.id, value: { needsSync: null } })}>
                Mark as synced
              </button>
              <hr />
            </>
          )}
          {audioAssetId && onTranscribeAsset && (
            <>
              <button
                role="menuitem"
                onClick={() => {
                  close();
                  if(processing) void transcription?.cancel(audioAssetId);
                  else {
                    if (skipped) transcription?.toggleSource(audioAssetId);
                    void onTranscribeAsset(audioAssetId);
                  }
                }}
              >
                {clipTranscribeLabel(project, audioAssetId, transcription?.queue ?? EMPTY_QUEUE)}
              </button>
              {transcription && <button role="menuitem" onClick={()=>{
                transcription.toggleSource(audioAssetId);
                close();
              }}>{skipped ? "Include source in transcript" : "Skip source in transcript"}</button>}
              <hr />
            </>
          )}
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
          {sources.map(s => <button role="menuitem" key={s.id} onClick={() => run({type:"separateAudio",id:clip.id,sourceId:s.id})}>
            Separate audio · {s.id === clip.id ? "Embedded audio" : project.tracks.find(t => t.id === s.trackId)?.name}
          </button>)}
          {sources.filter(s => s.id !== clip.id).map(s => <button role="menuitem" key={s.id} onClick={() => { close(); openClip(s.id,"audio"); }}>
            Edit {project.tracks.find(t => t.id === s.trackId)?.name}
          </button>)}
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
          {onTranscribeLane && lane.show && (
            <>
              <button role="menuitem" disabled={!lane.todo.length} onClick={() => { close(); void onTranscribeLane(lane.todo); }}>
                Transcribe lane
              </button>
              <hr />
            </>
          )}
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

const seconds = (t: number) => `${(t / 1e6).toFixed(t < 10e6 ? 1 : 0)} s`;
/** Right-click where two clips meet: bring back what was cut here, set the incoming transition, join a through-edit. */
function SeamItems({ seam, project, run, runAll }: {
  seam: Seam; project: Project; run: (c: Command) => void; runAll: (c: Command[]) => Promise<void>;
}) {
  const cuts = cutsAtSeam(project, seam.at);
  const layout = project.layouts?.find((l) => Math.abs(l.start - seam.at) <= 2);
  const fade = seam.right.transition?.kind === "fade";
  const now = fade ? "fade" : layout && (layout.transitionIn ?? "glide") === "glide" ? "glide" : "cut";
  const pick = (kind: "cut" | "fade" | "glide") => {
    if (kind === now) return;
    const list: Command[] = [];
    if (kind === "fade") list.push({ type: "patch", id: seam.right.id, value: { transition: { kind: "fade", duration: 400_000 } } });
    else if (seam.right.transition) list.push({ type: "patch", id: seam.right.id, value: { transition: undefined } });
    // One move per joint: a fade turns the layout glide off; Cut and Glide set the layout move.
    const move = kind === "glide" ? "glide" : "cut";
    if (layout && (layout.transitionIn ?? "glide") !== move)
      list.push({ type: "layoutUpdate", id: layout.id, value: { transitionIn: move } });
    void runAll(list);
  };
  const join = joinPairs(project, seam.left);
  return (
    <div className="seam-menu">
      {cuts.map((cut, i) => (
        <React.Fragment key={cut.id}>
          <button role="menuitem" onClick={() => run({ type: "restoreMedia", id: cut.id })}>
            Bring back cut part <kbd className="seam-length">{seconds(cut.duration)}</kbd>
          </button>
          {i === 0 && <small className="seam-hint">Brings back the words and any graphic on them</small>}
        </React.Fragment>
      ))}
      {!!cuts.length && <hr />}
      <span className="seam-label">Transition here</span>
      <div className="seam-choices" role="radiogroup" aria-label="Transition here">
        {(["cut", "fade", "glide"] as const).map((kind) => (
          <button key={kind} role="radio" aria-checked={now === kind} disabled={kind === "glide" && !layout}
            title={kind === "glide" && !layout ? "Glide moves between two layout sections; none starts here" : undefined}
            onClick={() => pick(kind)}>
            {kind === "cut" ? "Cut" : kind === "fade" ? "Fade" : "Glide"}
          </button>
        ))}
      </div>
      {join && (
        <>
          <hr />
          <button role="menuitem" onClick={() => run({ type: "join", id: seam.left.id })}>Join clips</button>
        </>
      )}
    </div>
  );
}
