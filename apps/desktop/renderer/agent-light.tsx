import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { seconds, type Project } from "../../../packages/project-core/index";
import { AgentLogo, isWorking, type AgentRow } from "./agents-ui";
import "./agent-light.css";

/**
 * Agent light: where each agent is working. A dashed outline while it reads something, a glow when
 * its change lands (fades in ~3 s), a short ghost where it deleted something, one named cursor per
 * agent on the last thing it touched, and a mark under the ruler for its area. Same light on
 * transcript words and on graphics in the video picture. Settings → Agent light turns it all off.
 */

/** Eight agent colours, bright enough on the dark editor and apart from the clip colours (gold, coral, mustard, green, blue, violet). */
export const AGENT_COLORS = ["#ff9f5a", "#6cb4ff", "#5ee0a0", "#ff7ad9", "#ffe066", "#b79cff", "#4ee6e6", "#ff6b6b"];
export const agentColor = (index?: number) => AGENT_COLORS[(((index ?? 0) % 8) + 8) % 8];

type Target = { kind: "clip" | "layout" | "zoom" | "motion" | "caption" | "word" | "range"; id?: string; start?: number; end?: number; trackId?: string; gone?: boolean };
type Light = { key: number; projectId: string; sessionId: string; label: string; color: number; phase: "reading" | "changed"; targets: Target[]; at: number };
/** Agent rows as the app sends them (03a adds label/colour; 03b adds area, team and helper name). */
export type LightRow = AgentRow & {
  label?: string;
  color?: number;
  area?: { start: number; end: number; name?: string; partId?: string };
  team?: { code: string; name: string; lead: boolean };
  helperName?: string;
};

const READ_MS = 4000, CHANGED_MS = 3200;

