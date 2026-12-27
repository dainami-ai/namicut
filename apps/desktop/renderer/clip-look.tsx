import React, { useEffect, useRef, useState } from "react";
import type { Clip, Command, Project, Rect } from "../../../packages/project-core/index";
import { customParams } from "../../../packages/project-core/custom-effect";
import { EFFECTS, isBuiltIn, MASKABLE, type ClipEffect } from "../../../packages/project-core/effects";
import { MAX_PATH_POINTS, type Mask, type MaskShape } from "../../../packages/project-core/masks";
import { BACKGROUND_BLUR, backdropOf, backgroundOf, cutoutOf, type BackgroundStyle } from "../../../packages/project-core/looks";
import type { CutoutJob } from "../../../packages/project-core/cutout";
import { effectLabel } from "./effects-lane";
import { NumberRow, Section, ToggleRow } from "./panel-controls";
import "./clip-look.css";
import { onApp } from "./app-events";

type Edit = (command: Command) => Promise<unknown>;
const percent = { show: (v: number) => `${Math.round(v * 100)}%`, spec: { min: 0, max: 0.5, step: 0.01 } };

const TILE_ICONS: Record<BackgroundStyle, React.ReactNode> = {
  none: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="8" /><path d="M6.5 17.5l11-11" /></svg>,
  blur: <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="6" r="1.6" /><circle cx="12" cy="6" r="2" /><circle cx="18" cy="6" r="1.6" /><circle cx="6" cy="12" r="2" /><circle cx="12" cy="12" r="2.6" /><circle cx="18" cy="12" r="2" /><circle cx="6" cy="18" r="1.6" /><circle cx="12" cy="18" r="2" /><circle cx="18" cy="18" r="1.6" /></svg>,
  replace: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /></svg>,
  remove: <svg width="18" height="18" viewBox="0 0 24 24"><g fill="currentColor" opacity=".45"><rect x="3" y="3" width="6" height="6" /><rect x="15" y="3" width="6" height="6" /><rect x="9" y="9" width="6" height="6" /><rect x="3" y="15" width="6" height="6" /><rect x="15" y="15" width="6" height="6" /></g><rect x="3" y="3" width="18" height="18" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /></svg>,
};
const TILE_NAMES: Record<BackgroundStyle, string> = { none: "None", blur: "Blur", replace: "Replace", remove: "Remove" };
const SHAPE_NAMES: Record<MaskShape["shape"], string> = { rect: "Rectangle", rounded: "Rounded", circle: "Circle", path: "Freehand" };
const AREA: Omit<Mask, "id"> = { mode: "keep", softness: 0.02, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.2, y: 0.2, width: 0.6, height: 0.6 }, radius: 0.1 } };

/** Waits for the cut-out of `assetId`: starts the job (or reads the cached file) and resolves with its asset id. */
function cutoutReady(assetId: string, fast = false): Promise<string> {
  return new Promise((resolve, reject) => {
    let stop = () => {};
    const settle = (job?: CutoutJob) => {
      if (job?.state === "ready" && job.resultId) { stop(); resolve(job.resultId); }
      else if (job?.state === "failed") { stop(); reject(new Error(job.error || "Cut-out failed")); }
    };
    stop = onApp((e: any) => {
      if (e?.type === "cutouts") settle((e.jobs as CutoutJob[]).find((j) => j.assetId === assetId));
    });
    window.nami.call("cutout", { assetId, fast }).then((r: { job: CutoutJob }) => settle(r.job), (e: unknown) => { stop(); reject(e); });
  });
}

