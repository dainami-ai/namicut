import React from "react";
import { effectsOf, type ClipEffect } from "../../../packages/project-core/effects";
import type { Clip } from "../../../packages/project-core/index";
import "./effects-lane.css";

/**
 * The Effects lane: a thin row under a picture lane row, one block per effect of its clips, at the time the effect
 * shows. Blocks follow their clip (effects are pinned to source time), so cuts, trims and speed carry them.
 */
const seconds = (us: number) => us / 1_000_000;

/** Where an effect shows on the timeline, cut to its clip. */
export function effectSpan(clip: Clip, e: Pick<ClipEffect, "from" | "to">) {
  const speed = clip.speed ?? 1, end = clip.start + clip.duration;
  const start = Math.max(clip.start, clip.start + (e.from - clip.in) / speed);
  return { start, end: Math.min(end, clip.start + (e.to - clip.in) / speed) };
}

const NAMES: Record<string, string> = { zoom: "Zoom", slide: "Slide", crop: "Crop", blur: "Blur", colour: "Colour", fade: "Fade", custom: "Custom" };
const round = (v: number) => Math.round(v * 100) / 100;
/** Short block label: the kind and its main value ("Zoom 1.4×", "Slide ←", "Blur 20"). */
export function effectLabel(e: ClipEffect) {
  const num = (k: string, d: number) => (typeof e.params?.[k] === "number" ? (e.params[k] as number) : d);
  const name = NAMES[e.type] ?? e.type;
  if (e.type === "zoom") return `${name} ${round(num("scale", 1.2))}×`;
  if (e.type === "slide") {
    const x = num("x", 0), y = num("y", 0);
    return `${name} ${Math.abs(x) >= Math.abs(y) ? (x < 0 ? "←" : "→") : y < 0 ? "↑" : "↓"}`;
  }
  if (e.type === "blur") return `${name} ${round(num("amount", 20))}`;
  return name;
}

/** The blocks of these clips that show on the timeline (zero-length leftovers after a trim are skipped). */
export function effectBlocks(clips: Clip[]) {
  return clips.flatMap((clip) => effectsOf(clip).map((e) => ({ clip, effect: e, ...effectSpan(clip, e) })).filter((b) => b.end > b.start));
}

export function EffectsLane({ clips, zoom, selected, onSelect }: {
  clips: Clip[]; zoom: number; selected: string;
  onSelect: (clip: Clip, effect: ClipEffect, start: number) => void;
}) {
  const blocks = effectBlocks(clips);
  if (!blocks.length) return null;
  return (
    <div className="track track-effects" aria-label="Effects">
      <div className="track-label">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M5 19l9-9M14 4v3M14 13v3M10 8h-3M21 8h-3M18 4l-2 2M18 12l-2-2" />
        </svg>
        <span>Effects</span>
      </div>
      {blocks.map(({ clip, effect, start, end }) => (
        <button key={clip.id + ":" + effect.id} type="button"
          className={`effect-block effect-${effect.type}${selected === clip.id ? " selected" : ""}`}
          data-effect-id={effect.id} title={effectLabel(effect)}
          style={{ left: 144 + seconds(start) * zoom, width: Math.max(6, seconds(end - start) * zoom) }}
          onClick={() => onSelect(clip, effect, start)}>
          <span>{effectLabel(effect)}</span>
        </button>
      ))}
    </div>
  );
}

/** Short label over the preview when a clip's mask file can't be read or is still loading (the clip shows without it). */
export function MaskFileLabel({ engine }: { engine: { maskFiles: { failed: string[]; waiting: string[] }; shaderErrors: string[]; onMaskFiles?: () => void } }) {
  const [files, setFiles] = React.useState(engine.maskFiles);
  const [shader, setShader] = React.useState(engine.shaderErrors[0] ?? "");
  React.useEffect(() => {
    engine.onMaskFiles = () => { setFiles(engine.maskFiles); setShader(engine.shaderErrors[0] ?? ""); };
    setFiles(engine.maskFiles);
    return () => { engine.onMaskFiles = undefined; };
  }, [engine]);
  const text = shader ? shader.slice(0, 120) : files.failed.length ? "Mask file missing" : files.waiting.length ? "Mask file loading" : "";
  return text ? <span className="mask-file-label" role="status" title={shader || undefined}>{text}</span> : null;
}
