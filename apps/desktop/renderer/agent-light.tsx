import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { seconds, type Project } from "../../../packages/project-core/index";
import { planMoves, traceBlock, type CursorPoint, type Act, type Job, type Moves } from "./agent-moves";
import { AgentLogo, isWorking, type AgentRow } from "./agents-ui";
import "./agent-light.css";

/**
 * Agent light: an agent's edit plays on the timeline as if its cursor made it. The cursor lands, the block grows out of
 * it, a cut is sliced, a deleted block shrinks away. The edit itself is already saved and in the project: the blocks
 * are drawn in their new place and only arrive with an animation, so nothing ever waits for it.
 * Settings → Agent light turns it off.
 */

/** Eight agent colours, bright enough on the dark editor and apart from the clip colours (gold, coral, mustard, green, blue, violet). */
export const AGENT_COLORS = ["#ff9f5a", "#6cb4ff", "#5ee0a0", "#ff7ad9", "#ffe066", "#b79cff", "#4ee6e6", "#ff6b6b"];
export const agentColor = (index?: number) => AGENT_COLORS[(((index ?? 0) % 8) + 8) % 8];
/** One agent alone (or helpers that share its connection, which the app can't tell apart): the colour is the job. */
const JOB_COLORS: Record<Job, string> = { Graphics: AGENT_COLORS[0], "B-roll": AGENT_COLORS[1], Cuts: AGENT_COLORS[2], Captions: AGENT_COLORS[3], Layout: AGENT_COLORS[4], Sound: AGENT_COLORS[5], Effects: AGENT_COLORS[6] };

/** Agent rows as the app sends them (03a adds label/colour; 03b adds area, team and helper name). */
export type LightRow = AgentRow & {
  label?: string;
  color?: number;
  area?: { start: number; end: number; name?: string; partId?: string };
  team?: { code: string; name: string; lead: boolean };
  helperName?: string;
};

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

/** Settings row: one switch, same look as "Update automatically". */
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

// ---- Edits: who made them comes with the project they are in (main.ts `made`), what they did is read from the project.
export type MadeEdit = { projectId: string; revision: number; by: { id: string; client: string; name: string; color: number; named: boolean } | null; items: string[] };
type Who = { key: string; name: string; client: string; color: string };
type Batch = { projectId: string; who: Who; moves: Moves; ghosts: Map<string, Ghost> };
/** A block as it looked before the edit, for what an edit takes away. */
type Ghost = { node: HTMLElement; lane: HTMLElement; width: number };
let heard: MadeEdit[] = [], waiting: Batch[] = [], stages = 0;
/** Blocks one edit animates; the rest of a big one is just there. */
const MOST = 60;

/** User edits are already visible under the pointer. Keep external edits until the saved project reaches the screen. */
export function hearEdits(made: MadeEdit | undefined) {
  if (made && (made.by || navigator.userActivation?.isActive === false)) heard.push(made);
}
const whoFor = (m: MadeEdit, job: Job): Who =>
  m.by?.named ? { key: m.by.id, name: m.by.name, client: m.by.client, color: agentColor(m.by.color) }
    : { key: (m.by?.id ?? "app") + ":" + job, name: job, client: m.by?.client ?? "", color: JOB_COLORS[job] };
