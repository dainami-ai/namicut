/**
 * "Show me in NamiCut": NamiCut sits beside the window an agent's chat is in.
 * Pure placement rules and choices, so they can be tested without Electron or macOS.
 * Rectangles are global screen points, origin top-left (Electron's and the helper's convention).
 */
export type Rect = { x: number; y: number; w: number; h: number };
export type Side = "left" | "right";
/** tiled: placed side by side once, then both are normal windows; mini: a small player placed next to the chat. */
export type BesideMode = "tiled" | "mini";
export type BesideLayout = { ratio: number; side: Side };

export const RATIOS = [0.5, 0.6, 0.7] as const;
export const DEFAULT_LAYOUT: BesideLayout = { ratio: 0.6, side: "right" };
/** NamiCut's layout folds its panels when narrow, so it works down to this width. */
export const MIN_NAMI = { w: 640, h: 560 };
export const MIN_AGENT = { w: 320, h: 300 };
export const MINI = { w: 380, h: 460 };
const GAP = 8;

export function validLayout(value: unknown): BesideLayout {
  const v = (value ?? {}) as Partial<BesideLayout>;
  const ratio = typeof v.ratio === "number" && RATIOS.some((r) => Math.abs(r - v.ratio!) < 0.001) ? v.ratio : DEFAULT_LAYOUT.ratio;
  return { ratio, side: v.side === "left" ? "left" : "right" };
}

/** NamiCut takes `ratio` of the usable screen on `side`; the chat's window gets the rest. */
export function splitBounds(work: Rect, layout: BesideLayout) {
  const namiW = Math.max(Math.min(MIN_NAMI.w, work.w - MIN_AGENT.w), Math.min(work.w - MIN_AGENT.w, Math.round(work.w * layout.ratio)));
  const agentW = work.w - namiW;
  const nami: Rect = { x: layout.side === "right" ? work.x + agentW : work.x, y: work.y, w: namiW, h: work.h };
  const agent: Rect = { x: layout.side === "right" ? work.x : work.x + namiW, y: work.y, w: agentW, h: work.h };
  return { nami, agent };
}

/**
 * After the chat's window was moved: NamiCut takes exactly the space the window really left. Some apps
 * refuse to get narrower than their own minimum (the Claude app stops at 600 px), so never assume the
 * requested size. NamiCut never goes below MIN_NAMI.w; then the two overlap as little as possible.
 */
export function fillBeside(work: Rect, agent: Rect, side: Side): { nami: Rect; overlap: number } {
  let x: number, w: number;
  if (side === "right") {
    x = Math.min(Math.max(agent.x + agent.w, work.x), work.x + work.w - MIN_NAMI.w);
    w = work.x + work.w - x;
  } else {
    x = work.x;
    w = Math.max(Math.min(agent.x, work.x + work.w), work.x + MIN_NAMI.w) - work.x;
  }
  const overlap = Math.max(0, Math.min(x + w, agent.x + agent.w) - Math.max(x, agent.x));
  return { nami: { x, y: work.y, w, h: work.h }, overlap };
}

/**
 * Sizes that would look the same as a smaller one because the chat's app won't get narrower: the first
 * size it can't fully reach still works ("as big as it goes"), the bigger ones are greyed out.
 */
export function blockedRatios(work: Rect, minAgentW: number | undefined) {
  if (!minAgentW) return [];
  const short = RATIOS.filter((r) => splitBounds(work, { ratio: r, side: "right" }).agent.w < minAgentW - 2);
  return short.slice(1);
}

/** A small player placed next to the chat window's outer edge, or inside its corner when there is no room. */
export function miniBounds(work: Rect, agent: Rect, side: Side): Rect {
  const y = clamp(agent.y, work.y, work.y + work.h - MINI.h);
  const outside = side === "right" ? agent.x + agent.w + GAP : agent.x - MINI.w - GAP;
  const x = clamp(outside, work.x, work.x + work.w - MINI.w);
  return { x, y, w: MINI.w, h: MINI.h };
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
