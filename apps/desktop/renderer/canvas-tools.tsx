import React, { useEffect, useRef, useState } from "react";
import {
  Clip,
  Project,
  Rect,
  Command,
  fullRect,
} from "../../../packages/project-core/index";
import {
  backdropColors,
  backdropStyle,
  frameHeightPx,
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
    chromeHeight = cropping ? 0 : frameHeightPx(clip, rw, rh),
    contentHeight = rh - chromeHeight,
    scale = (clip.fit === "cover" ? Math.max : Math.min)(
      rw / (aw * crop.width),
      contentHeight / (ah * crop.height),
    );
  const imageStyle: React.CSSProperties = {
    position: "absolute",
    width: ((aw * scale) / rw) * 100 + "%",
    height: ((ah * scale) / contentHeight) * 100 + "%",
    left:
      (((rw - aw * crop.width * scale) / 2 - aw * crop.x * scale) / rw) * 100 +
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
        {chromeHeight > 0 && (
          <div
            className="window-chrome"
            style={{ height: (chromeHeight / rh) * 100 + "%" }}
          >
            {["#e87b70", "#d9bb73", "#81b38a"].map((color, i) => (
              <i
                key={color}
                style={{
                  background: color,
                  left:
                    ((chromeHeight * 0.5 + i * chromeHeight * 0.65) / rw) *
                      100 +
                    "%",
                  width: ((chromeHeight * 0.4) / rw) * 100 + "%",
                  height: "40%",
                }}
              />
            ))}
          </div>
        )}
        <div
          className="object-content"
          style={{ top: (chromeHeight / rh) * 100 + "%" }}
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
                <button
                  aria-pressed={clip.appearance?.frame === "window"}
                  onClick={() =>
                    patch({
                      appearance: {
                        ...clip.appearance,
                        frame:
                          clip.appearance?.frame === "window"
                            ? "none"
                            : "window",
                        shape:
                          clip.appearance?.shape === "circle"
                            ? "rounded"
                            : clip.appearance?.shape,
                      },
                    })
                  }
                >
                  Window frame
                </button>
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
  {name:"Window + bubble",screen:{x:.06,y:.07,width:.88,height:.86},camera:{x:.73,y:.66,width:.23,height:.3},screenAppearance:{shape:"rounded",frame:"window"},cameraAppearance:{shape:"circle",frame:"none"}},
  {name:"Window + presenter",screen:{x:.04,y:.1,width:.65,height:.8},camera:{x:.73,y:.25,width:.23,height:.5},screenAppearance:{shape:"rounded",frame:"window"},cameraAppearance:{shape:"rounded",frame:"none"}},
  {name:"Focus screen",screen:{x:.1,y:.12,width:.8,height:.76},camera:{x:.8,y:.73,width:.16,height:.22},screenAppearance:{shape:"rounded",frame:"none"},cameraAppearance:{shape:"circle",frame:"none"}},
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
export function LayoutTools({
  project,
  edit,
  send,
  workspace,
}: {
  project: Project;
  edit: (c: Command) => unknown;
  send: (method: string, args?: any) => Promise<any>;
  workspace: string;
}) {
  const [custom, setCustom] = useState<any[]>([]),
    [name, setName] = useState("My layout");
  useEffect(() => {
    void send("layouts").then((v) => setCustom(v || []));
  }, [workspace]);
  return (
    <>
      <div className="theme-grid">
        {[
          ["Charcoal", "#202020"],
          ["Warm paper", "#e8e0d4"],
          ["Coral", "#d9635b"],
          ["Sand", "#bba68b"],
          ["Forest", "#31473e"],
          ["Plum", "#493547"],
          ["Slate", "#565b61"],
          ["Black", "#090909"],
        ].map(([name, color]) => (
          <button
            key={color}
            title={name}
            aria-label={name + " background"}
            onClick={() =>
              edit({
                type: "canvas",
                value: { background: color, backdrop: "solid" },
              })
            }
            style={{ background: color }}
            className={
              project.canvas.background === color &&
              (!project.canvas.backdrop || project.canvas.backdrop === "solid")
                ? "chosen-theme"
                : ""
            }
          />
        ))}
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
              className={project.canvas.backdrop === mode ? "chosen-theme" : ""}
              onClick={() =>
                edit({ type: "canvas", value: { backdrop: mode } })
              }
            >
              {mode[0].toUpperCase() + mode.slice(1)}
            </button>
          ),
        )}
      </div>
      <div className="layout-grid">
        {[...presets, ...custom].map((l, i) => (
          <button
            key={i}
            onClick={() =>
              edit({
                type: "layout",
                screen: l.screen,
                camera: l.camera,
                background: l.background,
                backdrop:l.backdrop,
                screenAppearance:l.screenAppearance,
                cameraAppearance:l.cameraAppearance,
              })
            }
          >
            <span
              className="layout-mini"
              style={{
                background: l.background || backdropStyle(project.canvas),
              }}
            >
              {["screen", "camera"].map((k) => (
                <i
                  key={k}
                  className={k}
                  style={{
                    left: l[k].x * 100 + "%",
                    top: l[k].y * 100 + "%",
                    width: l[k].width * 100 + "%",
                    height: l[k].height * 100 + "%",
                  }}
                />
              ))}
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
            const v = await send("saveLayout", { name });
            if (v) setCustom(v);
          }}
        >
          Save layout
        </button>
      </div>
    </>
  );
}
