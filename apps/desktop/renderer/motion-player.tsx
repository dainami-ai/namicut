import { useEffect, useRef, useState } from "react";
import { HyperframesPlayer } from "@hyperframes/player";
import type { Motion } from "../../../packages/project-core/index";

/** Nami owns time, edits and media. The player only renders isolated motion. */
export function MotionPlayer({ motion, time, playing, rate }: {
  motion: Motion; time: number; playing: boolean; rate: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<HyperframesPlayer | null>(null);
  const usable = useRef(false);
  const latest = useRef({ motion, time, playing, rate });
  latest.current = { motion, time, playing, rate };
  const [status, setStatus] = useState("Loading animation…");
  const [failed, setFailed] = useState(false);

  const sync = () => {
    const p = player.current;
    if (!p?.ready || !usable.current) return;
    const v = latest.current;
    p.iframeElement.contentWindow?.postMessage({
      kind: "nami:parameters", parameters: v.motion.parameters,
    }, "*");
    p.playbackRate = v.rate;
    if (!v.playing) {
      p.pause();
      p.seek(v.time);
    } else {
      // Let the runtime paint between Nami's UI ticks. Re-anchor on jumps/drift.
      if (p.paused || Math.abs(p.currentTime - v.time) > 0.15) p.seek(v.time);
      if (p.paused) p.play();
    }
  };

  useEffect(() => {
    const p = new HyperframesPlayer();
    player.current = p;
    usable.current = false;
    let bridgeReady = false;
    setFailed(false);
    setStatus("Loading animation…");
    // Set sandbox policy before connecting or assigning a source.
    p.setAttribute("sandbox-origin", "opaque");
    p.setAttribute("audio-locked", "");
    p.setAttribute("disable-click-to-play", "");
    p.setAttribute("disable-fullscreen", "");
    p.setAttribute("assets-loading-ui", "none");
    p.setAttribute("shader-loading", "none");
    p.setAttribute("aria-label", motion.name);
    p.style.cssText = "display:block;width:100%;height:100%;background:transparent;pointer-events:none";
    p.iframeElement.title = motion.name;
    const ready = () => {
      if (!p.ready || !bridgeReady) return;
      usable.current = true;
      setStatus("");
      sync();
    };
    const error = (event: Event) => {
      usable.current = false;
      p.pause();
      setFailed(true);
      setStatus((event as CustomEvent).detail?.message || "Animation could not load.");
    };
    const message = (event: MessageEvent) => {
      if (event.source !== p.iframeElement.contentWindow) return;
      if (event.data?.kind === "nami:ready") { bridgeReady = true; ready(); }
      if (event.data?.kind === "nami:motion-error") {
        error(new CustomEvent("error", { detail: { message: event.data.message } }));
      }
    };
    p.addEventListener("ready", ready);
    p.addEventListener("error", error);
    window.addEventListener("message", message);
    p.setAttribute("src", `nami-motion://composition/${encodeURIComponent(motion.id)}?revision=${motion.revision}`);
    host.current!.append(p);
    return () => {
      window.removeEventListener("message", message);
      p.removeEventListener("ready", ready);
      p.removeEventListener("error", error);
      p.pause();
      p.remove();
      player.current = null;
    };
    // Parameters/revision changes are delivered by message, not document reload.
  }, [motion.id, motion.source]);

  useEffect(sync, [time, playing, rate, motion.revision]);
  return <div className="motion-player" style={{ position: "relative", width: "100%", height: "100%" }}>
    <div ref={host} style={{ position: "absolute", inset: 0, visibility: failed ? "hidden" : undefined }} />
    {status && <div role={failed ? "alert" : "status"} style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", padding: 16, color: "white", background: "#16181ee8", fontSize: 14 }}>{status}</div>}
  </div>;
}
