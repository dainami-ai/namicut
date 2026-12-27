import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { seconds, type Project } from "../../../packages/project-core/index";
import { AgentLogo, isWorking, type AgentRow } from "./agents-ui";
import "./agent-light.css";

/**
 * Agent light: where each agent is working. One small cursor per agent (logo + name) riding the edge
 * of the last thing it touched, and a thin line under the ruler for its area. Transcript words
 * it reads or changes get its colour. Settings → Agent light turns it all off.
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
/** Items (clip, caption or graphic IDs) an agent on this video last read or changed: the timeline keeps them drawn. */
export function useAgentLightItems(projectId?: string): Set<string> {
  const ver = useLights();
  return useMemo(() => new Set([...lights, ...last.values()].filter((l) => l.projectId === projectId)
    .flatMap((l) => l.targets.flatMap((t) => (t.id ? [t.id] : [])))), [ver, projectId]);
}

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
        <h3>Agent light</h3>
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

type Mark = { id: string; color: string; start: number; end: number };
type RulerLine = { key: string; left: number; width: number; lane: number; colors: string[] };
/**
 * Ruler layout, in ruler pixels: one thin line per agent area. Agents with the same area share one line (striped
 * in their colours). Different areas that overlap stack their lines (3 px apart). Names ride on the cursors.
 */
export function rulerLayout(marks: Mark[], zoom: number) {
  const groups = new Map<string, Mark[]>();
  for (const m of [...marks].sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : 1))) {
    const k = `${m.start}:${m.end}`;
    groups.set(k, [...(groups.get(k) || []), m]);
  }
  const lanes: number[] = [], lines: RulerLine[] = [];
  for (const [key, ms] of groups) {
    const left = 144 + seconds(ms[0].start) * zoom, width = Math.max(4, seconds(ms[0].end - ms[0].start) * zoom);
    let lane = lanes.findIndex((end) => end <= left + 0.5);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = left + width;
    lines.push({ key, left, width, lane: Math.min(lane, 2), colors: ms.map((m) => m.color) });
  }
  return lines;
}

// ---- Ruler: each agent's area as a thin line.
export function AgentLightRuler({ projectId, zoom, rows }: { projectId?: string; zoom: number; rows?: LightRow[] }) {
  useLights();
  const on = useAgentLightOn();
  if (!on || !projectId) return null;
  const marks = (rows || []).filter((r) => r.projectId === projectId && shows(r)).flatMap((r): Mark[] => {
    const fallback = lastRange.get(r.id);
    const area = r.area ?? (fallback?.projectId === projectId ? fallback : undefined);
    return area && area.end > area.start ? [{ id: r.id, color: agentColor(r.color), start: area.start, end: area.end }] : [];
  });
  const stripes = (c: string[]) => (c.length === 1 ? c[0] : `repeating-linear-gradient(90deg, ${c.map((x, i) => `${x} ${i * 10}px ${(i + 1) * 10}px`).join(", ")})`);
  return <>{rulerLayout(marks, zoom).map((l) => (
    <i key={l.key} className="al-ruler-mark" aria-hidden="true" style={{ left: l.left, width: l.width, bottom: l.lane * 3, background: stripes(l.colors) }} />
  ))}</>;
}

