import React, { useEffect, useRef, useState } from "react";
import type {
  Project,
  LayoutSegment,
} from "../../../packages/project-core/index";
import {
  WALLPAPERS,
  wallpaperDataURL,
} from "../../../packages/project-core/wallpapers";
import {
  backdropColors,
  backdropStyle,
} from "../../../packages/project-core/visuals";

export type BackgroundValue = Pick<
  LayoutSegment,
  "background" | "backdrop" | "wallpaperId" | "backgroundAssetId"
>;
export function BackgroundPicker({
  canvas,
  change,
  send,
  covered = false,
}: {
  canvas: Project["canvas"];
  change: (value: BackgroundValue) => unknown;
  send: (m: string, a?: any) => Promise<any>;
  covered?: boolean;
}) {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [tab, setTab] = useState(
    canvas.backgroundAssetId
      ? "image"
      : canvas.wallpaperId
        ? "wallpaper"
        : canvas.backdrop && canvas.backdrop !== "solid"
          ? "gradient"
          : "color",
  );
  const [installed, setInstalled] = useState<
    {
      id: string;
      name: string;
      download?: boolean;
      thumbnailAvailable?: boolean;
    }[]
  >([]);
  const [loading, setLoading] = useState("");
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const apply = (v: BackgroundValue) =>
    change({
      backgroundAssetId: null,
      wallpaperId: null,
      backdrop: "solid",
      ...v,
    });
  async function importImage(id?: string) {
    setLoading(id || "image");
    setError("");
    try {
      const v = await send("importBackground", { wallpaperId: id });
      if (!alive.current) return;
      if (v?.assetId) await apply({ backgroundAssetId: v.assetId });
      else if (id)
        setError(
          "Wallpaper could not be loaded. Your background is unchanged. Try again.",
        );
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading("");
    }
  }
  useEffect(() => {
    let alive = true;
    void send("wallpapers").then((v) => {
      if (alive) setInstalled(v || []);
    });
    return () => {
      alive = false;
    };
  }, []);
  const assetURL = canvas.backgroundAssetId
    ? "nami-media://asset/" + encodeURIComponent(canvas.backgroundAssetId)
    : "";
  return (
    <div className="background-picker">
      <div className="choice-tabs" aria-label="Background type">
        {["wallpaper", "gradient", "color", "image"].map((v) => (
          <button key={v} aria-pressed={tab === v} onClick={() => setTab(v)}>
            {v[0].toUpperCase() + v.slice(1)}
          </button>
        ))}
      </div>
      {tab === "wallpaper" && (
        <>
          <p className="control-note">Nami originals</p>
          <div className="background-swatches">
            {WALLPAPERS.map((w) => (
              <button
                key={w.id}
                title={w.name + " · original illustration"}
                aria-label={w.name}
                aria-pressed={canvas.wallpaperId === w.id}
                onClick={() => apply({ wallpaperId: w.id })}
              >
                <img alt="" src={wallpaperDataURL(w.id)} />
              </button>
            ))}
          </div>
          <details className="layout-disclosure">
            <summary>
              Apple wallpapers <span>{installed.length}</span>
            </summary>
            <p className="control-note">
              Installed images and optional Apple downloads.
            </p>
            <div className="apple-wallpapers">
              {installed.map((w) => (
                <button
                  key={w.id}
                  disabled={!!loading}
                  onClick={() => importImage(w.id)}
                  title={
                    w.download
                      ? "Download from Apple and copy into this project"
                      : "Copy installed wallpaper into this project"
                  }
                >
                  {w.thumbnailAvailable && !failed[w.id] ? (
                    <img
                      key={retry}
                      alt=""
                      src={`nami-media://wallpaper/${w.id}?retry=${retry}`}
                      onError={() => setFailed((v) => ({ ...v, [w.id]: true }))}
                    />
                  ) : (
                    <span className="wallpaper-unavailable">
                      {failed[w.id]
                        ? "Preview unavailable"
                        : w.download
                          ? "Download"
                          : "No preview"}
                    </span>
                  )}
                  <span>{w.name}</span>
                  <small>
                    {loading === w.id
                      ? "Preparing…"
                      : w.download
                        ? "↓ Download"
                        : "On this Mac"}
                  </small>
                </button>
              ))}
            </div>
            {!!Object.keys(failed).length && (
              <button
                onClick={() => {
                  setFailed({});
                  setRetry((v) => v + 1);
                }}
              >
                Retry previews
              </button>
            )}
          </details>
        </>
      )}
      {tab === "gradient" && (
        <div className="gradient-swatches">
          {(Object.keys(backdropColors) as (keyof typeof backdropColors)[]).map(
            (v) => (
              <button
                key={v}
                style={{
                  background: backdropStyle({ ...canvas, backdrop: v }),
                }}
                aria-pressed={
                  !canvas.backgroundAssetId &&
                  !canvas.wallpaperId &&
                  canvas.backdrop === v
                }
                onClick={() => apply({ backdrop: v })}
              >
                {v[0].toUpperCase() + v.slice(1)}
              </button>
            ),
          )}
        </div>
      )}
      {tab === "color" && (
        <>
          <div className="background-swatches">
            {[
              "#202020",
              "#e8e0d4",
              "#d9635b",
              "#bba68b",
              "#31473e",
              "#493547",
              "#565b61",
              "#090909",
            ].map((color) => (
              <button
                key={color}
                style={{ background: color }}
                aria-label={color + " background"}
                aria-pressed={
                  !canvas.wallpaperId &&
                  !canvas.backgroundAssetId &&
                  (!canvas.backdrop || canvas.backdrop === "solid") &&
                  canvas.background === color
                }
                onClick={() => apply({ background: color })}
              />
            ))}
          </div>
          <label className="control-row">
            Custom color
            <input
              type="color"
              value={canvas.background}
              onChange={(e) => apply({ background: e.target.value })}
            />
          </label>
        </>
      )}
      {tab === "image" && (
        <>
          {assetURL && (
            <img
              className="current-background"
              src={assetURL}
              alt="Current background"
            />
          )}
          <button
            className="background-import"
            disabled={!!loading}
            onClick={() => importImage()}
          >
            {loading ? "Preparing image…" : "Choose background image…"}
          </button>
        </>
      )}
      {error && (
        <p className="control-error" role="alert">
          {error}
        </p>
      )}
      {covered && (
        <p className="control-note">
          Background is covered by the current fullscreen layout.
        </p>
      )}
    </div>
  );
}
