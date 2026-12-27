import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Asset } from "../../../packages/project-core/index";
import { filmKey, filmTiles, tileAt, wantTiles, TILE_HEIGHT, TILE_WIDTH } from "./film-tiles";
import { previewURL } from "./preview-source";

/** The clip's pictures in view. Tiles stay on their footage while an edge is trimmed (see film-tiles.ts). */
export function ClipFilmstrip({
  projectId,
  asset,
  start,
  rate,
  zoom,
  width,
  offset,
  viewport,
}: {
  projectId: string;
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
      if ((event as CustomEvent<string>).detail === asset.id) {
        setFailed(false);
        setSourceVersion((v) => v + 1);
      }
    };
    window.addEventListener("media-restored", restored);
    return () => window.removeEventListener("media-restored", restored);
  }, [asset.id]);
  const anchor = useRef(start);
  // The browser remembers media by address, and copied projects share asset IDs.
  const query = `?project=${encodeURIComponent(projectId)}` + (sourceVersion ? `&restored=${sourceVersion}` : "");
  const video = asset.kind === "video";
  const left = Math.max(0, Math.floor(offset)), right = Math.min(width, Math.ceil(offset + viewport));
  const tiles = filmTiles({ anchor: anchor.current, start, rate, zoom, width, from: left, to: right, duration: asset.duration });
  const key = filmKey(projectId, asset, sourceVersion);
  const reach = 8 * TILE_WIDTH * (1e6 / zoom) * rate;
  const draw = useRef(() => {});
  draw.current = () => {
    const el = canvas.current, ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    ctx.clearRect(0, 0, el.width, el.height);
    for (const t of tiles) {
      const tile = tileAt(key, t.time, reach);
      if (tile) ctx.drawImage(tile, 0, 0, TILE_WIDTH - 1, TILE_HEIGHT, t.x - left, 0, TILE_WIDTH - 1, TILE_HEIGHT);
    }
  };
  const times = tiles.map((t) => t.time).join(",");
  useLayoutEffect(() => { if (video) draw.current(); }, [video, key, times, left, right, tiles[0]?.x]);
  useEffect(() => {
    if (!video || !times) return;
    return wantTiles(
      { key, url: () => (sourceVersion ? `nami-media://asset/${encodeURIComponent(asset.id)}` : previewURL(asset.id)) + query },
      times.split(",").map(Number),
      { tile: () => { setFailed(false); draw.current(); }, failed: () => setFailed(true) },
    );
  }, [video, key, times]);
  if (!tiles.length) return null;
  const style = { left, width: right - left };
  const error = failed && (
    <span className="clip-preview-error" style={style}>
      Preview unavailable
    </span>
  );
  if (asset.kind === "image") {
    const first = Math.floor(left / TILE_WIDTH), count = Math.ceil(right / TILE_WIDTH) - first;
    return (
      <>
        <div className="clip-filmstrip" style={{ left: first * TILE_WIDTH, width: count * TILE_WIDTH }} hidden={failed}>
          {Array.from({ length: count }, (_, i) => (
            <img key={first + i} src={"nami-media://asset/" + encodeURIComponent(asset.id) + query} alt="" onError={() => setFailed(true)} />
          ))}
        </div>
        {error}
      </>
    );
  }
  return (
    <>
      <canvas
        hidden={failed}
        className="clip-filmstrip"
        ref={canvas}
        width={Math.max(1, Math.ceil(right - left))}
        height={TILE_HEIGHT}
        style={style}
        aria-hidden="true"
      />
      {error}
    </>
  );
}