// ---- Timeline layer: one small cursor per agent, riding the right edge of the item it last touched.
// host is the clip itself, or the scrolling lane/content for a deletion or a time range.
type Box = { host: HTMLElement; localLeft: number; localTop: number; inView: boolean; key: string; left: number; top: number; width: number; height: number; gone?: boolean; range?: boolean; x0?: number };
type Cursor = { box: Box; id: string; color: string; tag: string; client: string; phase: Light["phase"]; pulse: number };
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
function measure(view: HTMLElement, project: Project, zoom: number, list: Light[]) {
  const boxes: Box[] = [];
  const v = view.getBoundingClientRect();
  const scroll = view.querySelector<HTMLElement>(".timeline-scroll");
  const scrollLeft = scroll?.scrollLeft ?? 0;
  for (const l of list) {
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
        boxes.push({ key: `${l.key}:${t.id}`, ...bounds(view, lane, r), host: lane, localLeft: x - lr.left, localTop: 6, gone: true });
        continue;
      }
      const ids = t.kind === "motion" ? project.clips.filter((c) => c.motionId === t.id).map((c) => c.id) : [t.id!];
      const attr = t.kind === "zoom" ? "data-zoom-id" : "data-clip-id";
      for (const id of ids)
        view.querySelectorAll<HTMLElement>(`[${attr}="${esc(id)}"], [data-agent-item="${esc(id)}"]`).forEach((el, i) => {
          if (!el.offsetHeight || marked.has(el)) return;
          marked.add(el);
          boxes.push({ key: `${l.key}:${id}:${i}`, ...bounds(view, el), host: el, localLeft: 0, localTop: 0 });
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
      boxes.push({ key: `${l.key}:range`, left, top: content.getBoundingClientRect().top - v.top + ruler,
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
  const [cursors, setCursors] = useState<Cursor[]>([]);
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
    // A change with no seconds of its own (a zoom is in source time): its items give the ruler line.
    let grew = false;
    for (const l of mine) {
      if (l.phase !== "changed" || ranged.has(l.key) || l.targets.some((t) => t.kind === "range")) continue;
      const own = measure(el, project, zoom, [l]).filter((b) => b.x0 !== undefined);
      if (!own.length) continue;
      ranged.add(l.key); grew = true;
      const us = (x: number) => Math.max(0, Math.round(((x - 144) / zoom) * 1e6));
      lastRange.set(l.sessionId, { projectId: l.projectId, start: us(Math.min(...own.map((b) => b.x0!))), end: us(Math.max(...own.map((b) => b.x0! + b.width))) });
    }
    const next: Cursor[] = [];
    for (const { r, l } of [...cursorLights].sort((a, b) => (a.r.id < b.r.id ? -1 : 1))) {
      const targets = measure(el, project, zoom, [l]);
      const box = targets.findLast(x => x.inView) ?? targets.at(-1);
      if (box) next.push({ box, id: r.id, color: agentColor(r.color ?? l.color), tag: tagOf(r, l), client: r.client, phase: l.phase, pulse: l.key });
    }
    if (grew) queueMicrotask(bump);
    setCursors((old) => (!next.length && !old.length ? old : next));
  };
  useLayoutEffect(() => paint.current(), [ver, mine, cursorLights, zoom, project?.revision, rows]);
  // Follow lanes being added, folded or resized, but only while an agent is on this video.
  const active = cursorLights.length > 0;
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
      {cursors.map(c => <TimelineCursor key={c.id} cursor={c} zoom={zoom} />)}
    </div>
  );
}

// Pin the cursor on its item's right edge (a clip being drawn in grows under it). The anchor lives in the
// item and the cursor in the lane, so Chromium keeps both in the same scroll frame, including during drags.
function TimelineCursor({ cursor: c, zoom }: { cursor: Cursor; zoom: number }) {
  const { host, localLeft, localTop, width } = c.box;
  const lane = host.closest<HTMLElement>(".track, .group-overview") ?? host;
  const anchor = `--agent-pin-${esc(c.id)}`;
  const pin = useRef<HTMLSpanElement>(null);
  const previous = useRef<{ host: HTMLElement; x: number; y: number } | null>(null);
  const onItem = !c.box.range && !c.box.gone;
  const x = onItem ? 0 : localLeft + width, y = localTop;
  const left = onItem ? "calc(100% - 1px)" : x;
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
    {createPortal(<i aria-hidden="true" className="al-pin-anchor" style={{ anchorName: anchor, left, top: y + 4 }} />, host)}
    {createPortal(<span ref={pin} aria-hidden="true" className={`al-cursor al-${c.phase}`}
      style={{ positionAnchor: anchor, "--al": c.color } as React.CSSProperties}>
      <svg key={c.pulse} className="al-arrow" viewBox="0 0 16 16"><path d="M2 1.5 13.5 8 8 9.2 5.4 14.2Z" /></svg>
      <span className="al-tag"><AgentLogo name={c.client} />{c.tag}</span>
    </span>, lane)}
  </>;
}
