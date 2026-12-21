import React, { useEffect, useRef, useState } from "react";
import type { Clip, Command, Project, Rect } from "../../../packages/project-core/index";
import { customParams } from "../../../packages/project-core/custom-effect";
import { MASKABLE, type ClipEffect } from "../../../packages/project-core/effects";
import type { Mask, MaskShape } from "../../../packages/project-core/masks";
import { BACKGROUND_BLUR, backdropOf, backgroundOf, cutoutOf, type BackgroundStyle } from "../../../packages/project-core/looks";
import type { CutoutJob } from "../../../packages/project-core/cutout";
import { effectLabel } from "./effects-lane";
import { NumberRow, Section, ToggleRow } from "./panel-controls";
import "./clip-look.css";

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
function cutoutReady(assetId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let stop = () => {};
    const settle = (job?: CutoutJob) => {
      if (job?.state === "ready" && job.resultId) { stop(); resolve(job.resultId); }
      else if (job?.state === "failed") { stop(); reject(new Error(job.error || "Cut-out failed")); }
    };
    stop = window.nami.subscribe((e: any) => {
      if (e?.type === "cutouts") settle((e.jobs as CutoutJob[]).find((j) => j.assetId === assetId));
    });
    window.nami.call("cutout", { assetId }).then((r: { job: CutoutJob }) => settle(r.job), (e: unknown) => { stop(); reject(e); });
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
  const cut = cutoutOf(project, clip.assetId);
  const backdrop = tile === "replace" ? backdropOf(project, clip) : undefined;
  const pictures = project.assets.filter((a) => (a.kind === "image" || a.kind === "video") && a.id !== clip.assetId && !a.path?.startsWith("media/cut-outs/"));

  const pick = async (style: BackgroundStyle, mediaId?: string) => {
    if (style === "replace" && !mediaId) { setReplacing(true); return; }
    setReplacing(false);
    let cutoutId = cut?.id;
    if (style !== "none" && !cutoutId) {
      setPending(style);
      try { cutoutId = await cutoutReady(clip.assetId!); } catch { setPending(null); return; }
      setPending(null);
    }
    await edit({ type: "background", clipId: clip.id, style, mediaId, ...(cutoutId && style !== "none" ? { cutoutId } : {}) });
  };
  const blur = tile === "blur" ? clip.effects!.find((e) => e.type === "blur")! : undefined;
  const shown = pending ?? (replacing ? "replace" : tile);

  const effects = !!clip.effects?.length && (
    <Section title="Effects">
      {clip.effects.map((e) => <EffectRow key={e.id} project={project} effect={e} edit={edit} focus={focus} setFocus={setFocus} />)}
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
            if (!id) { setPending("remove"); try { id = await cutoutReady(clip.assetId!); } catch { setPending(null); return; } setPending(null); }
            await edit({ type: "maskAdd", target: clip.id, mask: { mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: id } } });
          }}>+ Person</button>
        <button type="button" onClick={async () => {
          const id = crypto.randomUUID();
          await edit({ type: "maskAdd", target: clip.id, mask: { ...structuredClone(AREA), id } });
          setFocus(id);
        }}>+ Area</button>
      </div>
    </Section>
    {effects}
    <LookRow project={project} clip={clip} edit={edit} />
  </>;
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
        {m.source.kind === "shape" && m.source.shape !== "path" && (
          <div className="pc-row pc-choice"><div className="choice-tabs" role="group" aria-label="Shape">
            {(["rect", "rounded", "circle"] as const).map((shape) => (
              <button key={shape} type="button" aria-pressed={(m.source as MaskShape).shape === shape}
                onClick={() => void edit({ type: "maskUpdate", id: m.id, value: { source: { ...(m.source as MaskShape), shape, ...(shape === "rounded" ? { radius: (m.source as MaskShape).radius ?? 0.1 } : {}) } } })}>
                {SHAPE_NAMES[shape]}
              </button>
            ))}
          </div></div>
        )}
        <NumberRow label="Softness" value={m.softness} def={0} {...percent} onCommit={(softness) => edit({ type: "maskUpdate", id: m.id, value: { softness } })} />
      </>}
    </div>
  ))}</>;
}

function EffectRow({ project, effect, edit, focus, setFocus }: { project: Project; effect: ClipEffect; edit: Edit; focus: string | null; setFocus: (id: string | null) => void }) {
  const here = !!effect.masks?.length;
  return (
    <div className="effect-row">
      <div className="effect-name">{effectLabel(effect)}</div>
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
export function MaskHandles({ box, mask, onCommit }: { box: Rect; mask: Mask; onCommit: (b: Rect) => void }) {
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
      <div className={"mask-handles" + (shape.shape === "circle" ? " circle" : "")} aria-label="Mask area"
        style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.width * 100}%`, height: `${b.height * 100}%` }}
        onPointerDown={(e) => drag(e, "move")}>
        {(["nw", "ne", "sw", "se"] as const).map((c) => <i key={c} className={"mask-handle " + c} onPointerDown={(e) => drag(e, c)} />)}
      </div>
    </div>
  );
}
