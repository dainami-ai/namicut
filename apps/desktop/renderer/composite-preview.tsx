import React, { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../../packages/project-core";
import { compositeSpans } from "../../../packages/project-core/playback-model";
import { type PlaybackClock, useClockValue, usePainter } from "./playback-clock";

/** Mixed HTML/WebGL stacks use a bounded, muted render. The transport remains the only audio clock. */
export function CompositePreview({ project, clock, playing, rate }: {
  project: Project; clock: PlaybackClock; playing: boolean; rate: number;
}) {
  const spans = useMemo(() => compositeSpans(project), [project]);
  const index = useClockValue(clock, t => spans.findIndex(s => t < s.end && t >= s.start - 3_000_000));
  // Keep the last pair mounted when the playhead leaves the span so a replay is immediate.
  const [last, setLast] = useState(-1);
  useEffect(() => { if (index >= 0) setLast(index); }, [index]);
  const first = index >= 0 ? index : last;
  if (first < 0) return null;
  return <>{spans.slice(first, first + 2).map(span =>
    <CompositePiece key={project.id + "/" + project.revision + "/" + span.start} project={project}
      clock={clock} playing={playing} rate={rate} {...span} />)}</>;
}

function CompositePiece({ project, clock, playing, rate, start, end }: {
  project: Project; clock: PlaybackClock; playing: boolean; rate: number; start: number; end: number;
}) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const active = useClockValue(clock, t => t >= start && t < end);
  useEffect(() => {
    let disposed = false, url = "";
    const token = crypto.randomUUID();
    const timer = setTimeout(async () => {
      try {
        const data = await window.nami.call("compositePreview", { projectId: project.id, revision: project.revision, start, token });
        if (!disposed) {
          url = URL.createObjectURL(new Blob([data], {type: "video/mp4"}));
          setSrc(url);
        }
      } catch (e) { if (!disposed) setError(String(e)); }
    }, 250);
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
      else void window.nami.call("cancelCompositePreview", { token }).catch(() => {});
    };
  }, [project.id, project.revision, start]);
  const sync = (time: number) => {
    const v = video.current;
    if (!v || !v.readyState) return;
    const t = Math.max(0, (time - start) / 1e6), run = active && playing && time >= start && time < end;
    if (Math.abs(v.currentTime - t) > (run ? 0.065 : 0.001)) v.currentTime = t;
    if (v.playbackRate !== rate) v.playbackRate = rate;
    if (run && v.paused) void v.play().catch(() => {});
    if (!run && !v.paused) v.pause();
  };
  usePainter(clock, sync);
  if (!src || error) return active ? <span className="composite-status" role="status" title={error || undefined}>
    {error ? "Adjustment preview unavailable" : "Rendering adjustment…"}</span> : null;
  return <video className="composite-preview" hidden={!active} muted playsInline ref={video} src={src}
    onLoadedData={() => sync(clock.shown())} onError={() => setError("Playback failed")} />;
}
