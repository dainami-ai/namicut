import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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

// ---- Ruler marks: one thin bar per agent under the ruler for its area while it works.
export function AgentLightRuler({ projectId, zoom, rows }: { projectId?: string; zoom: number; rows?: LightRow[] }) {
  useLights();
  const on = useAgentLightOn();
  if (!on || !projectId) return null;
  const marks = (rows || []).filter((r) => r.projectId === projectId && shows(r)).flatMap((r) => {
    const fallback = lastRange.get(r.id);
    const area = r.area ?? (fallback?.projectId === projectId ? fallback : undefined);
    return area && area.end > area.start ? [{ r, area }] : [];
  });
  return (
    <>
      {marks.map(({ r, area }, i) => (
        <i key={r.id} className="al-ruler-mark" aria-hidden="true" title={`${nameOf(r)}${r.helperName || r.area?.name ? " · " + (r.helperName || r.area?.name) : ""}`}
          style={{ left: 144 + seconds(area.start) * zoom, width: Math.max(4, seconds(area.end - area.start) * zoom), bottom: (i % 3) * 4, background: agentColor(r.color) }} />
      ))}
    </>
  );
}

// ---- Timeline layer: outlines, glows, ghosts and cursors over every lane (main, layout and zoom strips).
type Box = { key: string; phase: Light["phase"]; color: string; left: number; top: number; width: number; height: number; gone?: boolean; range?: boolean; x0?: number };
type Cursor = { id: string; color: string; tag: string; client: string; x: number; y: number; phase: Light["phase"]; pulse: number; up: boolean; dy: number };
const esc = (s: string) => CSS.escape(s);
function laneFor(view: HTMLElement, trackId?: string) {
  if (trackId === "captions") return view.querySelector<HTMLElement>(".track-captions");
  if (trackId === "layouts") return view.querySelector<HTMLElement>(".track-layouts:not(.track-zooms)");
  return trackId ? view.querySelector<HTMLElement>(`.track[data-track-id="${esc(trackId)}"]`) : null;
}
/** Visible part of an element inside its scroll strip (never over the ruler or the track names). */
function visible(view: HTMLElement, el: Element, r: DOMRect = el.getBoundingClientRect()) {
  const strip = el.closest(".timeline-scroll, .timeline-layout-scroll") as HTMLElement | null;
  const s = (strip ?? view).getBoundingClientRect(), v = view.getBoundingClientRect();
  const ruler = strip?.classList.contains("timeline-scroll") ? strip.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30 : 0;
  const top = Math.max(r.top, s.top + ruler), bottom = Math.min(r.bottom, s.bottom);
  const left = Math.max(r.left, s.left + 144), right = Math.min(r.right, s.right);
  if (bottom - top < 2 || right - left < 2) return null;
  // Keep the true left/right when only the label column hides part (the box still reads as the clip).
  // x0: where it starts in the timeline's own coordinates (for its seconds).
  return { left: r.left - v.left, top: top - v.top, width: r.width, height: bottom - top, x0: r.left - s.left + (strip?.scrollLeft ?? 0) };
}
function measure(view: HTMLElement, project: Project, zoom: number, list: Light[]) {
  const boxes: Box[] = [];
  const v = view.getBoundingClientRect();
  const scroll = view.querySelector<HTMLElement>(".timeline-scroll");
  const scrollLeft = scroll?.scrollLeft ?? 0;
  for (const l of list) {
    const color = agentColor(l.color);
    let found = 0;
    for (const t of l.targets) {
      if (t.kind === "word" || t.kind === "range") continue;
      if (t.gone) {
        const lane = laneFor(view, t.trackId);
        if (!lane || t.start === undefined || t.end === undefined) continue;
        const lr = lane.getBoundingClientRect();
        const x = lr.left + 144 + seconds(t.start) * zoom;
        const r = new DOMRect(x, lr.top + 6, Math.max(8, seconds(t.end - t.start) * zoom), Math.max(10, lr.height - 12));
        const b = visible(view, lane, r);
        if (b) { boxes.push({ key: `${l.key}:${t.id}`, phase: l.phase, color, ...b, gone: true }); found++; }
        continue;
      }
      const ids = t.kind === "motion" ? project.clips.filter((c) => c.motionId === t.id).map((c) => c.id) : [t.id!];
      const attr = t.kind === "zoom" ? "data-zoom-id" : "data-clip-id";
      for (const id of ids)
        view.querySelectorAll(`[${attr}="${esc(id)}"]`).forEach((el, i) => {
          const b = visible(view, el);
          if (b) { boxes.push({ key: `${l.key}:${id}:${i}`, phase: l.phase, color, ...b }); found++; }
        });
    }
    // Nothing on screen to mark (a setting, a cut, a frame being read): light the seconds instead.
    const range = l.targets.find((t) => t.kind === "range");
    if (!found && range?.start !== undefined && scroll) {
      const s = scroll.getBoundingClientRect(), ruler = scroll.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30;
      const left = s.left - v.left + 144 + seconds(range.start) * zoom - scrollLeft;
      const width = Math.max(3, seconds((range.end ?? range.start) - range.start) * zoom);
      if (left + width > s.left - v.left + 144 && left < s.right - v.left)
        boxes.push({ key: `${l.key}:range`, phase: l.phase, color, left, top: s.top - v.top + ruler, width, height: v.bottom - s.top - ruler, range: true });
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
    const height = el.clientHeight, cursors: Cursor[] = [], tags: { x: number; y: number; w: number }[] = [];
    for (const { r, l } of cursorLights) {
      const b = mine.includes(l) ? boxes.filter((x) => x.key.startsWith(l.key + ":")).at(-1) : measure(el, project, zoom, [l]).at(-1);
      if (!b) continue;
      const tag = tagOf(r, l);
      const x = b.left + Math.min(b.width - 6, Math.max(10, b.width * 0.62)), y = b.top + Math.min(b.height - 4, b.height * 0.62);
      // Near the bottom the tag goes above the arrow; two tags never sit on each other.
      const up = y + 40 > height, w = tag.length * 6.6 + 34;
      let dy = 0;
      while (tags.some((t) => Math.abs(t.y - (y + dy)) < 20 && x < t.x + t.w && t.x < x + w) && Math.abs(dy) < 100) dy += up ? -20 : 20;
      tags.push({ x, y: y + dy, w });
      cursors.push({ id: r.id, color: agentColor(r.color ?? l.color), tag, client: r.client, x, y, phase: l.phase, pulse: l.key, up, dy });
    }
    if (grew) queueMicrotask(bump);
    setView((old) => (!boxes.length && !cursors.length && !old.boxes.length && !old.cursors.length ? old : { boxes, cursors }));
  };
  useLayoutEffect(() => paint.current(), [mine, cursorLights, zoom, project?.revision]);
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
    return () => { el.removeEventListener("scroll", again, true); window.removeEventListener("resize", again); ro.disconnect(); cancelAnimationFrame(frame); };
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
      {view.boxes.map((b) => (
        <i key={b.key} className={`al-box al-${b.phase}${b.gone ? " al-gone" : ""}${b.range ? " al-range" : ""}`}
          style={{ left: b.left, top: b.top, width: b.width, height: b.height, "--al": b.color } as React.CSSProperties} />
      ))}
      {view.cursors.map((c) => (
        <span key={c.id} className={`al-cursor al-${c.phase}${c.up ? " al-up" : ""}`} style={{ transform: `translate(${Math.round(c.x)}px, ${Math.round(c.y)}px)`, "--al": c.color, "--tag-dy": `${c.dy}px` } as React.CSSProperties}>
          <svg key={c.pulse} viewBox="0 0 16 16"><path d="M2 1.5 13.5 8 8 9.2 5.4 14.2Z" /></svg>
          <span className="al-tag"><AgentLogo name={c.client} />{c.tag}</span>
        </span>
      ))}
    </div>
  );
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