/** The project on screen changes from `before` to `after`: called just before React draws it. */
export function edited(before: Project | null | undefined, after: Project | null | undefined) {
  if (before === after || !heard.length) return;
  heard = heard.filter((m) => m.projectId === after?.id);
  const made = after ? heard.filter((m) => m.revision <= after.revision) : heard;
  heard = after ? heard.filter((m) => m.revision > after.revision) : [];
  if (!made.length || !before || !after || before.id !== after.id || !stages || !lightOn()) return;
  const { acts, slides, words } = planMoves(before, after);
  const groups = new Map<string, Batch>();
  const owners = new Map<string, MadeEdit>();
  if (made.length > 1) for (const edit of made) for (const id of edit.items) owners.set(id, edit);
  for (const act of acts) {
    // Edits that arrived together: each block belongs to the last one that touched it.
    let by: MadeEdit | undefined;
    for (const id of act.ids) {
      const owner = owners.get(id);
      if (owner && (!by || owner.revision > by.revision)) by = owner;
    }
    const who = whoFor(by ?? made.at(-1)!, act.job);
    const batch: Batch = groups.get(who.key) ?? { projectId: after.id, who, moves: { acts: [], slides: new Map(), words: [] }, ghosts: new Map() };
    groups.set(who.key, batch);
    batch.moves.acts.push(act);
    if (act.kind === "remove" || act.gone) { const g = batch.ghosts.size < 12 ? copyBlock(act.ids[0]) : null; if (g) batch.ghosts.set(act.ids[0], g); }
  }
  const list = [...groups.values()];
  if (list.length) list[0].moves.slides = slides;
  if (words.length) markWords(words, whoFor(made.at(-1)!, "Captions").color);
  waiting.push(...list);
}
/** What a block looks like now, pictures and all. */
function copyBlock(id: string): Ghost | null {
  const el = [...document.querySelectorAll<HTMLElement>(`.timeline-viewport [data-clip-id="${CSS.escape(id)}"]`)].find((e) => e.offsetHeight);
  if (!el?.parentElement) return null;
  const node = el.cloneNode(true) as HTMLElement, from = el.querySelectorAll("canvas"), to = node.querySelectorAll("canvas");
  from.forEach((c, i) => { if (c.width && c.height) { to[i].width = c.width; to[i].height = c.height; to[i].getContext("2d")?.drawImage(c, 0, 0); } });
  for (const a of ["data-clip-id", "data-agent-item", "role", "tabindex", "title", "aria-label", "aria-pressed"]) node.removeAttribute(a);
  node.querySelectorAll(".al-wash, .al-edge").forEach((n) => n.remove());
  node.classList.remove("selected");
  node.classList.add("al-ghost");
  node.setAttribute("aria-hidden", "true");
  node.inert = true;
  return { node, lane: el.parentElement, width: el.offsetWidth };
}
/** Transcript words an agent changed take its colour for a moment (the transcript scrolls on its own). */
function markWords(ids: string[], color: string) {
  requestAnimationFrame(() => {
    for (const id of ids.slice(0, 200)) document.querySelectorAll<HTMLElement>(`.transcript [data-word-id="${CSS.escape(id)}"]`).forEach((w) => {
      w.style.setProperty("--al", color);
      w.dataset.agentLight = "";
      setTimeout(() => { delete w.dataset.agentLight; w.style.removeProperty("--al"); }, 3200);
    });
  });
}

// ---- Who is on this video
const nameOf = (r: LightRow) => r.label || r.client;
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

// ---- Player
const FLY = 200, GROW = 260, FADE = 480, STAY = 900, LEAVE = 240, MARKER = 1900;
const OUT = "cubic-bezier(.22, 1, .36, 1)", BOTH = "cubic-bezier(.65, 0, .35, 1)";

/** One cursor's trip. Points are in its scrolling strip, so it scrolls with the blocks. */
type Flight = { id: number; who: Who; host: HTMLElement; points: CursorPoint[]; tagY: number; flip: boolean; from?: { x: number; y: number }; free: number; gone: number };
type Marker = { key: string; who: Who; side: "left" | "right"; count: number; start: number; until: number; beat: number };
let flights = 0;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wash = (el: HTMLElement, color: string, delay: number, hold: number, edge = 0) => {
  const w = document.createElement("i");
  w.className = "al-wash";
  w.style.setProperty("--al", color);
  el.append(w);
  w.animate([{ opacity: 1 }, { opacity: 1, offset: hold / (hold + FADE) }, { opacity: 0 }], { delay, duration: hold + FADE }).finished.catch(() => {}).then(() => w.remove());
  if (!edge) return;
  const e = document.createElement("i");
  e.className = "al-edge";
  e.style.setProperty("--al", color);
  el.append(e);
  e.animate([{ opacity: 1, translate: "0" }, { opacity: 1, translate: `${edge}px 0` }], { delay, duration: hold, easing: OUT }).finished.catch(() => {}).then(() => e.remove());
};

