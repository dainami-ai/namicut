import {
  WALLPAPERS,
  wallpaperDataURL,
} from "../../../packages/project-core/wallpapers";
import {
  evaluatedCanvas,
  evaluatedClip,
} from "../../../packages/project-core/layouts";
import React, { useEffect, useRef, useState } from "react";
import {
  Clip,
  Project,
  Rect,
  Command,
  LayoutSegment,
  fullRect,
} from "../../../packages/project-core/index";
import {
  backdropColors,
  backdropStyle,
  frameHeightPx,
  frameGeometry,
  frameSVG,
  shapeStyle,
  transitionStyle,
} from "../../../packages/project-core/visuals";
import "./appearance.css";
export function CanvasLayer({
  clip,
  asset,
  canvas,
  selected,
  disabled,
  hidden,
  select,
  patch,
  children,
  time = clip.start + clip.duration,
}: {
  clip: Clip;
  asset?: Project["assets"][number];
  canvas: Project["canvas"];
  selected: boolean;
  disabled: boolean;
  hidden?: boolean;
  select: () => void;
  patch: (v: Partial<Clip>) => void;
  children: React.ReactNode;
  time?: number;
}) {
  const ref = useRef<HTMLDivElement>(null),
    cleanup = useRef<(() => void) | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null),
    [cropping, setCropping] = useState(false),
    [cropDraft, setCropDraft] = useState<Rect | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  useEffect(() => {
    if (!selected) setCropping(false);
  }, [selected]);
  const rect = draft || clip.rect,
    crop = cropping ? fullRect() : clip.crop || fullRect();
  const aw = asset?.width || canvas.width,
    ah = asset?.height || canvas.height;
  const rw = rect.width * canvas.width,
    rh = rect.height * canvas.height,
    geometry = cropping
      ? { content: { x: 0, y: 0, width: rw, height: rh }, margin: 0, radius: 0 }
      : frameGeometry(clip, rw, rh),
    contentWidth = geometry.content.width,
    contentHeight = geometry.content.height,
    scale = (clip.fit === "cover" ? Math.max : Math.min)(
      contentWidth / (aw * crop.width),
      contentHeight / (ah * crop.height),
    );
  const imageStyle: React.CSSProperties = {
    position: "absolute",
    width: ((aw * scale) / contentWidth) * 100 + "%",
    height: ((ah * scale) / contentHeight) * 100 + "%",
    left:
      (((contentWidth - aw * crop.width * scale) / 2 - aw * crop.x * scale) /
        contentWidth) *
        100 +
      "%",
    top:
      (((contentHeight - ah * crop.height * scale) / 2 - ah * crop.y * scale) /
        contentHeight) *
        100 +
      "%",
    pointerEvents: "none",
  };
  function start(e: React.MouseEvent, handle: string) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    select();
    cleanup.current?.();
    const box = ref.current!.parentElement!.getBoundingClientRect(),
      own = ref.current!.getBoundingClientRect(),
      ox = e.clientX,
      oy = e.clientY;
    const original = clip.rect;
    function value(ev: MouseEvent): Rect {
      const dx = (ev.clientX - ox) / box.width,
        dy = (ev.clientY - oy) / box.height;
      if (handle === "move")
        return {
          ...original,
          x: Math.max(-1, Math.min(1, original.x + dx)),
          y: Math.max(-1, Math.min(1, original.y + dy)),
        };
      let x = original.x,
        y = original.y,
        width = original.width,
        height = original.height;
      if (handle.includes("e"))
        width = Math.max(0.03, Math.min(2, original.width + dx));
      if (handle.includes("s"))
        height = Math.max(0.03, Math.min(2, original.height + dy));
      if (handle.includes("w")) {
        width = Math.max(0.03, original.width - dx);
        x = original.x + original.width - width;
      }
      if (handle.includes("n")) {
        height = Math.max(0.03, original.height - dy);
        y = original.y + original.height - height;
      }
      if (ev.shiftKey) {
        height = (width * original.height) / original.width;
        if (handle.includes("n")) y = original.y + original.height - height;
      }
      return { x, y, width, height };
    }
    function cropValue(ev: MouseEvent): Rect {
      const contentW = ((aw * scale) / canvas.width) * box.width,
        contentH = ((ah * scale) / canvas.height) * box.height;
      const left = own.left + (own.width - contentW) / 2,
        top = own.top + (own.height - contentH) / 2;
      const cx = (x: number) => Math.max(0, Math.min(1, (x - left) / contentW)),
        cy = (y: number) => Math.max(0, Math.min(1, (y - top) / contentH));
      const x1 = cx(ox),
        y1 = cy(oy),
        x2 = cx(ev.clientX),
        y2 = cy(ev.clientY);
      return {
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
      };
    }
    function move(ev: MouseEvent) {
      if (cropping) setCropDraft(cropValue(ev));
      else setDraft(value(ev));
    }
    function clear() {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      cleanup.current = null;
    }
    function cancel() {
      clear();
      setDraft(null);
      setCropDraft(null);
    }
    function key(ev: KeyboardEvent) {
      if (ev.key === "Escape") cancel();
    }
    function finish(ev: MouseEvent) {
      clear();
      setDraft(null);
      if (Math.hypot(ev.clientX - ox, ev.clientY - oy) < 3) return;
      if (cropping) {
        const r = cropValue(ev);
        setCropDraft(null);
        if (r.width >= 0.02 && r.height >= 0.02) {
          patch({ crop: r });
          setCropping(false);
        }
      } else patch({ rect: value(ev) });
    }
    cleanup.current = cancel;
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
  }
  return (
    <div
      ref={ref}
      className={
        "canvas-object " + (selected && !disabled ? "selected-object" : "")
      }
      style={{
        left: rect.x * 100 + "%",
        top: rect.y * 100 + "%",
        width: rect.width * 100 + "%",
        height: rect.height * 100 + "%",
        pointerEvents: asset?.kind === "audio" ? "none" : undefined,
        ...transitionStyle(clip, time),
        visibility: hidden ? "hidden" : undefined,
      }}
      onMouseDown={(e) => start(e, "move")}
    >
      <div
        className="object-frame"
        style={cropping ? {} : shapeStyle(clip, rw, rh)}
      >
        <div
          className="object-content"
          style={{
            left: (geometry.content.x / rw) * 100 + "%",
            top: (geometry.content.y / rh) * 100 + "%",
            width: (contentWidth / rw) * 100 + "%",
            height: (contentHeight / rh) * 100 + "%",
            right: "auto",
            bottom: "auto",
          }}
        >
          <div style={imageStyle}>{children}</div>
          {cropDraft && (
            <div
              className="crop-selection"
              style={{
                left:
                  (((rw - aw * scale) / 2 + cropDraft.x * aw * scale) / rw) *
                    100 +
                  "%",
                top:
                  (((rh - ah * scale) / 2 + cropDraft.y * ah * scale) / rh) *
                    100 +
                  "%",
                width: ((cropDraft.width * aw * scale) / rw) * 100 + "%",
                height: ((cropDraft.height * ah * scale) / rh) * 100 + "%",
              }}
            />
          )}
        </div>
      </div>
      {!cropping && (
        <div
          className="device-frame-art"
          style={{
            position: "absolute",
            pointerEvents: "none",
            left: (-geometry.margin / rw) * 100 + "%",
            top: (-geometry.margin / rh) * 100 + "%",
            width: ((rw + 2 * geometry.margin) / rw) * 100 + "%",
            height: ((rh + 2 * geometry.margin) / rh) * 100 + "%",
          }}
        >
          <img
            alt=""
            style={{ width: "100%", height: "100%" }}
            src={
              "data:image/svg+xml," + encodeURIComponent(frameSVG(clip, rw, rh))
            }
          />
        </div>
      )}
      {selected && !disabled && (
        <>
          <div
            className="object-toolbar"
            onMouseDown={(e) => e.stopPropagation()}
          >
            {asset?.kind !== "audio" && (
              <button onClick={() => setCropping((v) => !v)}>
                {cropping ? "Drag to crop · Cancel" : "Crop"}
              </button>
            )}
            {asset?.kind !== "audio" && (
              <>
                <select
                  aria-label="Clip shape"
                  value={clip.appearance?.shape || "rectangle"}
                  onChange={(e) =>
                    patch({
                      appearance: {
                        ...clip.appearance,
                        shape: e.target.value as
                          | "rectangle"
                          | "circle"
                          | "rounded",
                      },
                    })
                  }
                >
                  <option value="rectangle">Rectangle</option>
                  <option value="rounded">Rounded</option>
                  <option value="circle">Circle</option>
                </select>
                <select
                  aria-label="Device frame"
                  value={clip.appearance?.frame || "none"}
                  onChange={(e) =>
                    patch({
                      appearance: {
                        ...clip.appearance,
                        frame: e.target.value as any,
                      },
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
                      {v === "none"
                        ? "No frame"
                        : v === "macbook"
                          ? "MacBook"
                          : v === "iphone"
                            ? "iPhone"
                            : v === "ipad"
                              ? "iPad"
                              : v[0].toUpperCase() + v.slice(1)}
                    </option>
                  ))}
                </select>
              </>
            )}
            {clip.crop && (
              <button onClick={() => patch({ crop: fullRect() })}>
                Reset crop
              </button>
            )}
          </div>
          {!cropping &&
            ["nw", "ne", "sw", "se"].map((h) => (
              <button
                key={h}
                aria-label={"Resize " + h}
                className={"resize-handle " + h}
                onMouseDown={(e) => start(e, h)}
              />
            ))}
        </>
      )}
    </div>
  );
}
const presets = [
  {
    name: "Window + bubble",
    screen: { x: 0.06, y: 0.07, width: 0.88, height: 0.86 },
    camera: { x: 0.73, y: 0.66, width: 0.23, height: 0.3 },
    screenAppearance: { shape: "rounded", frame: "window" },
    cameraAppearance: { shape: "circle", frame: "none" },
  },
  {
    name: "Window + presenter",
    screen: { x: 0.04, y: 0.1, width: 0.65, height: 0.8 },
    camera: { x: 0.73, y: 0.25, width: 0.23, height: 0.5 },
    screenAppearance: { shape: "rounded", frame: "window" },
    cameraAppearance: { shape: "rounded", frame: "none" },
  },
  {
    name: "Focus screen",
    screen: { x: 0.1, y: 0.12, width: 0.8, height: 0.76 },
    camera: { x: 0.8, y: 0.73, width: 0.16, height: 0.22 },
    screenAppearance: { shape: "rounded", frame: "none" },
    cameraAppearance: { shape: "circle", frame: "none" },
  },
  {
    name: "Presenter",
    screen: { x: 0.65, y: 0.65, width: 0.32, height: 0.31 },
    camera: { x: 0, y: 0, width: 1, height: 1 },
  },
  {
    name: "Presentation",
    screen: { x: 0.04, y: 0.05, width: 0.92, height: 0.9 },
    camera: { x: 0.78, y: 0.69, width: 0.18, height: 0.26 },
  },
  {
    name: "Camera above",
    screen: { x: 0.04, y: 0.42, width: 0.92, height: 0.54 },
    camera: { x: 0.25, y: 0.04, width: 0.5, height: 0.34 },
  },
  {
    name: "Portrait split",
    screen: { x: 0.04, y: 0.04, width: 0.92, height: 0.48 },
    camera: { x: 0.04, y: 0.56, width: 0.92, height: 0.4 },
  },
  {
    name: "Wide inset",
    screen: { x: 0.08, y: 0.12, width: 0.84, height: 0.76 },
    camera: { x: 0.74, y: 0.67, width: 0.22, height: 0.29 },
  },
  {
    name: "Full screen",
    screen: { x: 0, y: 0, width: 1, height: 1 },
    camera: { x: 0.73, y: 0.66, width: 0.24, height: 0.3 },
  },
  {
    name: "Inset screen",
    screen: { x: 0.05, y: 0.06, width: 0.9, height: 0.88 },
    camera: { x: 0.74, y: 0.66, width: 0.22, height: 0.28 },
  },
  {
    name: "Camera right",
    screen: { x: 0.04, y: 0.07, width: 0.65, height: 0.86 },
    camera: { x: 0.72, y: 0.07, width: 0.24, height: 0.86 },
  },
  {
    name: "Camera left",
    screen: { x: 0.31, y: 0.07, width: 0.65, height: 0.86 },
    camera: { x: 0.04, y: 0.07, width: 0.24, height: 0.86 },
  },
  {
    name: "Split view",
    screen: { x: 0.03, y: 0.08, width: 0.46, height: 0.84 },
    camera: { x: 0.51, y: 0.08, width: 0.46, height: 0.84 },
  },
  {
    name: "Stacked",
    screen: { x: 0.05, y: 0.04, width: 0.9, height: 0.57 },
    camera: { x: 0.25, y: 0.65, width: 0.5, height: 0.31 },
  },
];
const frames = [
  ["none", "None"],
  ["window", "Window"],
  ["browser", "Browser"],
  ["macbook", "MacBook"],
  ["iphone", "iPhone"],
  ["ipad", "iPad"],
  ["android", "Android"],
] as const;
export function LayoutTools({
  project,
  edit,
  send,
  workspace,
  time,
  target,
  change,
}: {
  project: Project;
  edit: (c: Command) => unknown;
  send: (method: string, args?: any) => Promise<any>;
  workspace: string;
  time: number;
  target?: LayoutSegment;
  change: (value: Partial<LayoutSegment>) => unknown;
}) {
  const [custom, setCustom] = useState<any[]>([]),
    [name, setName] = useState("My layout"),
    [source, setSource] = useState<"screen" | "camera">("screen"),
    [installed, setInstalled] = useState<
      { id: string; name: string; download?: boolean }[]
    >([]),
    [family, setFamily] = useState("All"),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    void send("layouts").then((v) => setCustom(v || []));
    void send("wallpapers").then((v) => setInstalled(v || []));
  }, [workspace]);
  const at = target?.start ?? time,
    canvas = { ...evaluatedCanvas(project, at), ...target };
  const base = project.clips.find(
    (c) => c.trackId === (source === "screen" ? "video" : "camera"),
  );
  const evaluated = base ? evaluatedClip(project, base, at) : undefined;
  const current = target?.[source] || {
    rect: evaluated?.rect || fullRect(),
    crop: evaluated?.crop,
    fit: evaluated?.fit,
    appearance: evaluated?.appearance,
    visible: evaluated?.layoutVisible !== false,
  };
  const appearance = current.appearance || {};
  const sourceChange = (value: any) =>
    change({ [source]: { ...current, ...value } });
  const appearanceChange = (value: any) =>
    sourceChange({ appearance: { ...appearance, ...value } });
  const background = (value: any) =>
    change({ wallpaperId: null, backgroundAssetId: null, ...value });
  async function image(wallpaperId?: string) {
    setLoading(true);
    try {
      const v = await send("importBackground", { wallpaperId });
      if (v?.assetId) await background({ backgroundAssetId: v.assetId });
    } finally {
      setLoading(false);
    }
  }
  async function apply(l: any) {
    const src = (k: string) =>
      l[k]?.rect
        ? l[k]
        : {
            rect: l[k],
            appearance: l[k + "Appearance"] || {
              shape: "rectangle",
              frame: "none",
            },
            visible: l[k + "Visible"] !== false,
          };
    const imported = l.backgroundFile
      ? await send("layoutBackground", { name: l.name })
      : null;
    void change({
      name: l.name,
      ...(imported?.assetId
        ? { backgroundAssetId: imported.assetId, wallpaperId: null }
        : {}),
      screen: src("screen"),
      camera: src("camera"),
      ...(l.wallpaperId
        ? { wallpaperId: l.wallpaperId, backgroundAssetId: null }
        : {}),
      ...(l.background
        ? { background: l.background, backdrop: l.backdrop || "solid" }
        : {}),
    });
  }
  return (
    <div className="layout-tools">
      <p className="layout-scope">
        {target
          ? `${target.name || "Layout"} · ${(target.start / 1e6).toFixed(1)}–${((target.start + target.duration) / 1e6).toFixed(1)}s`
          : "Choose a layout to create a timeline section."}
      </p>
      <details open>
        <summary>Arrangement</summary>
        <div className="layout-grid">
          {[...presets, ...custom].map((l: any, i) => (
            <button key={i} onClick={() => apply(l)}>
              <span
                className="layout-mini"
                style={{ background: l.background || "#343437" }}
              >
                {["screen", "camera"].map((k) => {
                  const r = l[k]?.rect || l[k],
                    ap = l[k]?.appearance || l[k + "Appearance"];
                  return (
                    r &&
                    l[k]?.visible !== false && (
                      <i
                        key={k}
                        className={k}
                        style={{
                          left: r.x * 100 + "%",
                          top: r.y * 100 + "%",
                          width: r.width * 100 + "%",
                          height: r.height * 100 + "%",
                          borderRadius:
                            ap?.shape === "circle"
                              ? "50%"
                              : ap?.shape === "rounded"
                                ? 6
                                : 1,
                          clipPath:
                            ap?.shape === "circle"
                              ? "circle(closest-side at 50% 50%)"
                              : undefined,
                          boxShadow:
                            ap?.frame && ap.frame !== "none"
                              ? "0 0 0 2px #a0a0a8"
                              : undefined,
                        }}
                      />
                    )
                  );
                })}
              </span>
              {l.name}
            </button>
          ))}
        </div>
        <div className="save-layout">
          <input
            aria-label="Layout name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            onClick={async () => {
              const screen = target?.screen || {
                  rect:
                    project.clips.find((c) => c.trackId === "video")?.rect ||
                    fullRect(),
                },
                camera = target?.camera || {
                  rect:
                    project.clips.find((c) => c.trackId === "camera")?.rect ||
                    fullRect(),
                };
              const v = await send("saveLayout", {
                name,
                layout: {
                  screen,
                  camera,
                  background: canvas.background,
                  backdrop: canvas.backdrop,
                  wallpaperId: canvas.wallpaperId,
                  backgroundAssetId: canvas.backgroundAssetId,
                },
              });
              if (v) setCustom(v);
            }}
          >
            Save
          </button>
        </div>
      </details>
      <details open>
        <summary>Shape & frame</summary>
        <div className="source-toggle">
          {(["screen", "camera"] as const).map((k) => (
            <button
              className={source === k ? "active" : ""}
              key={k}
              onClick={() => setSource(k)}
            >
              {k === "screen" ? "Screen" : "Camera"}
            </button>
          ))}
        </div>
        <label className="form-label">
          Visible
          <input
            type="checkbox"
            checked={("visible" in current ? current.visible : true) !== false}
            onChange={(e) => sourceChange({ visible: e.target.checked })}
          />
        </label>
        <div className="shape-options">
          {(["rectangle", "rounded", "circle"] as const).map((shape) => (
            <button
              key={shape}
              className={
                (appearance.shape || "rectangle") === shape ? "active" : ""
              }
              onClick={() => appearanceChange({ shape })}
            >
              <i
                style={{
                  borderRadius:
                    shape === "circle" ? "50%" : shape === "rounded" ? 7 : 0,
                }}
              />
              {shape[0].toUpperCase() + shape.slice(1)}
            </button>
          ))}
        </div>
        <div className="frame-options">
          {frames.map(([frame, label]) => (
            <button
              className={(appearance.frame || "none") === frame ? "active" : ""}
              key={frame}
              onClick={() =>
                appearanceChange({
                  frame,
                  shape: frame === "none" ? appearance.shape : "rounded",
                })
              }
            >
              <span>
                <img
                  alt=""
                  style={{ maxWidth: 58, maxHeight: 42 }}
                  src={
                    "data:image/svg+xml," +
                    encodeURIComponent(
                      frameSVG(
                        {
                          ...(base || { rect: fullRect() }),
                          appearance: { frame, shape: "rounded" },
                        } as any,
                        120,
                        frame === "iphone" || frame === "android" ? 160 : 80,
                      ),
                    )
                  }
                />
              </span>
              {label}
            </button>
          ))}
        </div>
        {[
          ["padding", "Padding", 0.2],
          ["shadow", "Shadow", 1],
          ["cornerRadius", "Corners", 0.5],
        ].map(([key, label, max]) => (
          <label className="form-label" key={key}>
            {label}
            <input
              aria-label={String(label)}
              type="range"
              min="0"
              max={max}
              step="0.01"
              value={
                (appearance as any)[key] ??
                (key === "cornerRadius"
                  ? frameGeometry({ appearance } as Clip, 100, 100).radius / 100
                  : 0)
              }
              onChange={(e) =>
                appearanceChange({ [key]: Number(e.target.value) })
              }
            />
          </label>
        ))}
      </details>
      <details open>
        <summary>Background</summary>
        <div className="theme-grid">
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
              aria-label={color + " background"}
              onClick={() =>
                background({ background: color, backdrop: "solid" })
              }
              style={{ background: color }}
            />
          ))}
          <input
            aria-label="Custom background color"
            type="color"
            value={canvas.background}
            onChange={(e) =>
              background({ background: e.target.value, backdrop: "solid" })
            }
          />
        </div>
        <div className="backdrop-grid">
          {(Object.keys(backdropColors) as (keyof typeof backdropColors)[]).map(
            (mode) => (
              <button
                key={mode}
                style={{
                  background: backdropStyle({
                    ...project.canvas,
                    backdrop: mode,
                  }),
                }}
                onClick={() => background({ backdrop: mode })}
              >
                {mode[0].toUpperCase() + mode.slice(1)}
              </button>
            ),
          )}
        </div>
        <div className="wallpaper-heading">
          <span>Desktop collection</span>
          <select
            aria-label="Wallpaper family"
            value={family}
            onChange={(e) => setFamily(e.target.value)}
          >
            {["All", ...new Set(WALLPAPERS.map((w) => w.family))].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        <div className="wallpaper-grid">
          {WALLPAPERS.filter(
            (w) => family === "All" || w.family === family,
          ).map((w) => (
            <button
              key={w.id}
              className={canvas.wallpaperId === w.id ? "active" : ""}
              onClick={() => background({ wallpaperId: w.id })}
            >
              <img alt="" src={wallpaperDataURL(w.id)} />
              <span>{w.name}</span>
            </button>
          ))}
        </div>
        <details>
          <summary>Apple wallpaper library · {installed.length}</summary>
          <div className="wallpaper-grid">
            {installed.map((w) => (
              <button
                key={w.id}
                disabled={loading}
                title={
                  w.download
                    ? "Download from Apple and copy into this project"
                    : "Copy installed wallpaper into this project"
                }
                onClick={() => void image(w.id)}
              >
                <img
                  alt=""
                  loading="lazy"
                  onError={(e) => {
                    e.currentTarget.style.opacity = "0";
                  }}
                  src={"nami-media://wallpaper/" + w.id}
                />
                <span>
                  {w.name}
                  {w.download ? " ↓" : ""}
                </span>
              </button>
            ))}
          </div>
        </details>
        <button
          className="background-import"
          disabled={loading}
          onClick={() => void image()}
        >
          {loading ? "Preparing wallpaper…" : "Choose background image…"}
        </button>
      </details>
    </div>
  );
}
