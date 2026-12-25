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
  PADDING_RANGE,
  DEFAULT_PADDING,
  paddingOf,
  type LayoutFrame,
  type LayoutKind,
} from "../../../packages/project-core/layout-kinds";
import { BackgroundPicker, type WallpaperDraft, type BackgroundValue } from "./background-picker";
import { backdropStyle } from "../../../packages/project-core/visuals";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";
import { Panel, Section, ChoiceRow, FieldRow, NumberRow } from "./panel-controls";
import { units } from "./panel-values";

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
/** Stable icons for Record, independent of the selected wallpaper, padding and source state. */
function RecordingIcon({kind,portrait}:{kind:LayoutKind;portrait:boolean}) {
  return <svg width="24" height="20" viewBox="0 0 24 20" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="1.5" y="2.5" width="21" height="15" rx="3"/>
    {kind==="screen" && <path d="M9 6.5l1.6 7 1.4-3 3-1.3Z" fill="currentColor" stroke="none"/>}
    {kind==="bubble" && <rect x="14" y="10" width="6" height="5" rx="1.5" fill="currentColor" stroke="none"/>}
    {kind==="side" && <path d={portrait?"M2 10h20":"M14 3v14"}/>}
    {kind==="camera" && <><circle cx="12" cy="8" r="2.4"/><path d="M7 16c.2-5 9.8-5 10 0"/></>}
  </svg>;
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
  onCrop,
  template = false,
}: {
  template?: boolean;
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
  /** Start the on-video crop for this clip (Crop screen / Crop camera). */
  onCrop?: (clipId: string) => void;
}) {
  const { width: W, height: H } = project.canvas,
    portrait = isPortrait(project.canvas),
    style = { ...project.layoutStyle, ...target?.recordingStyle },
    can = template ? {screen:true,camera:true,bubble:true,side:true} : availableKinds(project, start, end),
    aspects = {
      screen: can.screen ? clipAspect(project, layoutSourceClip(project, "screen", start, end)) ?? 16 / 9 : undefined,
      camera: can.camera ? clipAspect(project, layoutSourceClip(project, "camera", start, end)) ?? 16 / 9 : undefined,
    };
  const customLayout = !!target && !target.kind && !inheritsDefault(target);
  const automatic = !customLayout && !target?.kind && style.auto
    ? (can.bubble ? "bubble" : can.screen ? "screen" : can.camera ? "camera" : undefined)
    : undefined;
  const kind: LayoutKind | undefined = target?.kind || automatic;
  const options = target?.kind ? target : {};
  const frameOf = (k: LayoutKind, o: Partial<LayoutSegment> = {}) => computeLayout(k, o, style, W, H, aspects);
  const frame = kind ? frameOf(kind, options) : undefined;
  const defaultSplit = kind === "side" ? effectiveSplit(frameOf("side", { ...options, split: undefined }), portrait) : 0.5;
  const thumbBackground = template ? "" : thumbnailBackground(evaluatedCanvas(project, start));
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
  const styleChange = (value: Partial<NonNullable<Project["layoutStyle"]>>) => target?.recordingStyle && !value.cameraFocus
    ? change({ recordingStyle:{ ...target.recordingStyle, ...value } })
    : edit({ type: "layoutStyle", value });
  const position = (options as LayoutSegment).position || defaultBubble(portrait);
  const spots = bubbleSpots(portrait);
  const sameKind = (project.layouts || []).filter((l) => l.kind && l.kind === target?.kind).length;
  // Reset and Apply to all, on a chosen Screen + camera or Side by side section.
  const optionButtons = !template && target?.kind && (
    <div className="pc-btns fit layout-group-actions">
      <button disabled={target.position === undefined && target.cameraFirst === undefined && target.split === undefined}
        onClick={() => change({ position: undefined, cameraFirst: undefined, split: undefined })}>Reset</button>
      <button disabled={sameKind < 2} title={`Use this ${kind === "side" ? "side and split" : "position"} in every ${kindLabel(target.kind, portrait)} section`}
        onClick={() => edit({ type: "layoutApplyAll", id: target.id })}>Apply to all sections</button>
    </div>
  );
  return (
    <Panel title="Layout" chip={template ? undefined : `${tc(start)} – ${tc(end)}`} className="layout-panel kinds" disabled={busy}>
      {!template && <p className="pc-why">
        {customLayout
          ? `Custom layout${target.name ? " · " + target.name : ""}. Choosing a preset replaces this framing.`
          : target?.kind
            ? "What the viewer sees in this section."
            : automatic
              ? "Automatic: follows the sources here. Pick one to set this section."
              : "Pick a layout for this section."}
      </p>}
      <div className="kind-tiles pc-block" role="group" aria-label="Layout">
        {KIND_ORDER.map((k) => (
          <button key={k} className="kind-tile" aria-pressed={kind === k && (!!target?.kind || !!automatic)}
            disabled={!can[k]}
            title={can[k] ? kindLabel(k, portrait) : k === "camera" ? "No camera in this section" : k === "screen" ? "No screen in this section" : "Needs screen and camera in this section"}
            onClick={() => (target?.kind === k ? undefined : pick(k))}>
            {template ? <RecordingIcon kind={k} portrait={portrait}/> : <KindThumbnail project={project} frame={frameOf(k, kind === k ? options : {})} kind={k} background={thumbBackground} sources={sources} />}
            <span>{kindLabel(k, portrait)}</span>
          </button>
        ))}
      </div>
      {(!template || kind==="bubble") && !customLayout && <Section title="Camera" reason={!kind || kind === "screen" || !can.camera ? "No camera in this layout" : undefined}>
        {kind === "bubble" && (
          <>
            <div className="pc-row pc-spots">
              <span className="pc-l1"><span className="pc-label">Position</span></span>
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
            <ChoiceRow label="Shape" value={style.cameraShape || "rounded"} options={[["rounded", "Rounded"], ["circle", "Circle"]]}
              onPick={(cameraShape) => styleChange({ cameraShape })} />
            <NumberRow label="Size" value={style.cameraSize ?? 1} def={1} {...units.percent()} spec={{ min: SIZE_RANGE[0], max: SIZE_RANGE[1], step: 0.01 }}
              onCommit={(cameraSize) => styleChange({ cameraSize })}
              hint={template || target?.recordingStyle ? undefined : "Shape and size apply to every section. Drag the camera on the preview to move it."} />
          </>
        )}
        {cameraStill && kind && kind !== "screen" && (
          <div className="pc-row pc-face face-row">
            <span className="pc-l1"><span className="pc-label">Face</span><small>Click it to keep it in frame</small></span>
            <FacePicker still={cameraStill} focus={style.cameraFocus ?? DEFAULT_CAMERA_FOCUS} onPick={(cameraFocus) => styleChange({ cameraFocus })} />
          </div>
        )}
        {target?.kind === "bubble" && kind === "bubble" && optionButtons}
      </Section>}
      {!template && <Section title="Crop">
        <div className="pc-btns">
          <button disabled={!screenSource.clip || !onCrop} title={screenSource.clip ? "Drag on the video to crop the screen" : "No screen in this section"}
            onClick={() => screenSource.clip && onCrop?.(screenSource.clip.id)}>Crop screen</button>
          <button disabled={!cameraSource.clip || !onCrop} title={cameraSource.clip ? "Drag on the video to crop the camera" : "No camera in this section"}
            onClick={() => cameraSource.clip && onCrop?.(cameraSource.clip.id)}>Crop camera</button>
        </div>
      </Section>}
      {(!template || kind==="side") && <Section title={portrait ? "Stacked" : "Side by side"} reason={kind === "side" ? undefined : `Only for ${kindLabel("side", portrait)} sections.`}>
        <ChoiceRow label={portrait ? "Camera position" : "Camera side"} value={kind === "side" ? !!(options as LayoutSegment).cameraFirst : null}
          options={[true, false].map((first) => [first, portrait ? (first ? "Top" : "Bottom") : first ? "Left" : "Right"] as [boolean, string])}
          onPick={(first) => adjust({ cameraFirst: first || undefined })} />
        <NumberRow label="Split" value={kind === "side" ? (options as LayoutSegment).split ?? defaultSplit : defaultSplit} def={defaultSplit} {...units.percent()}
          spec={{ min: SPLIT_RANGE[0], max: SPLIT_RANGE[1], step: 0.01 }}
          onCommit={(split) => adjust({ split: Math.abs(split - defaultSplit) < 1e-9 ? undefined : split })} />
        {target?.kind === "side" && optionButtons}
      </Section>}
      {!template && !customLayout && <Section title="Transition in" reason={!target ? "Pick a layout for this section first." : target.start === 0 ? "First section: nothing to move from." : undefined}>
        <ChoiceRow value={target && target.start > 0 ? target.transitionIn || "glide" : null} options={[["glide", "Glide"], ["cut", "Cut"]]}
          onPick={(v) => change({ transitionIn: v === "glide" ? undefined : "cut" })} />
      </Section>}
      {!template && hasBackgroundOverride(target) && (
        <p className="pc-why">
          This section has its own background.{" "}
          <button className="link-button" onClick={() => resetBackground()}>Use the canvas background</button>
        </p>
      )}
      {!template && target && (
        <div className="pc-btns one layout-footer-actions">
          <button onClick={() => edit({ type: "layoutRemove", id: target.id })}>Remove section</button>
        </div>
      )}
    </Panel>
  );
}