/** Plays the waiting edits on the blocks React just drew. Reads the layout once, then only starts animations. */
function play(view: HTMLElement, zoom: number, batches: Batch[], flying: Flight[]) {
  const now = performance.now(), still = calm(), out: Flight[] = [], far: Marker[] = [];
  const scroll = view.querySelector<HTMLElement>(".timeline-scroll");
  if (!scroll) return { flights: out, far };
  const blocks = new Map<string, HTMLElement>();
  view.querySelectorAll<HTMLElement>("[data-clip-id], [data-zoom-id], [data-agent-item]").forEach((el) => {
    for (const id of [el.dataset.clipId, el.dataset.zoomId, el.dataset.agentItem]) if (id && !blocks.has(id) && el.offsetHeight) blocks.set(id, el);
  });
  const strips = new Map<HTMLElement, { host: HTMLElement; box: DOMRect; top: number; hostBox: DOMRect }>();
  const stripOf = (el: HTMLElement) => {
    const scroll = el.closest<HTMLElement>(".timeline-scroll, .timeline-layout-scroll");
    if (!scroll) return null;
    let s = strips.get(scroll);
    if (!s) {
      const host = scroll.querySelector<HTMLElement>(".timeline-content, .layout-timeline-content") ?? scroll, box = scroll.getBoundingClientRect();
      strips.set(scroll, s = { host, box, top: box.top + (scroll.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 0), hostBox: host.getBoundingClientRect() });
    }
    return s;
  };
  const px = (us: number) => seconds(us) * zoom, slid = new Set<string>();
  for (const { who, moves, ghosts } of batches) {
    // Where each act shows. One that is out of view only counts on the marker at that side.
    const seen: { act: Act; els: HTMLElement[]; ghost?: Ghost; left: number; right: number; y: number; h: number; host: HTMLElement }[] = [];
    const hidden = { left: 0, right: 0 }, near = { left: { start: 0 }, right: { start: 0 } };
    for (const act of moves.acts) {
      const ghost = ghosts.get(act.ids[0]), els = [...new Set(act.ids.flatMap((id) => blocks.get(id) ?? []))];
      const lead = els[0] ?? ghost?.lane, strip = lead ? stripOf(lead) : null;
      const wide = act.gone ?? 0;
      let left = act.start === null ? 0 : 144 + px(act.start), right = act.end === null ? 0 : 144 + px(act.end + wide);
      const box = els[0]?.getBoundingClientRect();
      if (strip && box && act.start === null) { left = box.left - strip.hostBox.left; right = box.right - strip.hostBox.left; }
      const shift = scroll.scrollLeft, side = right <= shift + 146 ? "left" : left >= shift + scroll.clientWidth - 2 ? "right" : null;
      const row = box ?? ghost?.lane.getBoundingClientRect();
      if (side || !strip || !row) {
        if (side) { if (!hidden[side]++ || side === "left") near[side] = { start: act.start ?? 0 }; }
        continue;
      }
      if (seen.length < MOST) seen.push({ act, els, ghost, left, right, y: row.top - strip.hostBox.top, h: row.height, host: strip.host });
    }
    for (const side of ["left", "right"] as const) if (hidden[side])
      far.push({ key: who.key + side, who, side, count: hidden[side], ...near[side], until: now + MARKER, beat: 1 });

    const few = seen.length <= 6, grow = seen.length < 2 ? GROW : Math.max(150, GROW - 20 * seen.length), gap = Math.min(grow * .6, 480 / Math.max(1, seen.length));
    const land = still ? 0 : FLY, trips = new Map<HTMLElement, CursorPoint[]>();
    let first = Infinity;
    seen.forEach(({ act, els, ghost, left, right, y, h, host }, i) => {
      const at = land + i * gap, color = who.color, mid = y + h * .5, trip = trips.get(host) ?? [];
      trips.set(host, trip);
      const go = (from: number, to: number, time = grow) => traceBlock(trip, { x: from, y: mid, at, press: true }, { x: to, y: mid, at: at + time });
      const shrink = (ghost: Ghost, a: number, b: number, delay: number) => {
        // Only the part that goes, a..b (px in the block), closes to its left.
        ghost.lane.append(ghost.node);
        const rest = Math.max(0, ghost.width - b);
        const box = (r: number) => `inset(0 ${r}px 0 ${a}px round 5px)`;
        ghost.node.animate([{ clipPath: box(rest) }, { clipPath: box(rest + b - a) }], { delay, duration: still ? 1 : GROW, easing: BOTH, fill: "both" })
          .finished.catch(() => {}).then(() => ghost.node.remove());
        const w = document.createElement("i");
        w.className = "al-wash";
        w.style.setProperty("--al", color);
        ghost.node.append(w);
        w.animate([{ opacity: 0 }, { opacity: 1 }], { delay: delay - 90, duration: 90, fill: "both" });
      };
      if (act.kind !== "change" && act.kind !== "move" && act.kind !== "add") first = Math.min(first, at + (act.kind === "cut" ? 120 : 0));
      else if (act.kind === "add") first = Math.min(first, at);
      if (act.kind === "add" || (act.kind === "trim" && !act.gone)) {
        const head = act.edge === "start", part = act.was ? Math.min(1, act.was / Math.max(1, act.end! - act.start!)) : 0;
        for (const el of els) {
          const start = `${(1 - part) * 100}%`;
          if (!still) el.animate([{ clipPath: head ? `inset(-1px -1px -1px ${start} round 5px)` : `inset(-1px ${start} -1px -1px round 5px)` }, { clipPath: "inset(-1px -1px -1px -1px round 5px)" }], { delay: at, duration: grow, easing: OUT, fill: "backwards" });
          wash(el, color, at, grow, few && !part && !still ? right - left : 0);
        }
        if (head) go(left + (right - left) * (1 - part), left); else go(left + (right - left) * part, right);
      } else if (act.kind === "remove" || act.kind === "trim") {
        if (ghost) {
          const whole = ghost.width, gone = act.gone ? px(act.gone) : whole;
          shrink(ghost, act.kind === "remove" ? 0 : act.edge === "start" ? 0 : whole - gone, act.kind === "remove" || act.edge !== "start" ? whole : gone, at);
          const to = act.kind === "remove" || act.edge === "start" ? left : right - gone;
          go(to + gone, to, GROW);
        } else go(left, left);
      } else if (act.kind === "cut") {
        const line = document.createElement("i"), lane = els[0]?.parentElement;
        line.className = "al-slice";
        line.style.cssText = `--al:${color};left:${left - 1}px;top:${(els[0]?.offsetTop ?? 0) - 3}px;height:${h + 6}px`;
        lane?.append(line);
        line.animate([{ opacity: 1, scale: "1 0" }, { opacity: 1, scale: "1 1", offset: .3, easing: "linear" }, { opacity: 0, scale: "1 1" }], { delay: at, duration: 500, easing: OUT }).finished.catch(() => {}).then(() => line.remove());
        if (!still) els.forEach((el, k) => el.animate([{ translate: "0" }, { translate: `${k ? 3 : -3}px 0`, offset: .25 }, { translate: "0" }], { delay: at + 120, duration: GROW, easing: "ease-out", composite: "add" }));
        if (act.gone && ghost) { const a = left - parseFloat(ghost.node.style.left); shrink(ghost, a, a + px(act.gone), at + 120); }
        traceBlock(trip, { x: left, y, at, press: true }, { x: left, y: mid, at: at + 150 });
      } else {
        if (act.kind === "move" && !still) for (const el of els) el.animate([{ translate: `${px(act.was! - act.start!)}px 0`, zIndex: 4 }, { translate: "0 0", zIndex: 4 }], { delay: at, duration: grow, easing: BOTH, fill: "backwards", composite: "add" });
        for (const el of els) wash(el, color, at, act.kind === "move" ? grow : 120);
        if (act.kind === "move") go(144 + px(act.was!) + Math.min(24, (right - left) / 2), left + Math.min(24, (right - left) / 2));
        else { const x = Math.max(left + Math.min(24, (right - left) / 2), 150 + scroll.scrollLeft); go(x, x, 120); }
      }
    });
    // What comes after an edit waits for it, then closes up (or makes room) with it.
    if (!still && Number.isFinite(first)) for (const [id, was] of moves.slides) {
      const el = blocks.get(id), d = px(was);
      if (!el || slid.has(id) || Math.abs(d) < .5 || Math.abs(d) > scroll.clientWidth) continue;
      slid.add(id);
      el.animate([{ translate: `${d}px 0` }, { translate: "0 0" }], { delay: first, duration: GROW, easing: BOTH, fill: "backwards", composite: "add" });
    }
    for (const [host, points] of trips) {
      const last = points.at(-1)!.at, free = now + last;
      // The same cursor goes on if it is done; an edit that lands while it works gets a cursor of its own.
      const same = flying.find((f) => f.who.key === who.key && f.host === host && f.free <= now && f.gone - LEAVE > now && !out.some((o) => o.id === f.id));
      const rest = same?.points.at(-1);
      // Keep adjacent name tags apart and put the tag beside the arrow on a short fixed lane.
      const tip = points.at(-1)!, strip = stripOf(host)!;
      const flip = tip.x > strip.box.right - strip.hostBox.left - 134;
      const low = strip.top - strip.hostBox.top, high = strip.box.bottom - strip.hostBox.top;
      const occupied = [...flying, ...out].filter(f => f.host === host && f.id !== same?.id && f.gone > now);
      const tagY = [12, -22, 31, -41].find(offset => {
        const y = tip.y + offset;
        return y >= low && y + 16 <= high && occupied.every(f => {
          const other = f.points.at(-1)!;
          return Math.abs(other.y + f.tagY - y) >= 18 || Math.abs(other.x - tip.x) >= 112;
        });
      }) ?? Math.max(low - tip.y, Math.min(12, high - tip.y - 18));
      out.push({ id: same?.id ?? ++flights, who, host, points, tagY, flip, ...(rest ? { from: { x: rest.x, y: rest.y } } : {}), free, gone: free + STAY + LEAVE });
    }
  }
  return { flights: out, far };
}

