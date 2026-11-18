import { backgroundAsset } from "../../../packages/project-core/backgrounds";
import React, { useEffect, useRef, useState } from "react";
import {
  fullRect,
  type Project,
  type LayoutSegment,
  type LayoutSource,
  type Command,
  type Clip,
} from "../../../packages/project-core/index";
import { evaluatedCanvas } from "../../../packages/project-core/layouts";
import {
  layoutPresets,
  makeLayoutPreset,
  resolvedLayoutSource,
  layoutSourceClip,
  squareSource,
  hasBackgroundOverride,
  backgroundKeys,
} from "../../../packages/project-core/layout-presets";
import { BackgroundPicker, type BackgroundValue } from "./background-picker";
import { backdropStyle } from "../../../packages/project-core/visuals";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";

const tc = (t: number) =>
  `${String(Math.floor(t / 60e6)).padStart(2, "0")}:${((t / 1e6) % 60).toFixed(1).padStart(4, "0")}`;
function readFavorites(): string[] {
  try {
    return JSON.parse(
      localStorage.getItem("layoutFavorites") || '["circle","screen"]',
    );
  } catch {
    return [];
  }
}
function thumbnailBackground(v: BackgroundValue) {
  const asset = backgroundAsset({
    width: 1920,
    height: 1080,
    fps: 30,
    background: "#252528",
    ...v,
  });
  return asset
    ? `url("nami-media://asset/${asset}")`
    : v.wallpaperId
      ? `url("${wallpaperDataURL(v.wallpaperId)}")`
      : backdropStyle({
          width: 1920,
          height: 1080,
          fps: 30,
          background: v.background || "#252528",
          backdrop: v.backdrop,
          gradient: v.gradient,
        });
}
export function LayoutThumbnail({
  value,
  aspect = 16 / 9,
}: {
  value: Partial<LayoutSegment>;
  aspect?: number;
}) {
  return (
    <span
      className="arrangement-thumbnail"
      style={{
        aspectRatio: aspect,
        background: `${thumbnailBackground(value)} center / cover no-repeat`,
      }}
    >
      {(["screen", "camera"] as const).map((k) => {
        const s = value[k];
        if (!s || s.visible === false) return null;
        return (
          <i
            key={k}
            className={k}
            style={{
              left: s.rect.x * 100 + "%",
              top: s.rect.y * 100 + "%",
              width: s.rect.width * 100 + "%",
              height: s.rect.height * 100 + "%",
              borderRadius:
                s.appearance?.shape === "circle"
                  ? "50%"
                  : s.appearance?.shape === "rounded"
                    ? "18%"
                    : "2px",
            }}
          >
            {k === "camera" ? (
              <svg viewBox="0 0 30 34" aria-hidden="true">
                <circle cx="15" cy="10" r="7" />
                <path d="M2 33v-6c0-12 26-12 26 0v6Z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 2 15 11-7 1-3 7Z" />
              </svg>
            )}
          </i>
        );
      })}
    </span>
  );
}
function normalizeSaved(row: any): Partial<LayoutSegment> {
  const source = (k: string): LayoutSource =>
    row[k]?.rect
      ? row[k]
      : {
          rect: row[k] || fullRect(),
          fit: "cover",
          visible: row[k + "Visible"] !== false,
          appearance: {
            shape: "rectangle",
            frame: "none",
            padding: 0,
            shadow: 0,
            cornerRadius: 0,
            ...row[k + "Appearance"],
          },
        };
  return {
    name: row.name,
    screen: source("screen"),
    camera: source("camera"),
    ...(row.inheritBackground
      ? {}
      : {
          background: row.background,
          backdrop: row.backdrop || "solid",
          wallpaperId: row.wallpaperId ?? null,
          backgroundAssetId: row.backgroundAssetId ?? null,
          gradient: row.gradient ?? null,
          wallpaperSet: row.wallpaperSet ?? null,
        }),
  };
}
export function LayoutPanel({
  project,
  target,
  start,
  end,
  workspace,
  send,
  edit,
  change,
  resetBackground,
  busy,
}: {
  project: Project;
  target?: LayoutSegment;
  start: number;
  end: number;
  workspace: string;
  send: (m: string, a?: any) => Promise<any>;
  edit: (c: Command) => Promise<any>;
  change: (
    v: Partial<LayoutSegment>,
    resetBackground?: boolean,
  ) => Promise<any>;
  resetBackground: () => Promise<any>;
  busy: boolean;
}) {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [filter, setFilter] = useState("All"),
    [source, setSource] = useState<"screen" | "camera">("camera"),
    [saved, setSaved] = useState<any[]>([]),
    [favorites, setFavorites] = useState(readFavorites),
    [saving, setSaving] = useState(false),
    [name, setName] = useState("My layout"),
    [pending, setPending] = useState(false);
  useEffect(() => {
    let alive = true;
    void send("layouts").then((v) => {
      if (alive) setSaved(v || []);
    });
    return () => {
      alive = false;
    };
  }, [workspace]);
  const canvas = evaluatedCanvas(project, start),
    aspect = project.canvas.width / project.canvas.height;
  const current =
    target?.[source] || resolvedLayoutSource(project, source, start, end);
  const appearance = current.appearance || {};
  const sourceChange = (v: Partial<LayoutSource>) =>
    change({ [source]: { ...current, ...v } });
  const appearanceChange = (v: Clip["appearance"]) =>
    sourceChange({ appearance: { ...appearance, ...v } });
  const actual: Partial<LayoutSegment> = {
    screen:
      target?.screen || resolvedLayoutSource(project, "screen", start, end),
    camera:
      target?.camera || resolvedLayoutSource(project, "camera", start, end),
  };
  const matches = (v: Partial<LayoutSegment>) =>
    JSON.stringify(actual.screen) === JSON.stringify(v.screen) &&
    JSON.stringify(actual.camera) === JSON.stringify(v.camera);
  const builtins = layoutPresets.map((p) => {
    try {
      return {
        ...p,
        value: makeLayoutPreset(project, p.id, start, end),
        unavailable: "",
      };
    } catch {
      return {
        ...p,
        value: makeLayoutPreset(
          {
            ...project,
            clips: [
              {
                id: "s",
                trackId: "video",
                start: 0,
                duration: 1,
                rect: fullRect(),
                fit: "cover",
                volume: 1,
                muted: false,
                in: 0,
                name: "Screen",
              },
              {
                id: "c",
                trackId: "camera",
                start: 0,
                duration: 1,
                rect: fullRect(),
                fit: "cover",
                volume: 1,
                muted: false,
                in: 0,
                name: "Camera",
              },
            ],
          },
          p.id,
          // Unavailable-card thumbnails use their own nonempty sample range.
          // A split/undo can briefly leave the inspector at an empty gap.
          0,
          1,
        ),
        unavailable:
          p.id === "camera"
            ? "No camera in this section"
            : p.id === "screen" || p.id === "inset"
              ? "No screen in this section"
              : "Needs screen and camera in this section",
      };
    }
  });
  const cards = [
    ...builtins.map((v) => ({ ...v, group: "Built-in", row: null as any })),
    ...saved.map((row, i) => ({
      id: "saved:" + row.name,
      name: row.name,
      value: normalizeSaved(row),
      unavailable: "",
      group: "Saved",
      row,
    })),
    ...(project.layouts || []).map((l) => ({
      id: "project:" + l.id,
      name: l.name || "Layout",
      value: l,
      unavailable: "",
      group: "Project",
      row: null as any,
    })),
  ].filter((c) =>
    filter === "All"
      ? c.group !== "Project"
      : filter === "Favorites"
        ? favorites.includes(c.id)
        : filter === "Project"
          ? c.group === "Project" || c.group === "Saved"
          : c.group === filter,
  );
  const activeCard =
    cards.find((c) => matches(c.value) && c.name === target?.name) ||
    cards.find((c) => matches(c.value));
  async function applyCard(c: (typeof cards)[number]) {
    setPending(true);
    try {
      let value = c.value;
      if (c.row?.backgroundFile || c.row?.wallpaperFiles) {
        const v = await send("layoutBackground", {
          name: c.name,
          projectId: project.id,
          revision: project.revision,
        });
        if ((!v?.assetId && !v?.wallpaperSet) || !alive.current) return;
        value = {
          ...value,
          backgroundAssetId: v.assetId ?? null,
          wallpaperSet: v.wallpaperSet ?? null,
          gradient: null,
          wallpaperId: null,
        };
      }
      // Never reuse another section's identity or timing when applying a project preset.
      const {
        id: _,
        start: __,
        duration: ___,
        ...style
      } = value as LayoutSegment;
      // Saved/project styles replace background intent in the same undo transaction.
      if (alive.current) await change(style, c.group !== "Built-in");
    } finally {
      setPending(false);
    }
  }
  return (
    <fieldset className="layout-panel" disabled={busy || pending}>
      <div className="layout-panel-heading">
        <h2>LAYOUT</h2>
        <span>
          {tc(start)}–{tc(end)}
        </span>
      </div>
      <p className="control-note">
        {target
          ? "This section"
          : "Default layout · choose a preset to create this section"}
      </p>
      <div className="choice-tabs" aria-label="Layout library">
        {["All", "Favorites", "Project", "Built-in"].map((v) => (
          <button
            key={v}
            aria-pressed={filter === v}
            onClick={() => setFilter(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="arrangement-gallery">
        {cards.map((c) => (
          <div key={c.id} className="arrangement-card">
            <button
              className="arrangement-choice"
              disabled={!!c.unavailable}
              title={c.unavailable || c.name}
              aria-pressed={activeCard?.id === c.id}
              onClick={() => applyCard(c)}
            >
              <LayoutThumbnail value={c.value} aspect={aspect} />
              <span>{c.name}</span>
            </button>
            <button
              className="favorite-layout"
              title={
                favorites.includes(c.id) ? "Remove favorite" : "Add favorite"
              }
              aria-label={
                (favorites.includes(c.id) ? "Unfavorite " : "Favorite ") +
                c.name
              }
              onClick={() => {
                const next = favorites.includes(c.id)
                  ? favorites.filter((v) => v !== c.id)
                  : [...favorites, c.id];
                setFavorites(next);
                localStorage.setItem("layoutFavorites", JSON.stringify(next));
              }}
            >
              {favorites.includes(c.id) ? "★" : "☆"}
            </button>
          </div>
        ))}
      </div>
      {!cards.length && (
        <p className="control-note">
          {filter === "Favorites"
            ? "Star a layout to keep it here."
            : "No layouts here yet."}
        </p>
      )}
      <details className="layout-disclosure layout-properties">
        <summary>
          Properties{" "}
          <span>{builtins.some((c) => matches(c.value)) ? "" : "Custom"}</span>
        </summary>
        <div className="choice-tabs" aria-label="Layout source">
          {(["screen", "camera"] as const).map((v) => (
            <button
              key={v}
              aria-pressed={source === v}
              onClick={() => setSource(v)}
            >
              {v === "screen" ? "Screen" : "Camera"}
            </button>
          ))}
        </div>
        {!layoutSourceClip(project, source, start, end) && (
          <p className="control-note">No {source} source in this section.</p>
        )}
        <label className="control-row">
          Visible
          <input
            type="checkbox"
            checked={current.visible !== false}
            onChange={(e) => sourceChange({ visible: e.target.checked })}
          />
        </label>
        {source === "camera" && (
          <>
            <label className="control-row">
              Shape
              <select
                value={appearance.shape || "rectangle"}
                onChange={(e) => {
                  const shape = e.target.value as
                    | "circle"
                    | "rectangle"
                    | "rounded";
                  const sized =
                    shape === "circle"
                      ? squareSource(current, aspect)
                      : current;
                  void sourceChange({
                    ...sized,
                    appearance: {
                      ...appearance,
                      shape,
                      frame: "none",
                      cornerRadius: shape === "rounded" ? 0.18 : 0,
                    },
                  });
                }}
              >
                <option value="rectangle">Rectangle</option>
                <option value="rounded">Rounded rectangle</option>
                <option value="circle">Circle</option>
              </select>
            </label>
            <div className="position-controls" aria-label="Camera position">
              {["Top left", "Top right", "Bottom left", "Bottom right"].map(
                (v, i) => (
                  <button
                    key={v}
                    title={v}
                    aria-label={v}
                    onClick={() =>
                      sourceChange({
                        rect: {
                          ...current.rect,
                          x: i % 2 ? 0.96 - current.rect.width : 0.04,
                          y: i < 2 ? 0.04 : 0.96 - current.rect.height,
                        },
                      })
                    }
                  >
                    {["↖", "↗", "↙", "↘"][i]}
                  </button>
                ),
              )}
            </div>
            <label className="control-row">
              Size
              <input
                aria-label="Camera size"
                type="range"
                min="0.1"
                max="0.5"
                step="0.01"
                value={Math.min(0.5, current.rect.width)}
                onChange={(e) => {
                  const width = Number(e.target.value),
                    height = width * (current.rect.height / current.rect.width);
                  void sourceChange({
                    rect: {
                      x: Math.max(0, Math.min(1 - width, current.rect.x)),
                      y: Math.max(0, Math.min(1 - height, current.rect.y)),
                      width,
                      height,
                    },
                  });
                }}
              />
            </label>
          </>
        )}
        {source === "screen" && (
          <div className="choice-tabs">
            <button
              onClick={() =>
                sourceChange({
                  rect: fullRect(),
                  fit: "cover",
                  appearance: {
                    shape: "rectangle",
                    frame: "none",
                    padding: 0,
                    shadow: 0,
                    cornerRadius: 0,
                  },
                })
              }
            >
              Edge-to-edge
            </button>
            <button
              onClick={() =>
                sourceChange({
                  rect: { x: 0.06, y: 0.06, width: 0.88, height: 0.88 },
                  fit: "contain",
                  appearance: {
                    shape: "rounded",
                    frame: "none",
                    padding: 0,
                    shadow: 0.35,
                    cornerRadius: 0.02,
                  },
                })
              }
            >
              Inset
            </button>
          </div>
        )}
        <label className="control-row">
          Fit
          <select
            value={current.fit || "cover"}
            onChange={(e) => sourceChange({ fit: e.target.value as any })}
          >
            <option value="cover">Fill and crop</option>
            <option value="contain">Fit entire source</option>
          </select>
        </label>
        {current.fit === "contain" && (
          <p className="control-note">
            Fit keeps the whole source. Different aspect ratios reveal the
            background.
          </p>
        )}
        <details className="layout-disclosure">
          <summary>Advanced</summary>
          <div className="layout-bounds">
            {(["x", "y", "width", "height"] as const).map((k) => (
              <label key={k}>
                {k}
                <input
                  aria-label={source + " " + k}
                  type="number"
                  step="1"
                  defaultValue={Math.round(current.rect[k] * 100)}
                  key={source + target?.id + current.rect[k]}
                  onBlur={(e) => {
                    const v = Number(e.target.value) / 100;
                    if (Number.isFinite(v) && v !== current.rect[k])
                      void sourceChange({ rect: { ...current.rect, [k]: v } });
                  }}
                />
                %
              </label>
            ))}
          </div>
          <label className="control-row">
            Frame
            <select
              value={appearance.frame || "none"}
              onChange={(e) =>
                appearanceChange({
                  frame: e.target.value as any,
                  shape: "rounded",
                })
              }
            >
              {[
                "none",
                "window",
                "browser",
                "macbook",
                "iphone",
                "ipad",
                "android",
              ].map((v) => (
                <option key={v} value={v}>
                  {v === "none" ? "None" : v[0].toUpperCase() + v.slice(1)}
                </option>
              ))}
            </select>
          </label>
          {(["shadow", "cornerRadius", "padding"] as const).map((k) => (
            <label className="control-row" key={k}>
              {k === "cornerRadius"
                ? "Corners"
                : k[0].toUpperCase() + k.slice(1)}
              <input
                aria-label={source + " " + k}
                type="range"
                min="0"
                max={k === "shadow" ? 1 : k === "padding" ? 0.2 : 0.5}
                step=".01"
                value={appearance[k] || 0}
                onChange={(e) =>
                  appearanceChange({ [k]: Number(e.target.value) })
                }
              />
            </label>
          ))}
          <button onClick={() => sourceChange({ crop: fullRect() })}>
            Reset crop
          </button>
        </details>
      </details>
      <details className="layout-disclosure">
        <summary>
          Section background{" "}
          <span>{hasBackgroundOverride(target) ? "Override" : "Canvas"}</span>
        </summary>
        <label className="control-row">
          Use canvas background
          <input
            type="checkbox"
            checked={!hasBackgroundOverride(target)}
            onChange={(e) =>
              e.target.checked
                ? resetBackground()
                : change(
                    Object.fromEntries(
                      backgroundKeys.map((k) => [
                        k,
                        canvas[k] ??
                          (k === "wallpaperId" ||
                          k === "backgroundAssetId" ||
                          k === "gradient" ||
                          k === "wallpaperSet"
                            ? null
                            : undefined),
                      ]),
                    ),
                  )
            }
          />
        </label>
        {hasBackgroundOverride(target) && (
          <BackgroundPicker
            key={project.id + ":" + (target?.id || start)}
            projectId={project.id}
            revision={project.revision}
            scopeKey={project.id + ":" + (target?.id || start)}
            canvas={canvas}
            send={send}
            change={change}
          />
        )}
      </details>
      <div className="layout-footer-actions">
        <button onClick={() => setSaving((v) => !v)}>Save layout…</button>
        {target && (
          <button
            onClick={() =>
              edit({
                type: "layoutDuplicate",
                id: target.id,
                start: Math.max(
                  ...(project.layouts || []).map((l) => l.start + l.duration),
                ),
              })
            }
          >
            Duplicate
          </button>
        )}
        {target && (
          <button onClick={() => edit({ type: "layoutRemove", id: target.id })}>
            Delete
          </button>
        )}
      </div>
      {saving && (
        <form
          className="save-layout-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setPending(true);
            try {
              const v = await send("saveLayout", {
                name,
                layout: {
                  ...actual,
                  ...(hasBackgroundOverride(target)
                    ? Object.fromEntries(
                        backgroundKeys.map((k) => [k, canvas[k]]),
                      )
                    : {}),
                  inheritBackground: !hasBackgroundOverride(target),
                },
              });
              if (v) {
                setSaved(v);
                setSaving(false);
                setFilter("Project");
              }
            } finally {
              setPending(false);
            }
          }}
        >
          <input
            aria-label="Layout name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
          <button disabled={!name.trim()}>Save</button>
        </form>
      )}
    </fieldset>
  );
}

export function CanvasPanel({
  project,
  time,
  send,
  edit,
  busy,
}: {
  project: Project;
  time: number;
  send: (m: string, a?: any) => Promise<any>;
  edit: (c: Command) => Promise<any>;
  busy: boolean;
}) {
  const formats = [
    ["Landscape", 1920, 1080],
    ["Vertical", 1080, 1920],
    ["Square", 1080, 1080],
    ["Portrait", 1080, 1350],
  ] as const;
  const sources = project.assets.filter(
    (a) =>
      a.width &&
      a.height &&
      project.clips.some((c) => c.assetId === a.id && c.trackId === "video"),
  );
  const [custom, setCustom] = useState(false),
    [fitScreen, setFitScreen] = useState(false);
  const value = project.canvas;
  const screen = resolvedLayoutSource(project, "screen", time),
    camera = resolvedLayoutSource(project, "camera", time);
  const covers = (s: LayoutSource) =>
    s.visible !== false &&
    s.fit === "cover" &&
    s.rect.x <= 0 &&
    s.rect.y <= 0 &&
    s.rect.x + s.rect.width >= 1 &&
    s.rect.y + s.rect.height >= 1 &&
    (!s.appearance?.frame || s.appearance.frame === "none") &&
    (!s.appearance?.shape || s.appearance.shape === "rectangle") &&
    !s.appearance?.padding &&
    !s.appearance?.cornerRadius;
  const covered =
    (!!layoutSourceClip(project, "screen", time) && covers(screen)) ||
    (!!layoutSourceClip(project, "camera", time) && covers(camera));
  return (
    <fieldset className="canvas-panel" disabled={busy}>
      <div className="layout-panel-heading">
        <h2>VIDEO FORMAT</h2>
        <span>Whole video</span>
      </div>
      <div className="canvas-format-grid">
        {formats.map(([name, width, height]) => (
          <button
            key={name}
            aria-pressed={value.width === width && value.height === height}
            onClick={() => {
              setCustom(false);
              setFitScreen(false);
              void edit({ type: "canvas", value: { width, height } });
            }}
          >
            <i
              style={{
                width: 26 * Math.min(1, width / height),
                height: 26 * Math.min(1, height / width),
              }}
            />
            <span>{name}</span>
            <small>
              {width === height
                ? "1:1"
                : width > height
                  ? "16:9"
                  : height === 1350
                    ? "4:5"
                    : "9:16"}
            </small>
          </button>
        ))}
        <button
          disabled={!sources.length}
          onClick={() => {
            setFitScreen(true);
            setCustom(false);
            if (sources.length === 1)
              void edit({
                type: "canvas",
                value: { width: sources[0].width!, height: sources[0].height! },
              });
          }}
        >
          <i style={{ aspectRatio: 1.55 }} />
          <span>Fit screen</span>
          <small>Source size</small>
        </button>
        <button
          aria-pressed={custom}
          onClick={() => {
            setCustom((v) => !v);
            setFitScreen(false);
          }}
        >
          Custom<small>Dimensions</small>
        </button>
      </div>
      {fitScreen && sources.length > 1 && (
        <label className="control-row">
          Screen source
          <select
            aria-label="Canvas screen source"
            defaultValue=""
            onChange={(e) => {
              const a = sources.find((a) => a.id === e.target.value);
              if (a)
                void edit({
                  type: "canvas",
                  value: { width: a.width!, height: a.height! },
                });
            }}
          >
            <option disabled value="">
              Choose source…
            </option>
            {sources.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.width} × {a.height}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="control-note">
        {value.width} × {value.height} pixels
      </p>
      {custom && (
        <div className="layout-bounds">
          {(["width", "height"] as const).map((k) => (
            <label key={k}>
              {k}
              <input
                type="number"
                aria-label={"Canvas " + k}
                defaultValue={value[k]}
                key={value[k]}
                min="2"
                max="8192"
                onBlur={(e) => {
                  const n = Number(e.target.value);
                  if (n !== value[k])
                    void edit({ type: "canvas", value: { [k]: n } });
                }}
              />
            </label>
          ))}
        </div>
      )}
      <div className="layout-panel-heading background-heading">
        <h2>BACKGROUND</h2>
      </div>
      <BackgroundPicker
        key={project.id}
        projectId={project.id}
        revision={project.revision}
        scopeKey={project.id + ":canvas"}
        canvas={project.canvas}
        send={send}
        change={(value) => edit({ type: "canvas", value })}
        covered={covered}
      />
      <details className="layout-disclosure">
        <summary>Output settings</summary>
        <label className="control-row">
          Frames / second
          <select
            value={value.fps}
            onChange={(e) =>
              edit({ type: "canvas", value: { fps: Number(e.target.value) } })
            }
          >
            {[...new Set([24, 25, 30, 50, 60, value.fps])]
              .sort((a, b) => a - b)
              .map((v) => (
                <option key={v}>{v}</option>
              ))}
          </select>
        </label>
      </details>
    </fieldset>
  );
}