// ---- Store: activity events from the app, kept outside React so a busy swarm never re-renders the editor.
let lights: Light[] = [];
/** Each agent's newest light (for its cursor) and the seconds of its last change (fallback area until 03b's editor_focus). */
const last = new Map<string, Light>();
const lastRange = new Map<string, { projectId: string; start: number; end: number }>();
/** Changes whose ruler seconds were taken from their marked boxes. */
const ranged = new Set<number>();
let version = 0, seq = 0, subscribed = false;
const listeners = new Set<() => void>();
const bump = () => { version++; for (const l of listeners) l(); };
function ingest(e: any) {
  if (e?.type !== "agentActivity" || !Array.isArray(e.targets)) return;
  const light: Light = { key: ++seq, projectId: e.projectId, sessionId: e.sessionId, label: e.label || "Agent", color: e.color ?? 0, phase: e.phase, targets: e.targets, at: Date.now() };
  // A new call replaces what this agent was reading.
  lights = lights.filter((l) => !(l.sessionId === light.sessionId && l.phase === "reading")).concat(light);
  last.set(light.sessionId, light);
  const range = light.targets.find((t) => t.kind === "range");
  if (light.phase === "changed" && range?.start !== undefined) lastRange.set(light.sessionId, { projectId: light.projectId, start: range.start, end: Math.max(range.start, range.end ?? range.start) });
  setTimeout(() => { lights = lights.filter((l) => l !== light); bump(); }, light.phase === "reading" ? READ_MS : CHANGED_MS);
  bump();
}
function subscribe(fn: () => void) {
  if (!subscribed) { subscribed = true; window.nami.subscribe(ingest); }
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const useLights = () => useSyncExternalStore(subscribe, () => version);

// ---- Setting (Settings → Agent light), default on. Kept per Mac in this window's storage.
const SETTING = "agentLight";
const settingListeners = new Set<() => void>();
const lightOn = () => localStorage.getItem(SETTING) !== "off";
export function setAgentLight(on: boolean) {
  localStorage.setItem(SETTING, on ? "on" : "off");
  for (const l of settingListeners) l();
}
const onSetting = (fn: () => void) => { settingListeners.add(fn); return () => { settingListeners.delete(fn); }; };
export const useAgentLightOn = () => useSyncExternalStore(onSetting, lightOn);

/** Settings row: one switch, same look as "Check automatically". */
export function AgentLightSetting() {
  const on = useAgentLightOn();
  return (
    <section className="nami-settings-section">
      <div className="nami-settings-row">
        <div>
          <h3>Agent light</h3>
          <p>Show where each agent is reading and what it just changed, in its own colour</p>
        </div>
        <button className={`nami-settings-switch ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label="Agent light" onClick={() => setAgentLight(!on)} />
      </div>
    </section>
  );
}

// ---- Who is on this video
const shows = (r: LightRow) => !r.stopped && !r.closed && r.state !== "stopped" && (isWorking(r) || r.state === "ready" || Date.now() - r.lastContact < 10 * 60_000);
const nameOf = (r: LightRow) => r.label || r.client;
const tagOf = (r: LightRow | undefined, l: Light) => {
  const where = r?.helperName || r?.area?.name;
  return where ? `${r?.label || l.label} · ${where}` : r?.label || l.label;
};
/** Agents shown on a video's bar: working first, then the rest that are still around. */
export function agentsOnVideo(rows: LightRow[] | undefined, projectId: string | undefined) {
  const on = (rows || []).filter((r) => r.projectId === projectId && !r.stopped && !r.closed && r.state !== "stopped" && (isWorking(r) || r.state === "ready"));
  return [...on.filter(isWorking), ...on.filter((r) => !isWorking(r))];
}

// ---- Bar above the video for 2+ agents
export function AgentGroupBar({ rows, lastChange, onChanges, onStopAll }: { rows: LightRow[]; lastChange?: string; onChanges: () => void; onStopAll: () => void }) {
  const names = rows.map(nameOf);
  const text = names.length <= 3 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
  const working = rows.some(isWorking);
  return (
    <div className={`agent-bar agent-group-bar ${working ? "editing" : "ready"}`} role="status" title={`${names.join(", ")} ${working ? "are editing this video" : "finished work on this video"}`}>
      <span className="agent-bar-dot" aria-hidden="true" />
      <span className="al-stack" aria-hidden="true">
        {rows.slice(0, 4).map((r) => (
          <span key={r.id} className="al-stack-logo" style={{ "--al": agentColor(r.color) } as React.CSSProperties}><AgentLogo name={r.client} /></span>
        ))}
      </span>
      <span className="agent-bar-text">
        <strong>{text}</strong>
        <span className="agent-bar-long"> {working ? "are editing this video" : "finished work on this video"}</span>
        <span className="agent-bar-short"> · {working ? "editing" : "done"}</span>
      </span>
      {lastChange && <span className="agent-bar-last">Last: “{lastChange}”</span>}
      <span className="agents-space" />
      <button onClick={onChanges}>Changes</button>
      {working && <button className="agents-stop" onClick={onStopAll}>Stop all</button>}
    </div>
  );
}

// ---- Spotlight: agents whose ruler name is hovered or keyboard-focused. Their pointer on the clips shows its name.
const spot = new Set<string>();
function setSpot(ids: string[], on: boolean) {
  for (const id of ids) if (on) spot.add(id); else spot.delete(id);
  bump();
}
let textCtx: CanvasRenderingContext2D | null | undefined;
const LABEL_FONT = "600 9.5px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
const TAG_FONT = "600 11px Inter, -apple-system, BlinkMacSystemFont, sans-serif";
function textWidth(s: string, font: string) {
  if (textCtx === undefined) textCtx = document.createElement("canvas").getContext("2d");
  if (!textCtx) return s.length * 6.4;
  textCtx.font = font;
  return textCtx.measureText(s).width;
}

type Mark = { id: string; color: string; name: string; where?: string; start: number; end: number };
type RulerLine = { key: string; left: number; width: number; lane: number; colors: string[] };
type RulerLabel = { key: string; ids: string[]; left: number; width: number; text: string; full: string; colors: string[]; mode: "full" | "cut" | "dot" };
const DOT = 9, GAP = 6, CUT_MIN = 56;
/**
 * Ruler layout, in ruler pixels. Agents with the same area share one line (striped in their colours) and one
 * name ("Codex, Codex 2 · Demo"). Different areas that overlap stack their lines (3 px apart). Names go left to
 * right in one row, each from its area's start: whole when it fits before the next name, shortened with an
 * ellipsis when there is still room for a word, else a dot that shows the name on hover or keyboard focus.
 * Order depends only on the areas and agent ids, so names never jump while agents work.
 */
export function rulerLayout(marks: Mark[], zoom: number) {
  const groups = new Map<string, Mark[]>();
  for (const m of [...marks].sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1))) {
    const k = `${m.start}:${m.end}`;
    groups.set(k, [...(groups.get(k) || []), m]);
  }
  const list = [...groups.entries()].map(([key, ms]) => ({ key, ms, left: 144 + seconds(ms[0].start) * zoom, width: Math.max(4, seconds(ms[0].end - ms[0].start) * zoom) }));
  const lanes: number[] = [], lines: RulerLine[] = [];
  for (const g of list) {
    let lane = lanes.findIndex((end) => end <= g.left + 0.5);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = g.left + g.width;
    lines.push({ key: g.key, left: g.left, width: g.width, lane: Math.min(lane, 2), colors: g.ms.map((m) => m.color) });
  }
  const labels: RulerLabel[] = [];
  let edge = -Infinity;
  list.forEach((g, i) => {
    const names = g.ms.map((m) => m.name), wheres = [...new Set(g.ms.map((m) => m.where).filter(Boolean))];
    const text = names.join(", ") + (wheres.length === 1 ? ` · ${wheres[0]}` : "");
    const full = g.ms.map((m) => (m.where ? `${m.name} · ${m.where}` : m.name)).join(", ");
    const left = Math.max(g.left + 2, edge + GAP);
    const next = list.slice(i + 1).find((n) => n.left > left)?.left ?? Infinity;
    const room = Math.min(g.left + g.width, next) - left - GAP;
    const want = textWidth(text, LABEL_FONT) + 8 * g.ms.length + 4;
    const mode = want <= room ? "full" : room >= CUT_MIN ? "cut" : "dot";
    const width = mode === "full" ? want : mode === "cut" ? room : DOT * g.ms.length - 2 * (g.ms.length - 1);
    labels.push({ key: g.key, ids: g.ms.map((m) => m.id), left, width, text, full, colors: g.ms.map((m) => m.color), mode });
    edge = left + width;
  });
  return { lines, labels, lanes: Math.min(lanes.length, 3) };
}

// ---- Ruler: each agent's area as a thin line, its name on the line (or a dot when names are crowded).
export function AgentLightRuler({ projectId, zoom, rows }: { projectId?: string; zoom: number; rows?: LightRow[] }) {
  useLights();
  const on = useAgentLightOn();
  if (!on || !projectId) return null;
  const marks = (rows || []).filter((r) => r.projectId === projectId && shows(r)).flatMap((r): Mark[] => {
    const fallback = lastRange.get(r.id);
    const area = r.area ?? (fallback?.projectId === projectId ? fallback : undefined);
    return area && area.end > area.start
      ? [{ id: r.id, color: agentColor(r.color), name: nameOf(r), where: r.helperName || r.area?.name, start: area.start, end: area.end }]
      : [];
  });
  if (!marks.length) return null;
  const { lines, labels, lanes } = rulerLayout(marks, zoom);
  const stripes = (c: string[]) => (c.length === 1 ? c[0] : `repeating-linear-gradient(90deg, ${c.map((x, i) => `${x} ${i * 10}px ${(i + 1) * 10}px`).join(", ")})`);
  return (
    <>
      {lines.map((l) => (
        <i key={l.key} className="al-ruler-mark" aria-hidden="true" style={{ left: l.left, width: l.width, bottom: l.lane * 3, background: stripes(l.colors) }} />
      ))}
      {labels.map((l) => (
        <span key={l.key} className={`al-ruler-label al-${l.mode}`} data-ids={l.ids.join(" ")} role="note" tabIndex={l.mode === "full" ? -1 : 0}
          aria-label={`${l.full} ${l.ids.length > 1 ? "are" : "is"} working here`} title={l.mode === "full" ? undefined : l.full}
          style={{ left: l.left, width: l.width, bottom: lanes * 3, "--al": l.colors[0] } as React.CSSProperties}
          onMouseEnter={() => setSpot(l.ids, true)} onMouseLeave={() => setSpot(l.ids, false)}
          onFocus={() => setSpot(l.ids, true)} onBlur={() => setSpot(l.ids, false)}>
          {l.colors.map((c, i) => <i key={i} className="al-ruler-dot" style={{ background: c }} />)}
          {l.mode !== "dot" && <span className="al-ruler-text">{l.text}</span>}
          {l.mode !== "full" && <span className="al-ruler-pop">{l.full}</span>}
        </span>
      ))}
    </>
  );
}

// ---- Timeline layer: outlines, glows, ghosts and cursors over every lane (main, layout and zoom strips).
/** textEnd: where the clip's own title ends (view px), so a name tag never covers it. */
// host is the clip itself, or the scrolling lane/content for a deletion or a time range.
type Box = { host: HTMLElement; localLeft: number; localTop: number; inView: boolean; key: string; phase: Light["phase"]; color: string; left: number; top: number; width: number; height: number; gone?: boolean; range?: boolean; x0?: number; textEnd?: number };
/**
 * A pointer pin on the top edge of the agent's last target (glides between targets). The name tag sits inline
 * after the clip's title when it fits there; otherwise it shows
 * on hover of the pin, or while the agent's name on the ruler is hovered or focused.
 */
type Cursor = { box: Box; id: string; color: string; tag: string; client: string; x: number; y: number; phase: Light["phase"]; pulse: number; tagMode: "inline" | "hover"; tx: number; ty: number; spot: boolean };
const esc = (s: string) => CSS.escape(s);
function laneFor(view: HTMLElement, trackId?: string) {
  if (trackId === "captions") return view.querySelector<HTMLElement>(".track-captions");
  if (trackId === "layouts") return view.querySelector<HTMLElement>(".track-layouts:not(.track-zooms)");
  return trackId ? view.querySelector<HTMLElement>(`.track[data-track-id="${esc(trackId)}"]`) : null;
}
/** Full item bounds for pin placement, plus visibility inside the scroll strip for choosing a name. */
function bounds(view: HTMLElement, el: HTMLElement, r: DOMRect = el.getBoundingClientRect()) {
  const strip = el.closest(".timeline-scroll, .timeline-layout-scroll") as HTMLElement | null;
  const s = (strip ?? view).getBoundingClientRect(), v = view.getBoundingClientRect();
  const ruler = strip?.classList.contains("timeline-scroll") ? strip.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30 : 0;
  const top = Math.max(r.top, s.top + ruler), bottom = Math.min(r.bottom, s.bottom);
  const left = Math.max(r.left, s.left + 144), right = Math.min(r.right, s.right);
  const inView = bottom - top >= 2 && right - left >= 2;
  // Keep the true left/right when only the label column hides part (the box still reads as the clip).
  // x0: where it starts in the timeline's own coordinates (for its seconds).
  return { inView, left: r.left - v.left, top: r.top - v.top, width: r.width, height: r.height, x0: r.left - s.left + (strip?.scrollLeft ?? 0) };
}
/** Right edge of the clip's own title text (view px), or undefined when it has none. */
function textEnd(el: Element, v: DOMRect) {
  const label = el.querySelector(".clip-text, .clip-namebar, .zoom-clip-label, .clip-label");
  if (!label?.textContent?.trim()) return undefined;
  const range = document.createRange();
  range.selectNodeContents(label);
  const r = range.getBoundingClientRect();
  return r.width ? r.right - v.left : undefined;
}
function measure(view: HTMLElement, project: Project, zoom: number, list: Light[]) {
  const boxes: Box[] = [];
  const v = view.getBoundingClientRect();
  const scroll = view.querySelector<HTMLElement>(".timeline-scroll");
  const scrollLeft = scroll?.scrollLeft ?? 0;
  for (const l of list) {
    const color = agentColor(l.color);
    const marked = new Set<HTMLElement>();
    const hasItem = l.targets.some(t => t.kind !== "range" && t.kind !== "word");
    for (const t of l.targets) {
      if (t.kind === "word" || t.kind === "range") continue;
      if (t.gone) {
        const lane = laneFor(view, t.trackId);
        if (!lane || t.start === undefined || t.end === undefined) continue;
        const lr = lane.getBoundingClientRect();
        const x = lr.left + 144 + seconds(t.start) * zoom;
        const r = new DOMRect(x, lr.top + 6, Math.max(8, seconds(t.end - t.start) * zoom), Math.max(10, lr.height - 12));
        boxes.push({ key: `${l.key}:${t.id}`, phase: l.phase, color, ...bounds(view, lane, r), host: lane, localLeft: x - lr.left, localTop: 6, gone: true });
        continue;
      }
      const ids = t.kind === "motion" ? project.clips.filter((c) => c.motionId === t.id).map((c) => c.id) : [t.id!];
      const attr = t.kind === "zoom" ? "data-zoom-id" : "data-clip-id";
      for (const id of ids)
        view.querySelectorAll<HTMLElement>(`[${attr}="${esc(id)}"], [data-agent-item="${esc(id)}"]`).forEach((el, i) => {
          if (!el.offsetHeight || marked.has(el)) return;
          marked.add(el);
          boxes.push({ key: `${l.key}:${id}:${i}`, phase: l.phase, color, ...bounds(view, el), host: el, localLeft: 0, localTop: 0, textEnd: textEnd(el, v) });
        });
    }
    // Only range-only activity spans lanes. An offscreen or collapsed item stays in its own lane.
    const range = l.targets.find((t) => t.kind === "range");
    const content = scroll?.querySelector<HTMLElement>(".timeline-content");
    if (!hasItem && range?.start !== undefined && scroll && content) {
      const s = scroll.getBoundingClientRect(), ruler = scroll.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30;
      const left = s.left - v.left + 144 + seconds(range.start) * zoom - scrollLeft;
      const width = Math.max(3, seconds((range.end ?? range.start) - range.start) * zoom);
      const localLeft = 144 + seconds(range.start) * zoom;
      boxes.push({ key: `${l.key}:range`, phase: l.phase, color, left, top: content.getBoundingClientRect().top - v.top + ruler,
        width, height: content.offsetHeight - ruler, host: content, localLeft, localTop: ruler,
        inView: left + width > s.left - v.left + 144 && left < s.right - v.left, range: true });
    }
  }
  return boxes;
}

export function AgentLightTimeline({ project, zoom, rows }: { project?: Project | null; zoom: number; rows?: LightRow[] }) {
  const ver = useLights();
  const on = useAgentLightOn();
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ boxes: Box[]; cursors: Cursor[] }>({ boxes: [], cursors: [] });
  const projectId = project?.id;
  const mine = useMemo(() => (on && projectId ? lights.filter((l) => l.projectId === projectId) : []), [ver, on, projectId]);
  // Cursors: agents still on this video, at their newest target.
  const cursorLights = useMemo(() => {
    if (!on || !projectId) return [];
    return (rows || []).filter((r) => r.projectId === projectId && shows(r)).flatMap((r) => {
      const l = last.get(r.id);
      return l && l.projectId === projectId ? [{ r, l }] : [];
    });
  }, [ver, on, projectId, rows]);
  const paint = useRef<() => void>(() => {});
  paint.current = () => {
    const el = root.current?.parentElement;
    if (!el || !project) return;
    const boxes = measure(el, project, zoom, mine);
    // A change with no seconds of its own (a zoom is in source time): its marked boxes give the ruler mark.
    let grew = false;
    for (const l of mine) {
      if (l.phase !== "changed" || ranged.has(l.key) || l.targets.some((t) => t.kind === "range")) continue;
      const own = boxes.filter((b) => b.key.startsWith(l.key + ":") && b.x0 !== undefined);
      if (!own.length) continue;
      ranged.add(l.key); grew = true;
      const us = (x: number) => Math.max(0, Math.round(((x - 144) / zoom) * 1e6));
      lastRange.set(l.sessionId, { projectId: l.projectId, start: us(Math.min(...own.map((b) => b.x0!))), end: us(Math.max(...own.map((b) => b.x0! + b.width))) });
    }
    const v = el.getBoundingClientRect(), strip = el.querySelector(".timeline-scroll")?.getBoundingClientRect();
    const arrowSpace = 20;
    const cursors: Cursor[] = [], taken: { x: number; y: number; w: number }[] = [], pins: { x: number; y: number }[] = [];
    // Stable order (agent id), so a busy agent never pushes another's name around.
    for (const { r, l } of [...cursorLights].sort((a, b) => (a.r.id < b.r.id ? -1 : 1))) {
      const targets = mine.includes(l) ? boxes.filter(x => x.key.startsWith(l.key + ":")) : measure(el, project, zoom, [l]);
      const b = targets.findLast(x => x.inView) ?? targets.at(-1);
      if (!b) continue;
      const tag = tagOf(r, l), w = textWidth(tag, TAG_FONT) + 32;
      // Pin: after the title when there's room, never on the trim handles (7 px) at either end.
      const lo = b.left + 14, hi = b.left + b.width - 14;
      let x = hi <= lo ? b.left + b.width / 2 : Math.min(hi, Math.max(lo, b.textEnd !== undefined ? b.textEnd + 10 : b.left + b.width * 0.5));
      // Two agents on one clip: side by side, not on top of each other.
      while (pins.some((p) => Math.abs(p.x - x) < arrowSpace && Math.abs(p.y - b.top) < 4) && x + arrowSpace <= hi) x += arrowSpace;
      pins.push({ x, y: b.top });
      const inlineX = x + arrowSpace, inlineY = b.top + b.height / 2 - 9;
      const fits = !b.range && !b.gone && b.height >= 18 && inlineX + w <= b.left + b.width - 10 && !taken.some((t) => Math.abs(t.y - inlineY) < 18 && inlineX < t.x + t.w && t.x < inlineX + w);
      const inline = fits && b.inView && !!strip && x >= strip.left - v.left + 144 && inlineX + w <= strip.right - v.left;
      if (inline) taken.push({ x: inlineX, y: inlineY, w });
      // Hover/focus tag: above the pin, or below it when the pin is at the top of the lanes.
      const above = b.top - (strip ? strip.top - v.top : 0) > 54;
      cursors.push({
        box: b, id: r.id, color: agentColor(r.color ?? l.color), tag, client: r.client, x, y: b.top, phase: l.phase, pulse: l.key,
        tagMode: inline ? "inline" : "hover", tx: inline ? arrowSpace : -6, ty: inline ? b.height / 2 - 9 : above ? -24 : arrowSpace, spot: spot.has(r.id),
      });
    }
    if (grew) queueMicrotask(bump);
    setView((old) => (!boxes.length && !cursors.length && !old.boxes.length && !old.cursors.length ? old : { boxes, cursors }));
  };
  useLayoutEffect(() => paint.current(), [ver, mine, cursorLights, zoom, project?.revision, rows]);
  useLayoutEffect(() => {
    const inline = new Set(view.cursors.filter(c => c.tagMode === "inline").map(c => c.id));
    const labels = root.current?.parentElement?.querySelectorAll<HTMLElement>(".al-ruler-label.al-full") ?? [];
    for (const label of labels) label.classList.toggle("al-named-at-cursor", !!label.dataset.ids?.split(" ").every(id => inline.has(id)));
    return () => { for (const label of labels) label.classList.remove("al-named-at-cursor"); };
  }, [view, on]);
  // Follow scrolling and resizing, but only while something is lit.
  const active = mine.length > 0 || cursorLights.length > 0;
  useEffect(() => {
    const el = root.current?.parentElement;
    if (!el || !active) return;
    let frame = 0;
    const again = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint.current(); }); };
    el.addEventListener("scroll", again, true);
    window.addEventListener("resize", again);
    const ro = new ResizeObserver(again);
    ro.observe(el);
    const items = ".track, .timeline-clip, .group-mark";
    const lanes = new MutationObserver(records => {
      if (records.some(r => r.type === "attributes" || [...r.addedNodes, ...r.removedNodes]
        .some(n => n instanceof Element && (n.matches(items) || n.querySelector(items))))) again();
    });
    lanes.observe(el, { childList: true, subtree: true, attributeFilter: ["hidden"] });
    return () => { lanes.disconnect(); el.removeEventListener("scroll", again, true); window.removeEventListener("resize", again); ro.disconnect(); cancelAnimationFrame(frame); };
  }, [active]);
  // Transcript words: marked in place (the transcript scrolls on its own).
  useEffect(() => {
    const marked = [...document.querySelectorAll<HTMLElement>("[data-agent-light]")];
    for (const el of marked) { delete el.dataset.agentLight; el.style.removeProperty("--al"); }
    for (const l of mine)
      for (const t of l.targets)
        if (t.kind === "word" && t.id)
          document.querySelectorAll<HTMLElement>(`.transcript [data-word-id="${esc(t.id)}"]`).forEach((w) => {
            w.dataset.agentLight = l.phase;
            w.style.setProperty("--al", agentColor(l.color));
          });
  }, [mine]);
  if (!on || !project) return null;
  return (
    <div className="al-layer" ref={root} aria-hidden="true">
      {view.boxes.map(b => createPortal(
        <i aria-hidden="true" className={`al-box al-${b.phase} ${b.gone ? "al-gone" : b.range ? "al-range" : "al-on-item"}`}
          style={{ "--al": b.color, ...(b.gone || b.range ? { left: b.localLeft, top: b.localTop, width: b.width, height: b.height } : {}) } as React.CSSProperties} />,
        b.host, b.key))}
      {view.cursors.map(c => <TimelineCursor key={c.id} cursor={c} zoom={zoom} />)}
    </div>
  );
}

// Pin the cursor to a point inside its target. Its label lives in the lane so narrow clips
// don't crop it. Chromium positions both in the same scroll frame, including during drags.
function TimelineCursor({ cursor: c, zoom }: { cursor: Cursor; zoom: number }) {
  const { host, localLeft, localTop } = c.box;
  const lane = host.closest<HTMLElement>(".track, .group-overview") ?? host;
  const anchor = `--agent-pin-${esc(c.id)}`;
  const pin = useRef<HTMLSpanElement>(null);
  const previous = useRef<{ host: HTMLElement; x: number; y: number } | null>(null);
  const x = localLeft + c.x - c.box.left, y = localTop;
  const left = c.box.range || c.box.gone ? x : `clamp(min(14px, 50%), ${x}px, max(50%, 100% - 14px))`;
  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = { host, x, y };
    if (!old || old.host === host || !old.host.isConnected || !pin.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = old.host.getBoundingClientRect(), to = pin.current.getBoundingClientRect();
    const slide = pin.current.animate([
      { translate: `${from.left + old.x - to.left}px ${from.top + old.y - to.top}px` }, { translate: "0 0" },
    ], { duration: 220, easing: "ease-out" });
    const cancel = () => slide.cancel();
    window.addEventListener("scroll", cancel, true);
    return () => { window.removeEventListener("scroll", cancel, true); slide.cancel(); };
  }, [host, x, y, zoom]);
  return <>
    {createPortal(<i aria-hidden="true" className="al-pin-anchor" style={{ anchorName: anchor, left, top: y }} />, host)}
    {createPortal(<span ref={pin} aria-hidden="true"
      className={`al-cursor al-${c.phase} al-tag-${c.tagMode}${c.spot ? " al-spot" : ""}`}
      style={{ positionAnchor: anchor, "--al": c.color, "--tx": `${Math.round(c.tx)}px`, "--ty": `${Math.round(c.ty)}px` } as React.CSSProperties}>
      <svg key={c.pulse} className="al-arrow" viewBox="0 0 16 16"><path d="M2 1.5 13.5 8 8 9.2 5.4 14.2Z" /></svg>
      <span className="al-tag"><AgentLogo name={c.client} />{c.tag}</span>
    </span>, lane)}
  </>;
}

// ---- Video picture: the same light on graphics and overlays that are on screen now.
export function AgentLightPicture({ project, time }: { project: Project; time: number }) {
  const ver = useLights();
  const on = useAgentLightOn();
  const mine = useMemo(() => (on ? lights.filter((l) => l.projectId === project.id) : []), [ver, on, project.id]);
  if (!mine.length) return null;
  const boxes: { key: string; phase: string; color: string; rect: { x: number; y: number; width: number; height: number } }[] = [];
  for (const l of mine)
    for (const t of l.targets) {
      if (t.gone || !t.id || (t.kind !== "clip" && t.kind !== "motion")) continue;
      const clips = t.kind === "motion" ? project.clips.filter((c) => c.motionId === t.id) : project.clips.filter((c) => c.id === t.id);
      for (const c of clips) {
        // Screen and camera are placed by Layout; only graphics and overlays have their own box.
        if (c.trackId === "video" || c.trackId === "camera" || !c.rect) continue;
        if (time < c.start || time >= c.start + c.duration) continue;
        boxes.push({ key: `${l.key}:${c.id}`, phase: l.phase, color: agentColor(l.color), rect: c.rect });
      }
    }
  return (
    <div className="al-picture" aria-hidden="true">
      {boxes.map((b) => (
        <i key={b.key} className={`al-box al-${b.phase}`}
          style={{ left: `${b.rect.x * 100}%`, top: `${b.rect.y * 100}%`, width: `${b.rect.width * 100}%`, height: `${b.rect.height * 100}%`, "--al": b.color } as React.CSSProperties} />
      ))}
    </div>
  );
}