export function AgentLightTimeline({ project, zoom, onJump }: { project?: Project | null; zoom: number; onJump: (start: number) => void }) {
  const on = useAgentLightOn(), root = useRef<HTMLDivElement>(null);
  const [cursors, setCursors] = useState<Flight[]>([]);
  const [markers, setMarkers] = useState<Marker[]>([]);
  const flying = useRef(cursors);
  flying.current = cursors;
  useEffect(() => { stages++; return () => { if (!--stages) { waiting = []; heard = []; } }; }, []);
  // Another zoom or video: the trips' places no longer fit.
  useLayoutEffect(() => { setCursors([]); setMarkers([]); }, [zoom, project?.id, on]);
  useLayoutEffect(() => {
    const view = root.current?.parentElement, now = performance.now();
    const batches = waiting.filter((b) => b.projectId === project?.id);
    waiting = [];
    if (!view || !batches.length || !on) return;
    const { flights: next, far } = play(view, zoom, batches, flying.current);
    if (next.length) setCursors((old) => [...old.filter((f) => f.gone > now && !next.some((n) => n.id === f.id)), ...next]);
    if (far.length) setMarkers((old) => far.reduce((list, m) => {
      const same = list.find((x) => x.key === m.key && x.until > now);
      return [...list.filter((x) => x.key !== m.key && x.until > now), same ? { ...m, count: same.count + m.count, beat: same.beat + 1 } : m];
    }, old));
  }, [project]);
  const ends = Math.min(...cursors.map((f) => f.gone), ...markers.map((m) => m.until));
  useEffect(() => {
    if (!Number.isFinite(ends)) return;
    const t = setTimeout(() => { const now = performance.now(); setCursors((old) => old.filter((f) => f.gone > now)); setMarkers((old) => old.filter((m) => m.until > now)); }, Math.max(0, ends - performance.now()) + 10);
    return () => clearTimeout(t);
  }, [ends, cursors, markers]);
  if (!on || !project) return null;
  const taken = { left: 0, right: 0 };
  return (
    <div className="al-layer" ref={root}>
      {cursors.map((f) => createPortal(<Cursor key={f.id} flight={f} />, f.host, String(f.id)))}
      {markers.map((m) => {
        const y = 44 + 24 * taken[m.side]++;
        return <button key={m.key} className={`al-far al-far-${m.side}`} style={{ "--al": m.who.color, top: y - 10 } as React.CSSProperties}
          aria-label={`Show ${m.count} ${m.count === 1 ? "edit" : "edits"} by ${m.who.name}`} onClick={() => { setMarkers((old) => old.filter((x) => x.key !== m.key)); onJump(m.start); }}>
          {m.who.client && <AgentLogo name={m.who.client} />}<span>{m.who.name}</span><b key={m.beat}>{m.count}</b>
          <svg viewBox="0 0 6 10" aria-hidden="true"><path d="M1 1l4 4-4 4" /></svg>
        </button>;
      })}
    </div>
  );
}

