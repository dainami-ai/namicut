/**
 * "Show me in NamiCut": NamiCut sits beside the window an agent's chat is in.
 * Pure placement rules and choices, so they can be tested without Electron or macOS.
 * Rectangles are global screen points, origin top-left (Electron's and the helper's convention).
 */
export type Rect = { x: number; y: number; w: number; h: number };
export type Side = "left" | "right";
/** snapped: the two windows share the screen; attached: NamiCut follows the agent window wherever it goes; mini: a small player docked to the agent window. */
export type BesideMode = "snapped" | "attached" | "mini";
export type BesideLayout = { ratio: number; side: Side };

export const RATIOS = [0.5, 0.6, 0.7] as const;
export const DEFAULT_LAYOUT: BesideLayout = { ratio: 0.6, side: "right" };
export const MIN_NAMI = { w: 460, h: 360 };
export const MIN_AGENT = { w: 320, h: 300 };
export const MINI = { w: 380, h: 460 };
const GAP = 8;

export function validLayout(value: unknown): BesideLayout {
  const v = (value ?? {}) as Partial<BesideLayout>;
  const ratio = typeof v.ratio === "number" && v.ratio >= 0.3 && v.ratio <= 0.8 ? v.ratio : DEFAULT_LAYOUT.ratio;
  return { ratio, side: v.side === "left" ? "left" : "right" };
}

/** NamiCut takes `ratio` of the usable screen area on `side`; the agent window gets the rest. */
export function splitBounds(work: Rect, layout: BesideLayout) {
  const namiW = Math.max(MIN_NAMI.w, Math.min(work.w - MIN_AGENT.w, Math.round(work.w * layout.ratio)));
  const agentW = work.w - namiW;
  const nami: Rect = { x: layout.side === "right" ? work.x + agentW : work.x, y: work.y, w: namiW, h: work.h };
  const agent: Rect = { x: layout.side === "right" ? work.x : work.x + namiW, y: work.y, w: agentW, h: work.h };
  return { nami, agent };
}

/** While snapped, the user resized NamiCut: the agent window fills what is left. */
export function fillRest(work: Rect, nami: Rect, side: Side): Rect {
  if (side === "right") {
    const w = Math.max(MIN_AGENT.w, nami.x - work.x);
    return { x: work.x, y: work.y, w, h: work.h };
  }
  const x = nami.x + nami.w;
  return { x, y: work.y, w: Math.max(MIN_AGENT.w, work.x + work.w - x), h: work.h };
}

/** The ratio the user chose by dragging NamiCut's edge, snapped to a nearby preset. */
export function ratioOf(work: Rect, nami: Rect) {
  const raw = Math.min(0.8, Math.max(0.3, nami.w / work.w));
  const near = RATIOS.find((r) => Math.abs(r - raw) < 0.02);
  return near ?? Math.round(raw * 100) / 100;
}

/** NamiCut stuck to the agent window's side, kept on the screen. Height follows the agent window. */
export function attachedBounds(work: Rect, agent: Rect, namiWidth: number, side: Side): Rect {
  const h = Math.max(MIN_NAMI.h, Math.min(agent.h, work.h));
  const y = clamp(agent.y, work.y, work.y + work.h - h);
  if (side === "right") {
    const x = agent.x + agent.w;
    const w = Math.max(MIN_NAMI.w, Math.min(namiWidth, work.x + work.w - x));
    return { x: Math.min(x, work.x + work.w - w), y, w, h };
  }
  const w = Math.max(MIN_NAMI.w, Math.min(namiWidth, agent.x - work.x));
  return { x: Math.max(work.x, agent.x - w), y, w, h };
}

/** A small player docked to the agent window's outer edge, or inside its corner when there is no room. */
export function miniBounds(work: Rect, agent: Rect, side: Side): Rect {
  const y = clamp(agent.y, work.y, work.y + work.h - MINI.h);
  const outside = side === "right" ? agent.x + agent.w + GAP : agent.x - MINI.w - GAP;
  const x = clamp(outside, work.x, work.x + work.w - MINI.w);
  return { x, y, w: MINI.w, h: MINI.h };
}

/** True when a window change came from us (within a few points of what we asked for). */
export function sameRect(a: Rect | undefined, b: Rect | undefined, tolerance = 4) {
  return !!a && !!b && Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.w - b.w) <= tolerance && Math.abs(a.h - b.h) <= tolerance;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type HostApp = { pid: number; name: string; bundleId: string };

/**
 * Which app the user's chat is in. The connector process belongs to the agent, so walking up from
 * it finds the app hosting the chat (Terminal, the Codex app, Cloudroom…). Without that, the app in
 * front when the agent asked is where the user typed. NamiCut itself never counts.
 */
export function chooseHost(input: { fromConnector?: HostApp | null; frontmost?: HostApp | null; namiPids: number[] }): HostApp | null {
  const usable = (a?: HostApp | null) => (a && a.pid > 0 && !input.namiPids.includes(a.pid) ? a : null);
  return usable(input.fromConnector) ?? usable(input.frontmost);
}

/** A friendlier label for an app: "Terminal", "Codex", "Cloudroom". */
export function hostLabel(app: Pick<HostApp, "name" | "bundleId"> | null | undefined) {
  if (!app) return "";
  if (app.bundleId === "com.apple.Terminal") return "Terminal";
  if (app.bundleId === "com.googlecode.iterm2") return "iTerm";
  return app.name || app.bundleId || "";
}

/** One short sentence for the agent and the notice; `others` are agents still working on other videos. */
export function besideMessage(o: { host: string; video: string; movedAgent: boolean; others?: { client: string; video: string }[] }) {
  let text = o.movedAgent
    ? `NamiCut is beside ${o.host}, showing ${o.video}.`
    : `NamiCut is showing ${o.video} on one side of the screen. ${o.host} was not moved.`;
  const other = o.others?.[0];
  if (other) text += ` ${other.client} is still editing ${other.video}.`;
  return text;
}
