import { useEffect, useRef, useState } from "react";
import { HyperframesPlayer } from "@hyperframes/player";
import { MotionPreviewSession, parameterKey, type PreviewState, type PreviewStatus } from "../../../packages/motion/preview-session";
import type { PlaybackClock } from "./playback-clock";

/** Set `window.__namiMotionDrift = []` to collect each followed graphic's drift from the clock (ms, ahead > 0). */
declare global { interface Window { __namiMotionDrift?: number[] } }

/** NamiCut owns time, edits and media. Each motion document stays opaque and silent. */
export function MotionPlayer(props: PreviewState & {
  onStatus?: (status: PreviewStatus) => void;
  /** With `timeAt`: the playing graphic is kept on this clock on every paint. */
  clock?: PlaybackClock;
  /** The graphic's own time (seconds) at a playhead time. */
  timeAt?: (playhead: number) => number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const session = useRef<MotionPreviewSession | null>(null);
  const [status, setStatus] = useState<PreviewStatus>({ kind: "loading", retained: false });
  const onStatus = useRef(props.onStatus);
  onStatus.current = props.onStatus;
  useEffect(() => { onStatus.current?.(status); }, [status]);
  // The loading card only shows while paused and after a beat: during playback, or for a quick load after a jump,
  // the layers underneath (or the held outgoing graphic) stay on screen instead of a dark flash.
  const [slow, setSlow] = useState(false);
  const waiting = status.kind === "loading" || status.kind === "updating";
  useEffect(() => {
    setSlow(false);
    if (!waiting || props.playing) return;
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [waiting, props.playing]);
  useEffect(() => {
    const controller = new MotionPreviewSession((motion, receive) => {
      const p = new HyperframesPlayer();
      p.setAttribute("sandbox-origin", "opaque");
      p.setAttribute("audio-locked", "");
      p.setAttribute("disable-click-to-play", "");
      p.setAttribute("disable-fullscreen", "");
      p.setAttribute("assets-loading-ui", "none");
      p.setAttribute("shader-loading", "none");
      p.setAttribute("aria-label", motion.name);
      p.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%;opacity:0;background:transparent;pointer-events:none";
      p.iframeElement.title = motion.name;
      const ready = () => receive({ kind: "ready" });
      const painted = () => receive({ kind: "painted" });
      const error = (event: Event) => receive({ kind: "error", message: (event as CustomEvent).detail?.message || "Animation could not load." });
      let sample: { time: number; at: number } | null = null;
      const message = (event: MessageEvent) => {
        if (event.source !== p.iframeElement.contentWindow) return;
        if (event.data?.source === "hf-preview" && event.data.type === "state")
          sample = event.data.isPlaying && Number.isFinite(event.data.currentTime) ? { time: event.data.currentTime, at: performance.now() } : null;
        if (event.data?.kind === "nami:ready") receive({ kind: "bridge" });
        if (event.data?.kind === "nami:frame") receive({ kind: "frame", requestId: event.data.requestId });
        if (event.data?.kind === "nami:motion-error") receive({ kind: "error", message: String(event.data.message) });
      };
      p.addEventListener("ready", ready);
      p.addEventListener("painted", painted);
      p.addEventListener("error", error);
      window.addEventListener("message", message);
      // An editor panel may mount while hidden. Loading an opaque frame at
      // 0 × 0 permanently breaks compositions that measure text on startup.
      host.current!.append(p);
      const size = new ResizeObserver(() => {
        if (!p.offsetWidth || !p.offsetHeight) return;
        size.disconnect();
        // Set intrinsic dimensions before navigation, even if the player's
        // own resize callback hasn't fired yet.
        p.setAttribute("width", String(p.compositionWidth));
        p.setAttribute("height", String(p.compositionHeight));
        p.setAttribute("src", `nami-motion://composition/${encodeURIComponent(motion.id)}?revision=${motion.revision}&clipId=${encodeURIComponent(props.clipId || "")}&parameters=${parameterKey(motion.parameters)}`);
      });
      size.observe(p);
      return {
        get currentTime() { return p.currentTime; },
        get paused() { return p.paused; },
        rate: value => { if (p.playbackRate !== value) p.playbackRate = value; },
        pause: () => { if (!p.paused) p.pause(); },
        play: () => p.play(), seek: time => { sample = null; p.seek(time); },
        sample: () => sample,
        post: data => p.iframeElement.contentWindow?.postMessage(data, "*"),
        show: visible => { p.style.opacity = visible ? "1" : "0"; },
        destroy: () => {
          size.disconnect();
          window.removeEventListener("message", message);
          p.removeEventListener("ready", ready);
          p.removeEventListener("painted", painted);
          p.removeEventListener("error", error);
          p.pause();
          p.remove();
        },
      };
    }, setStatus);
    session.current = controller;
    return () => { controller.dispose(); session.current = null; };
  }, []);
  useEffect(() => session.current?.update(props), [props.motion, props.time, props.playing, props.rate, props.suspended,props.active,props.warmup]);
  const timeAt = useRef(props.timeAt);
  timeAt.current = props.timeAt;
  useEffect(() => props.clock?.onPaint((playhead) => {
    const at = timeAt.current;
    const drift = at ? session.current?.follow(at(playhead)) : null;
    if (drift != null) window.__namiMotionDrift?.push(Math.round(drift * 1e4) / 10);
  }), [props.clock]);
  const message = status.kind === "error"
    ? `${status.retained ? "Showing previous version. " : ""}${status.message}`
    : status.kind === "updating" ? "Updating animation · showing previous version" : "Preparing animation…";
  return <div className="motion-player" data-review-motion={props.time} data-review-parameters={JSON.stringify(props.motion.parameters)} data-state={status.kind} data-load-ms={status.loadMs} data-swap-ms={status.swapMs}
    style={{ position: "relative", width: "100%", height: "100%" }}>
    <div ref={host} style={{ position: "absolute", inset: 0 }} />
    {(status.kind === "error" || (waiting && slow)) && <div role={status.kind === "error" ? "alert" : "status"}
      style={{ position: "absolute", ...(status.retained ? { bottom: 8, left: 8, right: 8, borderRadius: 6 } : { inset: 0 }), display: "grid", placeItems: "center", padding: 12, color: "white", background: "#16181ee8", fontSize: 12 }}>{message}</div>}
  </div>;
}
