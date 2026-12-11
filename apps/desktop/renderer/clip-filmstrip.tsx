import React, { useEffect, useRef, useState } from "react";
import type { Asset } from "../../../packages/project-core/index";

/** Sample only the visible tiles. A single decoder serves each visible strip. */
export function ClipFilmstrip({
  asset,
  start,
  rate,
  zoom,
  width,
  offset,
  viewport,
}: {
  asset: Asset;
  start: number;
  rate: number;
  zoom: number;
  width: number;
  offset: number;
  viewport: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [sourceVersion, setSourceVersion] = useState(0);
  useEffect(() => {
    const restored = (event: Event) => {
      if ((event as CustomEvent<string>).detail === asset.id)
        setSourceVersion((v) => v + 1);
    };
    window.addEventListener("media-restored", restored);
    return () => window.removeEventListener("media-restored", restored);
  }, [asset.id]);
  const tile = 90;
  const first = Math.max(0, Math.floor(offset / tile));
  const last = Math.min(
    Math.ceil(width / tile),
    Math.ceil((offset + viewport) / tile),
  );
  const count = Math.max(0, last - first);
  const src =
    "nami-media://asset/" +
    encodeURIComponent(asset.id) +
    (sourceVersion ? "?restored=" + sourceVersion : "");
  useEffect(() => {
    setFailed(false);
    if (!count || asset.kind !== "video" || !canvas.current) return;
    const ctx = canvas.current.getContext("2d");
    if (!ctx) return;
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    let index = 0,
      live = true;
    const seek = () => {
      const centre = Math.min(width - 0.5, (first + index + 0.5) * tile);
      const t = Math.max(
        0,
        Math.min(v.duration - 0.002, start / 1e6 + (centre / zoom) * rate),
      );
      if (Math.abs(v.currentTime - t) < 0.001 && v.readyState >= 2) draw();
      else v.currentTime = t;
    };
    const draw = () => {
      if (!live || index >= count || !v.videoWidth) return;
      const scale = Math.max(tile / v.videoWidth, 44 / v.videoHeight);
      const w = tile / scale,
        h = 44 / scale;
      ctx.drawImage(
        v,
        (v.videoWidth - w) / 2,
        (v.videoHeight - h) / 2,
        w,
        h,
        index * tile,
        0,
        tile - 1,
        44,
      );
      index++;
      if (index < count) seek();
    };
    v.onloadeddata = () => {
      v.onloadeddata = null;
      v.onseeked = draw;
      seek();
    };
    v.onerror = () => {
      if (live) setFailed(true);
    };
    v.src = src;
    return () => {
      live = false;
      v.onloadeddata = v.onseeked = v.onerror = null;
      v.removeAttribute("src");
      v.load();
    };
  }, [asset.kind, src, start, rate, width, zoom, first, count]);
  if (!count) return null;
  const style = { left: first * tile, width: count * tile };
  const error = failed && (
    <span className="clip-preview-error" style={style}>
      Preview unavailable
    </span>
  );
  if (asset.kind === "image")
    return (
      <>
        <div className="clip-filmstrip" style={style} hidden={failed}>
          {Array.from({ length: count }, (_, i) => (
            <img key={i} src={src} alt="" onError={() => setFailed(true)} />
          ))}
        </div>
        {error}
      </>
    );
  return (
    <>
      <canvas
        hidden={failed}
        className="clip-filmstrip"
        ref={canvas}
        width={count * tile}
        height={44}
        style={style}
        aria-hidden="true"
      />
      {error}
    </>
  );
}