const LANDSCAPE_SIZES = [1920, 2560];
export function CanvasPanel({
  project,
  time,
  send,
  edit,
  busy,
  onWallpaperDraft,
  onPaddingDraft,
}: {
  project: Project;
  time: number;
  send: (m: string, a?: any) => Promise<any>;
  edit: (c: Command) => Promise<any>;
  busy: boolean;
  onWallpaperDraft: (v: WallpaperDraft | null) => void;
  /** The padding being dragged (null when released), so the preview follows live. */
  onPaddingDraft?: (v: number | null) => void;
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
  // Landscape comes in two sizes; any other size (custom, fit screen) lights no Landscape tile.
  const landscapeSize = LANDSCAPE_SIZES.find((w) => value.width === w && value.height === (w * 9) / 16);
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
    <Panel title="Canvas" className="canvas-panel" disabled={busy}>
      <Section title="Video format" tag={`${value.width} × ${value.height} px`}>
      <div className="canvas-format-grid pc-block">
        {formats.map(([name, width, height]) => (
          <button
            key={name}
            aria-pressed={name === "Landscape" ? landscapeSize !== undefined : value.width === width && value.height === height}
            onClick={() => {
              setCustom(false);
              setFitScreen(false);
              void edit({ type: "canvas", value: { width, height } });
            }}
          >
            <span className="tile-icon" aria-hidden="true"><i
              style={{
                width: 16 * Math.min(1, width / height),
                height: 16 * Math.min(1, height / width),
              }}
            /></span>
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
          <span className="tile-icon" aria-hidden="true"><i style={{ width: 16, height: 10 }} /></span>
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
          <span className="tile-icon" aria-hidden="true"><i className="tile-custom" style={{ width: 16, height: 10 }} /></span>
          <span>Custom</span><small>Dimensions</small>
        </button>
      </div>
      {landscapeSize !== undefined && (
        <ChoiceRow className="canvas-landscape-size" value={landscapeSize} options={LANDSCAPE_SIZES.map((w) => [w, `${w} × ${(w * 9) / 16}`] as [number, string])}
          onPick={(width) => edit({ type: "canvas", value: { width, height: (width * 9) / 16 } })} />
      )}
      {fitScreen && sources.length > 1 && (
        <FieldRow label="Screen source">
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
        </FieldRow>
      )}
      {custom && (
        <div className="layout-bounds pc-block">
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
      </Section>
      <Section title="Padding">
        <NumberRow label="Padding" value={paddingOf(project.layoutStyle)} def={DEFAULT_PADDING} {...units.percent(1)}
          spec={{ min: PADDING_RANGE[0], max: PADDING_RANGE[1], step: 0.005 }} onDraft={onPaddingDraft}
          onCommit={(padding) => edit({ type: "layoutStyle", value: { padding } })}
          hint="0 = edge to edge. Corners and shadow fade in with the first 2 %." />
      </Section>
      <Section title="Background">
      <div className="pc-block">
      <BackgroundPicker
        key={project.id}
        projectId={project.id}
        revision={project.revision}
        onWallpaperDraft={onWallpaperDraft}
        scopeKey={project.id + ":canvas"}
        canvas={project.canvas}
        send={send}
        change={(value) => edit({ type: "canvas", value })}
        covered={covered}
      />
      </div>
      </Section>
      <Section title="Output">
        <FieldRow label="Frames per second">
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
        </FieldRow>
      </Section>
    </Panel>
  );
}