function Cursor({ flight: f }: { flight: Flight }) {
  const el = useRef<HTMLSpanElement>(null), arrow = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const last = f.points.at(-1)!, first = f.points[0], total = last.at + STAY + LEAVE;
    const spot = (p: { x: number; y: number }) => `${p.x}px ${p.y}px`, from = f.from ?? { x: first.x - 64, y: first.y - 46 };
    const still = calm();
    const steps: Keyframe[] = still ? [{ translate: spot(last), opacity: 1, offset: 0 }]
      : [{ translate: spot(from), opacity: f.from ? 1 : 0, offset: 0, easing: BOTH }, ...f.points.map((p) => ({ translate: spot(p), opacity: 1, offset: p.at / total, easing: p.press ? OUT : BOTH }))];
    const trip = node.animate([...steps, { translate: spot(last), opacity: 1, offset: (total - LEAVE) / total }, { translate: spot(last), opacity: 0, offset: 1 }], { duration: total, fill: "both" });
    const taps = still ? [] : f.points.filter((p) => p.press).slice(0, 8).map((p) =>
      arrow.current!.animate([{ scale: 1 }, { scale: .72 }, { scale: 1 }], { delay: p.at, duration: 150 }));
    return () => { trip.cancel(); taps.forEach((t) => t.cancel()); };
  }, [f]);
  return <span ref={el} aria-hidden="true" className="al-cursor" style={{ "--al": f.who.color } as React.CSSProperties}>
    <svg ref={arrow} className="al-arrow" viewBox="0 0 16 16"><path d="M2 1.5 13.5 8 8 9.2 5.4 14.2Z" /></svg>
    <span className="al-tag" style={{ top: f.tagY, ...(f.flip ? { left: "auto", right: 6 } : {}) }}>{f.who.client && <AgentLogo name={f.who.client} />}{f.who.name}</span>
  </span>;
}