/** Design page of a picture clip: Background tiles, Masks, Effects ("Only here") and saved looks. */
export function ClipLook({ project, clip, edit, focus, setFocus }: {
  project: Project; clip: Clip; edit: Edit; focus: string | null; setFocus: (maskId: string | null) => void;
}) {
  const tile = backgroundOf(project, clip);
  const [pending, setPending] = useState<BackgroundStyle | null>(null);
  const [replacing, setReplacing] = useState(false);
  useEffect(() => { setPending(null); setReplacing(false); }, [clip.id]);
  const [fast, setFast] = useState(() => {
    const cached = cutoutOf(project, clip.assetId, true);
    return !!cached && [...(clip.masks ?? []), ...(clip.effects ?? []).flatMap(e => e.masks ?? [])]
      .some(m => m.source.kind === "file" && m.source.assetId === cached.id);
  });
  const [error, setError] = useState("");
  const cut = cutoutOf(project, clip.assetId, fast);
  const backdrop = tile === "replace" ? backdropOf(project, clip) : undefined;
  const pictures = project.assets.filter((a) => (a.kind === "image" || a.kind === "video") && a.id !== clip.assetId && !a.path?.startsWith("media/cut-outs/"));

  const pick = async (style: BackgroundStyle, mediaId?: string) => {
    if (style === "replace" && !mediaId) { setReplacing(true); return; }
    setReplacing(false);
    setError("");
    let cutoutId = cut?.id;
    if (style !== "none" && !cutoutId) {
      setPending(style);
      try { cutoutId = await cutoutReady(clip.assetId!, fast); } catch (err) { setError(String(err)); setPending(null); return; }
      setPending(null);
    }
    await edit({ type: "background", clipId: clip.id, style, mediaId, ...(cutoutId && style !== "none" ? { cutoutId } : {}) });
  };
  const blur = tile === "blur" ? clip.effects!.find((e) => e.type === "blur")! : undefined;
  const shown = pending ?? (replacing ? "replace" : tile);

  const effects = !!clip.effects?.length && (
    <Section title="Effects">
      {clip.effects.map((e) => <EffectRow backgroundBlur={e.id === blur?.id} key={e.id} project={project} effect={e} edit={edit} focus={focus} setFocus={setFocus} />)}
    </Section>
  );
  if (clip.adjust) return effects;
  return <>
    <Section title="Background">
      <div className="bg-tiles" role="group" aria-label="Background">
        {(["none", "blur", "replace", "remove"] as const).map((s) => (
          <button key={s} type="button" className="bg-tile" aria-pressed={shown === s} aria-busy={pending === s || undefined}
            disabled={!!pending} onClick={() => void pick(s, s === "replace" ? backdrop?.assetId : undefined)}>
            {TILE_ICONS[s]}<span>{TILE_NAMES[s]}</span>
          </button>
        ))}
      </div>
      <label className="pc-row pc-field">
        <span className="pc-l1"><span className="pc-label">Cut-out quality</span></span>
        <select disabled={!!pending} value={fast ? "fast" : "full"} onChange={e => setFast(e.target.value === "fast")}>
          <option value="full">Full · every frame</option>
          <option value="fast">Fast · every third frame</option>
        </select>
      </label>
      {error && <div role="alert">{error}</div>}
      {blur && <NumberRow label="Amount" value={Number(blur.params.amount ?? BACKGROUND_BLUR)} def={BACKGROUND_BLUR} show={(v) => String(Math.round(v))}
        spec={{ min: 0, max: 100, step: 1 }} onCommit={(amount) => edit({ type: "effectUpdate", id: blur.id, value: { params: { amount } } })} />}
      {(replacing || tile === "replace") && (
        <label className="pc-row pc-field">
          <span className="pc-l1"><span className="pc-label">Picture</span></span>
          <select value={backdrop?.assetId ?? ""} onChange={(e) => e.target.value && void pick("replace", e.target.value)}>
            {!backdrop && <option value="">Choose…</option>}
            {pictures.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
    </Section>
    <Section title="Masks">
      <MaskList project={project} masks={clip.masks ?? []} edit={edit} focus={focus} setFocus={setFocus} />
      <div className="pc-btns">
        <button type="button" disabled={!!pending || (clip.masks ?? []).some((m) => m.source.kind === "file")}
          onClick={async () => {
            let id = cut?.id;
            if (!id) { setPending("remove"); try { id = await cutoutReady(clip.assetId!, fast); } catch (err) { setError(String(err)); setPending(null); return; } setPending(null); }
            await edit({ type: "maskAdd", target: clip.id, mask: { mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: id } } });
          }}>+ Person</button>
        <button type="button" onClick={async () => {
          const id = crypto.randomUUID();
          await edit({ type: "maskAdd", target: clip.id, mask: { ...structuredClone(AREA), id } });
          setFocus(id);
        }}>+ Area</button>
      </div>
    </Section>
    <Placement clip={clip} edit={edit} />
    {effects}
    <LookRow project={project} clip={clip} edit={edit} />
  </>;
}

function Placement({ clip, edit }: { clip: Clip; edit: Edit }) {
  const automatic = clip.trackId === "camera" || clip.trackId === "video";
  const patch = (value: Pick<Partial<Clip>, "rect" | "appearance" | "freePlacement">) => edit({ type: "patch", id: clip.id, value });
  return <Section title="Place">
    {automatic && <ToggleRow label="Free placement" checked={!!clip.freePlacement} onChange={freePlacement => patch({ freePlacement })} />}
    {(!automatic || clip.freePlacement) && <>
      {(["x", "y", "width", "height"] as const).map(key => {
        const size = key === "width" || key === "height";
        return <NumberRow key={key} label={key[0].toUpperCase() + key.slice(1)} value={clip.rect[key]} def={size ? 1 : 0}
          show={percent.show} scale={100} spec={{ min: size ? 0.01 : -1, max: size ? 2 : 1, step: 0.01 }}
          onCommit={v => patch({ rect: { ...clip.rect, [key]: v } })} />;
      })}
      {(["cornerRadius", "padding", "shadow"] as const).map(key =>
        <NumberRow key={key} label={{cornerRadius: "Corners", padding: "Border", shadow: "Shadow"}[key]}
          value={clip.appearance?.[key] ?? 0} def={0} show={percent.show} scale={100}
          spec={{ min: 0, max: key === "padding" ? 0.2 : key === "shadow" ? 1 : 0.5, step: 0.01 }}
          onCommit={v => patch({ appearance: { ...clip.appearance, [key]: v } })} />)}
    </>}
  </Section>;
}

function shapeOf(source: MaskShape, shape: MaskShape["shape"]): MaskShape {
  const { box, radius } = source;
  const { x, y, width, height } = box;
  if (shape === "path") return { kind: "shape", shape, box, path: source.path ??
    [[x, y], [Math.min(2, x + width), y], [Math.min(2, x + width), Math.min(2, y + height)], [x, Math.min(2, y + height)]] };
  return { kind: "shape", shape, box, ...(shape === "rounded" ? { radius: radius ?? 0.1 } : {}) };
}

function maskName(project: Project, m: Mask) {
  if (m.source.kind === "shape") return SHAPE_NAMES[m.source.shape];
  const file = m.source.assetId;
  return project.assets.find((a) => a.id === file)?.path?.startsWith("media/cut-outs/") ? "Person" : project.assets.find((a) => a.id === file)?.name ?? "Mask file";
}

function MaskList({ project, masks, edit, focus, setFocus }: { project: Project; masks: Mask[]; edit: Edit; focus: string | null; setFocus: (id: string | null) => void }) {
  return <>{masks.map((m) => (
    <div key={m.id} className={"mask-row" + (focus === m.id ? " focused" : "")}>
      <div className="mask-line">
        <button type="button" className="mask-name" aria-pressed={focus === m.id} onClick={() => setFocus(focus === m.id ? null : m.id)}>{maskName(project, m)}</button>
        <div className="pc-choice mask-mode"><div className="choice-tabs" role="group" aria-label="Keep or cut">
          {(["keep", "cut"] as const).map((mode) => (
            <button key={mode} type="button" aria-pressed={m.mode === mode} onClick={() => m.mode !== mode && void edit({ type: "maskUpdate", id: m.id, value: { mode } })}>
              {mode === "keep" ? "Keep" : "Cut"}
            </button>
          ))}
        </div></div>
        <button type="button" className="mask-remove" aria-label="Remove mask" title="Remove mask"
          onClick={() => { if (focus === m.id) setFocus(null); void edit({ type: "maskRemove", id: m.id }); }}>
          <svg width="12" height="12" viewBox="0 0 12 12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6" /></svg>
        </button>
      </div>
      {focus === m.id && <>
        {m.source.kind === "shape" && (
          <div className="pc-row pc-choice"><div className="choice-tabs" role="group" aria-label="Shape">
            {(["rect", "rounded", "circle", "path"] as const).map((shape) => (
              <button key={shape} type="button" aria-pressed={(m.source as MaskShape).shape === shape}
                onClick={() => void edit({ type: "maskUpdate", id: m.id, value: { source: shapeOf(m.source as MaskShape, shape) } })}>
                {shape === "rect" ? "Box" : SHAPE_NAMES[shape]}
              </button>
            ))}
          </div></div>
        )}
        <NumberRow label="Edge" value={m.grow} def={0} scale={100} show={percent.show}
          spec={{ min: -0.5, max: 0.5, step: 0.01 }} onCommit={grow => edit({ type: "maskUpdate", id: m.id, value: { grow } })} />
        <NumberRow label="Softness" scale={100} value={m.softness} def={0} {...percent} onCommit={(softness) => edit({ type: "maskUpdate", id: m.id, value: { softness } })} />
      </>}
    </div>
  ))}</>;
}

function EffectRow({ project, effect, edit, focus, setFocus, backgroundBlur }: { backgroundBlur: boolean; project: Project; effect: ClipEffect; edit: Edit; focus: string | null; setFocus: (id: string | null) => void }) {
  const here = !!effect.masks?.length;
  return (
    <div className="effect-row">
      <div className="effect-name">{effectLabel(effect)}</div>
      {!backgroundBlur && isBuiltIn(effect.type) && Object.entries(EFFECTS[effect.type]).map(([name, range]) => {
        const pixels = effect.type === "blur";
        const label = name[0].toUpperCase() + name.slice(1).replace(/([A-Z])/g, " $1");
        const keyed = effect.keys?.some(k => Object.hasOwn(k.params, name));
        return <NumberRow key={name} label={label} value={Number(effect.params[name] ?? range.default)}
          def={range.default} scale={pixels ? 1 : 100} show={pixels ? v => String(v) : percent.show}
          spec={{ min: range.min, max: range.max, step: pixels ? 1 : 0.01 }}
          reason={keyed ? "Controlled by keyframes" : undefined}
          onCommit={v => edit({ type: "effectUpdate", id: effect.id, value: { params: { [name]: v } } })} />;
      })}
      {effect.type === "custom" && effect.code && customParams(effect.code).map((param) => {
        const { name, min, max } = param;
        const step = 10 ** Math.floor(Math.log10((max - min) / 100));
        return <NumberRow key={name} label={name} spec={{ min, max, step }}
          value={Number(effect.params[name] ?? param.default)} def={param.default}
          show={(v) => String(Number(v.toPrecision(6)))}
          onCommit={(v) => edit({ type: "effectUpdate", id: effect.id, value: { params: { [name]: v } } })} />;
      })}
      {MASKABLE.includes(effect.type) && <>
        <ToggleRow label="Only here" checked={here} onChange={async (on) => {
          if (!on) { setFocus(null); return edit({ type: "effectUpdate", id: effect.id, value: { masks: null as unknown as Mask[] } }); }
          const id = crypto.randomUUID();
          await edit({ type: "maskAdd", target: effect.id, mask: { ...structuredClone(AREA), id } });
          setFocus(id);
        }} />
        {here && <MaskList project={project} masks={effect.masks!} edit={edit} focus={focus} setFocus={setFocus} />}
      </>}
    </div>
  );
}

function LookRow({ project, clip, edit }: { project: Project; clip: Clip; edit: Edit }) {
  const [naming, setNaming] = useState(false);
  const looks = project.looks ?? [];
  return (
    <Section title="Look">
      {naming ? (
        <input className="look-name" autoFocus aria-label="Look name" placeholder="Look name" maxLength={80}
          onBlur={() => setNaming(false)}
          onKeyDown={(e) => {
            const name = e.currentTarget.value.trim();
            if (e.key === "Escape") { e.stopPropagation(); setNaming(false); }
            if (e.key === "Enter" && name) { setNaming(false); void edit({ type: "lookSave", clipId: clip.id, name }); }
          }} />
      ) : (
        <div className="pc-btns">
          <button type="button" onClick={() => setNaming(true)}>Save as look</button>
          <select className="look-apply" aria-label="Apply look" value="" disabled={!looks.length}
            onChange={(e) => {
              const v = e.target.value;
              if (!v) return;
              const all = v.startsWith("all:"), name = all ? v.slice(4) : v.slice(5);
              void edit(all ? { type: "lookApply", name, speakers: true } : { type: "lookApply", name, clipIds: [clip.id] });
            }}>
            <option value="">Apply look</option>
            {!!looks.length && <optgroup label="This clip">{looks.map((l) => <option key={"c" + l.name} value={"clip:" + l.name}>{l.name}</option>)}</optgroup>}
            {!!looks.length && <optgroup label="All speakers">{looks.map((l) => <option key={"a" + l.name} value={"all:" + l.name}>{l.name}</option>)}</optgroup>}
          </select>
        </div>
      )}
    </Section>
  );
}

/** The mask (on a clip or one of its effects) with this id. */
export function maskOf(clip: Clip | undefined, id: string | null) {
  if (!clip || !id) return undefined;
  return clip.masks?.find((m) => m.id === id) ?? clip.effects?.flatMap((e) => e.masks ?? []).find((m) => m.id === id);
}

/**
 * Handles on the preview for one shape mask: drag inside to move, drag a corner to resize. `box` is the clip's box
 * on the canvas (shares); the mask box is in shares of the clip box. One undo step on release.
 */
export function MaskHandles({ box, mask, onCommit }: { box: Rect; mask: Mask; onCommit: (b: Rect, path?: MaskShape["path"]) => void }) {
  const shape = mask.source as MaskShape;
  const [draft, setDraft] = useState<Rect | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const b = draft ?? shape.box;
  const drag = (e: React.PointerEvent, corner: "move" | "nw" | "ne" | "sw" | "se") => {
    e.preventDefault(); e.stopPropagation();
    const el = host.current!.getBoundingClientRect(), start = { x: e.clientX, y: e.clientY }, from = shape.box;
    let last = from;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / el.width, dy = (ev.clientY - start.y) / el.height;
      let { x, y, width, height } = from;
      if (corner === "move") { x += dx; y += dy; }
      else {
        if (corner.includes("w")) { x += dx; width -= dx; } else width += dx;
        if (corner.includes("n")) { y += dy; height -= dy; } else height += dy;
        if (width < 0.02) { if (corner.includes("w")) x -= 0.02 - width; width = 0.02; }
        if (height < 0.02) { if (corner.includes("n")) y -= 0.02 - height; height = 0.02; }
      }
      const r = (v: number) => Math.round(v * 1000) / 1000;
      last = { x: r(Math.min(2, Math.max(-1, x))), y: r(Math.min(2, Math.max(-1, y))), width: r(Math.min(3, width)), height: r(Math.min(3, height)) };
      setDraft(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      setDraft(null);
      if (JSON.stringify(last) !== JSON.stringify(from)) onCommit(last);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  return (
    <div className="mask-handles-host" ref={host}
      style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}>
      {shape.shape === "path" ? <PathHandles points={shape.path!} onCommit={onCommit} /> :
      <div className={"mask-handles" + (shape.shape === "circle" ? " circle" : "")} aria-label="Mask area"
        style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}
        onPointerDown={(e) => drag(e, "move")}>
        {(["nw", "ne", "sw", "se"] as const).map((c) => <i key={c} className={"mask-handle " + c} onPointerDown={(e) => drag(e, c)} />)}
      </div>}
    </div>
  );
}

type Point = [number, number];
const bounded = (v: number) => Math.max(-1, Math.min(2, v));
function PathHandles({ points, onCommit }: { points: Point[]; onCommit: (b: Rect, path: Point[]) => void }) {
  const [draft, setDraft] = useState<Point[] | null>(null);
  const drag = useRef<{ start: Point; vertex?: number; path: Point[] } | null>(null);
  function position(e: React.PointerEvent): Point {
    const box = e.currentTarget.getBoundingClientRect();
    return [bounded((e.clientX - box.left) / box.width), bounded((e.clientY - box.top) / box.height)];
  }
  const shown = draft ?? points;
  return <svg className="mask-path" aria-label="Freehand mask" onPointerDown={e => {
    e.preventDefault(); e.stopPropagation();
    const vertex = (e.target as SVGElement).dataset.vertex;
    const start = position(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start, vertex: vertex === undefined ? undefined : Number(vertex), path: vertex === undefined ? [start] : points };
  }} onPointerMove={e => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = position(e);
    if (d.vertex === undefined) {
      const [a, b] = d.path.at(-1)!;
      if (Math.hypot(a - x, b - y) < 0.008) return;
      d.path = [...d.path, [x, y]];
    } else {
      d.path = points.map(([a, b], i) => d.vertex === -1 || d.vertex === i ?
        [bounded(a + x - d.start[0]), bounded(b + y - d.start[1])] : [a, b]);
    }
    setDraft(d.path);
  }} onPointerCancel={() => { drag.current = null; setDraft(null); }} onPointerUp={() => {
    const path = drag.current?.path;
    drag.current = null;
    setDraft(null);
    if (!path || path === points || path.length < 3) return;
    const saved = path.length <= MAX_PATH_POINTS ? path : Array.from({length: MAX_PATH_POINTS},
      (_, i) => path[Math.round(i * (path.length - 1) / (MAX_PATH_POINTS - 1))]);
    const xs = saved.map(p => p[0]), ys = saved.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys), width = Math.max(...xs) - x, height = Math.max(...ys) - y;
    if (width >= 0.001 && height >= 0.001) onCommit({ x, y, width, height }, saved);
  }}>
    <title>Draw to replace the outline, drag its edge to move, or drag a point to reshape.</title>
    <svg viewBox="0 0 1 1" preserveAspectRatio="none" overflow="visible">
      <polygon data-vertex="-1" points={shown.join(" ")} vectorEffect="non-scaling-stroke" />
    </svg>
    {shown.length <= MAX_PATH_POINTS && shown.map(([x, y], i) =>
      <circle data-vertex={i} key={i} cx={x * 100 + "%"} cy={y * 100 + "%"} r="5" />)}
  </svg>;
}
