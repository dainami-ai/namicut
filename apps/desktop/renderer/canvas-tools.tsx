import { punchScale } from "../../../packages/project-core/punch";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Clip,
  Project,
  Rect,
  fullRect,
} from "../../../packages/project-core/index";
import {
  frameHeightPx,
  frameGeometry,
  frameSVG,
  isFullBleedBox,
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
  warm = false,
  select,
  patch,
  children,
  time = clip.start + clip.duration,
  layoutControlled = false,
  snaps,
}: {
  clip: Clip;
  asset?: Project["assets"][number];
  canvas: Project["canvas"];
  selected: boolean;
  disabled: boolean;
  hidden?: boolean;
  /** Kept loaded but unseen. "paint": also drawn at a near-zero opacity, so the browser rasters and decodes
   * its pictures before it shows (a layer at opacity 0 is never drawn). */
  warm?: boolean | "paint";
  select: () => void;
  patch: (v: Partial<Clip>) => void;
  children: React.ReactNode;
  time?: number;
  /** Placed by a computed layout: only the camera bubble moves (snapping to `snaps`). */
  layoutControlled?: boolean;
  /** Snap spots (bubble centres, 0..1 of the canvas) shown while dragging. */
  snaps?: { x: number; y: number }[];
}) {
  const ref = useRef<HTMLDivElement>(null),
    cleanup = useRef<(() => void) | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null),
    [cropping, setCropping] = useState(false),
    [cropDraft, setCropDraft] = useState<Rect | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  // The on-video bar (Crop · Shape · Frame) needs room. When the clip is too narrow on screen to fit it,
  // show one ✎ button that opens the same tools as a menu that always fits in the window.
  const toolbar = useRef<HTMLDivElement>(null),
    menuRef = useRef<HTMLDivElement>(null),
    fullWidth = useRef(0);
  const [compact, setCompact] = useState(false),
    [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const showTools = selected && !disabled;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!showTools || !box) return;
    const fit = () => {
      if (toolbar.current) fullWidth.current = toolbar.current.scrollWidth;
      const b = box.getBoundingClientRect(),
        area = (box.parentElement || box).getBoundingClientRect();
      const room = Math.min(b.right, area.right) - Math.max(b.left, area.left) - 8;
      setCompact(fullWidth.current > room);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    if (box.parentElement) watch.observe(box.parentElement);
    return () => watch.disconnect();
  }, [showTools, compact, !!clip.crop, cropping]);
  useEffect(() => {
    if (!showTools || !compact) setMenu(null);
  }, [showTools, compact]);
  useLayoutEffect(() => {
    // Keep the menu inside the window: shift left, or open above the button when there's no room below.
    const m = menuRef.current;
    if (!m || !menu) return;
    const r = m.getBoundingClientRect();
    const x = Math.max(8, Math.min(menu.x, innerWidth - r.width - 8));
    const y = r.bottom > innerHeight - 8 ? Math.max(8, menu.y - r.height - 44) : menu.y;
    if (x !== menu.x || y !== menu.y) setMenu({ x, y });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !(t as HTMLElement).closest?.(".object-edit-button")) setMenu(null);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(null); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", close); window.removeEventListener("keydown", key); };
  }, [!!menu]);
  useEffect(() => {
    if (!selected) setCropping(false);
  }, [selected]);
  // Layout › Crop screen / Crop camera start this same on-video crop.
  useEffect(() => {
    const start = (e: Event) => { if ((e as CustomEvent).detail === clip.id) setCropping(true); };
    window.addEventListener("namicut:crop", start);
    return () => window.removeEventListener("namicut:crop", start);
  }, [clip.id]);
  const layoutOpacity = (clip as Clip & { layoutOpacity?: number }).layoutOpacity ?? 1;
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
    if (layoutControlled && !snaps && !cropping) {
      select();
      return;
    }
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
  const toolItems = (inMenu: boolean) => (
    <>
            {asset?.kind !== "audio" && (
              <button onClick={() => { setCropping((v) => !v); setMenu(null); }}>
                {cropping ? "Drag to crop · Cancel" : "Crop"}
              </button>
            )}
            {asset?.kind !== "audio" && !layoutControlled && (
              <>
                <label className="object-tool-field">
                {inMenu && <span>Shape</span>}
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
                </label>
                <label className="object-tool-field">
                {inMenu && <span>Frame</span>}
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
                </label>
              </>
            )}
            {clip.crop && (
              <button onClick={() => { patch({ crop: fullRect() }); setMenu(null); }}>
                Reset crop
              </button>
            )}
    </>
  );
  const fullBleed = !draft && !cropping && isFullBleedBox(rect, clip, geometry.radius);
  return (
    <div
      ref={ref}
      aria-hidden={hidden || undefined}
      className={
        "canvas-object " + (selected && !disabled ? "selected-object" : "")
      }
      style={{
        left: fullBleed ? "-1px" : rect.x * 100 + "%",
        top: fullBleed ? "-1px" : rect.y * 100 + "%",
        width: fullBleed ? "calc(100% + 2px)" : rect.width * 100 + "%",
        height: fullBleed ? "calc(100% + 2px)" : rect.height * 100 + "%",
        pointerEvents: hidden || asset?.kind === "audio" ? "none" : undefined,
        ...transitionStyle(clip, time),
        ...(layoutOpacity < 1 ? { opacity: layoutOpacity * (transitionStyle(clip, time).opacity ?? 1) } : {}),
        visibility: hidden && !warm ? "hidden" : undefined,
        ...(warm ? { opacity: warm === "paint" ? 0.002 : 0 } : {}),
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
          <div style={imageStyle}><div style={{width:"100%",height:"100%",transform:`scale(${punchScale(clip,time)})`,transformOrigin:`${(clip.punch?.originX ?? .5)*100}% ${(clip.punch?.originY ?? .5)*100}%`}}>{children}</div></div>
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
          {compact ? (
            <button
              className={"object-edit-button" + (menu ? " on" : "")}
              aria-label="Edit this clip"
              title={layoutControlled ? "Crop" : "Crop, shape and frame"}
              aria-expanded={!!menu}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                if (menu) return setMenu(null);
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 6 });
              }}
            >
              ✎
            </button>
          ) : (
            <div
              ref={toolbar}
              className="object-toolbar"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {toolItems(false)}
            </div>
          )}
          {compact && menu && createPortal(
            <div
              ref={menuRef}
              className="object-edit-menu"
              role="menu"
              style={{ left: menu.x, top: menu.y }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              {toolItems(true)}
            </div>,
            document.body,
          )}
          {draft && snaps?.map((s, i) => (
            <i key={i} className="snap-spot" style={{
              left: ((s.x - rect.x) / rect.width) * 100 + "%",
              top: ((s.y - rect.y) / rect.height) * 100 + "%",
            }} />
          ))}
          {!cropping && (!layoutControlled || snaps) &&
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
