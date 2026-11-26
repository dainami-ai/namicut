import { backgroundAsset } from "../../../packages/project-core/backgrounds";
import React, { useEffect, useRef, useState } from "react";
import {
  type Project,
  type LayoutSegment,
  type LayoutSource,
  type Command,
  type Clip,
  type Rect,
} from "../../../packages/project-core/index";
import { evaluatedCanvas } from "../../../packages/project-core/layouts";
import {
  resolvedLayoutSource,
  layoutSourceClip,
  hasBackgroundOverride,
  availableKinds,
} from "../../../packages/project-core/layout-presets";
import {
  bubbleSpots,
  clipAspect,
  computeLayout,
  defaultBubble,
  DEFAULT_CAMERA_FOCUS,
  placeClip,
  effectiveSplit,
  inheritsDefault,
  isPortrait,
  kindLabel,
  SIZE_RANGE,
  SPLIT_RANGE,
  type LayoutFrame,
  type LayoutKind,
} from "../../../packages/project-core/layout-kinds";
import { BackgroundPicker, type BackgroundValue } from "./background-picker";
import { backdropStyle } from "../../../packages/project-core/visuals";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";

const tc = (t: number) =>
  `${String(Math.floor(t / 60e6)).padStart(2, "0")}:${((t / 1e6) % 60).toFixed(1).padStart(4, "0")}`;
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
const KIND_ORDER: LayoutKind[] = ["screen", "bubble", "side", "camera"];
type Still = { image: CanvasImageSource; width: number; height: number };
const stills = new Map<string, Promise<Still>>();
/** One decoded frame of a source, shared by every tile that shows it. */
function sourceStill(asset: Project["assets"][number], time: number): Promise<Still> {
  const key = `${asset.id}@${time.toFixed(2)}`;
  let still = stills.get(key);
  if (!still) {
    const url = `nami-media://asset/${encodeURIComponent(asset.id)}`;
    still = new Promise<Still>((resolve, reject) => {
      if (asset.kind === "image") {
        const img = new Image();
        img.onload = () => resolve({ image: img, width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = reject;
        img.src = url;
        return;
      }
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "auto";
      v.onloadedmetadata = () => (v.currentTime = Math.min(time, Math.max(0, v.duration - 0.05)));
      v.onseeked = () => resolve({ image: v, width: v.videoWidth, height: v.videoHeight });
      v.onerror = reject;
      v.src = url;
    });
    still.catch(() => stills.delete(key));
    stills.set(key, still);
    if (stills.size > 12) stills.delete(stills.keys().next().value!);
  }
  return still;
}
export function useStill(asset: Project["assets"][number] | undefined, time: number) {
  const [still, setStill] = useState<Still | null>(null);
  useEffect(() => {
    let alive = true;
    setStill(null);
    if (asset && asset.kind !== "audio") void sourceStill(asset, time).then((v) => alive && setStill(v), () => {});
    return () => {
      alive = false;
    };
  }, [asset?.id, time]);
  return still;
}
/** Draws `crop` (0..1 of the source) of a still to fill a canvas of the given aspect. */
export function StillCanvas({ still, crop, aspect, className, style, width = 220 }: {
  still: Still | null; crop?: Rect; aspect: number; className?: string; style?: React.CSSProperties; width?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !still) return;
    const r = crop || { x: 0, y: 0, width: 1, height: 1 }, scale = window.devicePixelRatio || 1;
    c.width = Math.max(2, Math.round(width * scale));
    c.height = Math.max(2, Math.round((width / aspect) * scale));
    c.getContext("2d")!.drawImage(still.image, r.x * still.width, r.y * still.height, r.width * still.width, r.height * still.height, 0, 0, c.width, c.height);
  }, [still, crop?.x, crop?.y, crop?.width, crop?.height, aspect, width]);
  return <canvas ref={ref} className={className} style={style} />;
}
/** A real mini preview of a layout: the project's own frames and background, same geometry as the video. */
function KindThumbnail({ project, frame, kind, background, sources }: {
  project: Project; frame: LayoutFrame; kind: LayoutKind; background: string;
  sources: Record<"screen" | "camera", { clip?: Clip; still: Still | null }>;
}) {
  const { width: W, height: H } = project.canvas;
  const layer = (role: "screen" | "camera") => {
    const b = frame[role];
    if (b.o < 0.5 || (role === "camera" && kind === "screen") || (role === "screen" && kind === "camera")) return null;
    const style: React.CSSProperties = {
      left: (b.x / W) * 100 + "%", top: (b.y / H) * 100 + "%", width: (b.w / W) * 100 + "%", height: (b.h / H) * 100 + "%",
      borderRadius: `${(b.r / b.w) * 100}% / ${(b.r / b.h) * 100}%`,
    };
    const { clip, still } = sources[role];
    if (clip && still) {
      const placed = placeClip(project, clip, b, role);
      return <StillCanvas key={role} className={"tile-layer " + role} style={style} still={still} crop={placed.crop} aspect={b.w / b.h} width={Math.max(24, (b.w / W) * 220)} />;
    }
    return (
      <i key={role} className={"tile-layer placeholder " + role} style={style}>
        {role === "camera"
          ? <svg viewBox="0 0 30 34" aria-hidden="true"><circle cx="15" cy="11" r="7" /><path d="M2 34v-5c0-12 26-12 26 0v5Z" /></svg>
          : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 2 15 11-7 1-3 7Z" /></svg>}
      </i>
    );
  };
  return (
    <span className="kind-thumbnail" style={{ aspectRatio: W / H, background: `${background} center / cover no-repeat` }}>
      {layer("screen")}
      {layer("camera")}
    </span>
  );
}
/** Click the face in the camera picture; crops keep that point in frame. */
function FacePicker({ still, focus, onPick }: { still: Still | null; focus: { x: number; y: number }; onPick: (p: { x: number; y: number }) => unknown }) {
  if (!still) return null;
  const aspect = still.width / still.height;
  return (
    <button className="face-picker" aria-label="Camera face point" title="Click the face to keep it in frame"
      style={{ aspectRatio: aspect }}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const round = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
        void onPick({ x: round((e.clientX - r.left) / r.width), y: round((e.clientY - r.top) / r.height) });
      }}>
      <StillCanvas still={still} aspect={aspect} width={150} />
      <i style={{ left: focus.x * 100 + "%", top: focus.y * 100 + "%" }} />
    </button>
  );
}
/** A slider that previews while dragging and saves one undo step when released. */
export function CommitSlider({ label, value, min, max, step, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; onCommit: (v: number) => unknown;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const commit = () => {
    if (draft !== null && Math.abs(draft - value) > 1e-9) void onCommit(draft);
    setDraft(null);
  };
  return (
    <input aria-label={label} type="range" min={min} max={max} step={step} value={draft ?? value}
      onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
  );
}
export function LayoutPanel({
  project,
  target,
  start,
  end,
  edit,
  change,
  resetBackground,
  busy,
}: {
  project: Project;
  target?: LayoutSegment;
  start: number;
  end: number;
  workspace?: string;
  send?: (m: string, a?: any) => Promise<any>;
  edit: (c: Command) => Promise<any>;
  change: (
    v: Partial<LayoutSegment>,
    resetBackground?: boolean,
  ) => Promise<any>;
  resetBackground: () => Promise<any>;
  busy: boolean;
}) {
  const { width: W, height: H } = project.canvas,
    portrait = isPortrait(project.canvas),
    style = project.layoutStyle || {},
    can = availableKinds(project, start, end),
    aspects = {
      screen: can.screen ? clipAspect(project, layoutSourceClip(project, "screen", start, end)) ?? 16 / 9 : undefined,
      camera: can.camera ? clipAspect(project, layoutSourceClip(project, "camera", start, end)) ?? 16 / 9 : undefined,
    };
  const legacy = !!target && !target.kind && !inheritsDefault(target);
  const automatic = !legacy && !target?.kind && style.auto
    ? (can.bubble ? "bubble" : can.screen ? "screen" : can.camera ? "camera" : undefined)
    : undefined;
  const kind: LayoutKind | undefined = target?.kind || automatic;
  const options = target?.kind ? target : {};
  const frameOf = (k: LayoutKind, o: Partial<LayoutSegment> = {}) => computeLayout(k, o, style, W, H, aspects);
  const frame = kind ? frameOf(kind, options) : undefined;
  const thumbBackground = thumbnailBackground(evaluatedCanvas(project, start));
  // One still per source at the section start, shared by the tiles and the face picker.
  const sourceAt = (role: "screen" | "camera") => {
    const clip = layoutSourceClip(project, role, start, end);
    const at = clip ? clip.in + (Math.max(start, clip.start) - clip.start) * (clip.speed ?? 1) : 0;
    return { clip, asset: project.assets.find((a) => a.id === clip?.assetId), time: Math.round(at / 1e4) / 100 };
  };
  const screenSource = sourceAt("screen"), cameraSource = sourceAt("camera");
  const screenStill = useStill(screenSource.asset, screenSource.time),
    cameraStill = useStill(cameraSource.asset, cameraSource.time);
  const sources = {
    screen: { clip: screenSource.clip, still: screenStill },
    camera: { clip: cameraSource.clip, still: cameraStill },
  };
  // Picking a kind replaces a Custom section's rectangles and keeps nothing kind-specific.
  const pick = (k: LayoutKind) => change({
    kind: k, name: kindLabel(k, portrait), screen: undefined, camera: undefined,
    ...(k !== kind ? { position: undefined, cameraFirst: undefined, split: undefined } : {}),
  });
  // On a gap, adjusting the automatic layout creates a section for it.
  const adjust = (v: Partial<LayoutSegment>) => change(target?.kind ? v : { kind, name: kindLabel(kind!, portrait), ...v });
  const styleChange = (value: Partial<NonNullable<Project["layoutStyle"]>>) => edit({ type: "layoutStyle", value });
  const position = (options as LayoutSegment).position || defaultBubble(portrait);
  const spots = bubbleSpots(portrait);
  const sameKind = (project.layouts || []).filter((l) => l.kind && l.kind === target?.kind).length;
  return (
    <fieldset className="layout-panel kinds" disabled={busy}>
      <div className="layout-panel-heading">
        <h2>LAYOUT</h2>
        <span>
          {tc(start)} – {tc(end)}
        </span>
      </div>
      <p className="control-note">
        {legacy
          ? "Custom layout from an earlier version. Pick a layout to replace it."
          : target?.kind
            ? "What the viewer sees in this section."
            : automatic
              ? "Automatic: follows the sources here. Pick one to set this section."
              : "Pick a layout for this section."}
      </p>
      <div className="kind-tiles" role="group" aria-label="Layout">
        {KIND_ORDER.map((k) => (
          <button key={k} className="kind-tile" aria-pressed={kind === k && (!!target?.kind || !!automatic)}
            disabled={!can[k]}
            title={can[k] ? kindLabel(k, portrait) : k === "camera" ? "No camera in this section" : k === "screen" ? "No screen in this section" : "Needs screen and camera in this section"}
            onClick={() => (target?.kind === k ? undefined : pick(k))}>
            <KindThumbnail project={project} frame={frameOf(k, kind === k ? options : {})} kind={k} background={thumbBackground} sources={sources} />
            <span>{kindLabel(k, portrait)}</span>
          </button>
        ))}
      </div>
      {kind && frame && kind !== "screen" && (
        <section className="layout-group" aria-label="Camera">
          <h3>Camera</h3>
          {kind === "bubble" && (
            <>
              <div className="control-row">
                Position
                <div className={"bubble-spots" + (portrait ? " portrait" : "")} role="group" aria-label="Camera position">
                  {[0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => {
                    const spot = spots.find((s) => s.x === col / 2 && Math.round(s.y * 100) === Math.round([0, portrait ? 0.55 : 0.5, 1][row] * 100));
                    const label = ["Top", portrait ? "Under the screen" : "Middle", "Bottom"][row] + " " + ["left", "centre", "right"][col];
                    return spot ? (
                      <button key={label} aria-label={label} title={label}
                        aria-pressed={Math.abs(position.x - spot.x) < 0.01 && Math.abs(position.y - spot.y) < 0.01}
                        onClick={() => adjust({ position: spot })}><i /></button>
                    ) : <span key={label} />;
                  }))}
                </div>
              </div>
              <div className="control-row">
                Shape
                <div className="choice-tabs compact" role="group" aria-label="Camera shape">
                  {(["rounded", "circle"] as const).map((v) => (
                    <button key={v} aria-pressed={(style.cameraShape || "rounded") === v} onClick={() => styleChange({ cameraShape: v })}>
                      {v === "rounded" ? "Rounded" : "Circle"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="control-row">
                Size
                <CommitSlider label="Camera size" value={style.cameraSize ?? 1} min={SIZE_RANGE[0]} max={SIZE_RANGE[1]} step={0.02}
                  onCommit={(cameraSize) => styleChange({ cameraSize })} />
              </label>
              <p className="control-note">Shape and size apply to every section. Drag the camera on the preview to move it.</p>
            </>
          )}
          {kind === "side" && (
            <>
              <div className="control-row">
                Side
                <div className="choice-tabs compact" role="group" aria-label="Camera side">
                  {[true, false].map((first) => (
                    <button key={String(first)} aria-pressed={!!(options as LayoutSegment).cameraFirst === first}
                      onClick={() => adjust({ cameraFirst: first || undefined })}>
                      {portrait ? (first ? "Top" : "Bottom") : first ? "Left" : "Right"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="control-row">
                Split
                <CommitSlider label="Camera share" value={(options as LayoutSegment).split ?? effectiveSplit(frame, portrait)}
                  min={SPLIT_RANGE[0]} max={SPLIT_RANGE[1]} step={0.01} onCommit={(split) => adjust({ split })} />
              </label>
            </>
          )}
          {cameraStill && (
            <div className="control-row face-row">
              <span>Face<small>Click it to keep it in frame</small></span>
              <FacePicker still={cameraStill} focus={style.cameraFocus ?? DEFAULT_CAMERA_FOCUS} onPick={(cameraFocus) => styleChange({ cameraFocus })} />
            </div>
          )}
          {target?.kind && kind !== "camera" && (
            <div className="layout-group-actions">
              <button disabled={target.position === undefined && target.cameraFirst === undefined && target.split === undefined}
                onClick={() => change({ position: undefined, cameraFirst: undefined, split: undefined })}>Reset</button>
              <button disabled={sameKind < 2} title={`Use this ${kind === "side" ? "side and split" : "position"} in every ${kindLabel(kind, portrait)} section`}
                onClick={() => edit({ type: "layoutApplyAll", id: target.id })}>Apply to all sections</button>
            </div>
          )}
        </section>
      )}
      {target && target.start > 0 && (target.kind || !legacy) && (
        <section className="layout-group" aria-label="Transition in">
          <h3>Transition in</h3>
          <div className="control-row">
            Move
            <div className="choice-tabs compact" role="group" aria-label="Transition in">
              {(["glide", "cut"] as const).map((v) => (
                <button key={v} aria-pressed={(target.transitionIn || "glide") === v}
                  onClick={() => change({ transitionIn: v === "glide" ? undefined : "cut" })}>
                  {v === "glide" ? "Glide" : "Cut"}
                </button>
              ))}
            </div>
          </div>
        </section>
      )}
      {hasBackgroundOverride(target) && (
        <p className="control-note">
          This section has its own background from an earlier version.{" "}
          <button className="link-button" onClick={() => resetBackground()}>Use the canvas background</button>
        </p>
      )}
      <p className="control-note layout-canvas-note">Background and padding live in Canvas and apply to every section.</p>
      {target && (
        <div className="layout-footer-actions">
          <button onClick={() => edit({ type: "layoutRemove", id: target.id })}>Remove section</button>
        </div>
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
      <div className="control-row canvas-padding">
        Padding
        <div className="choice-tabs compact" role="group" aria-label="Padding">
          {[true, false].map((padded) => (
            <button key={String(padded)} aria-pressed={(project.layoutStyle?.padded !== false) === padded}
              onClick={() => edit({ type: "layoutStyle", value: { padded } })}>
              {padded ? "Padded" : "Edge to edge"}
            </button>
          ))}
        </div>
      </div>
      <p className="control-note">Space, rounded corners and a soft shadow around the screen and camera, in every section.</p>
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
