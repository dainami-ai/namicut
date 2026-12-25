import { splitBounds, miniBounds, fillBeside, blockedRatios, chooseHost, hostLabel, besideMessage, type Rect, type BesideLayout, type BesideMode, type HostApp } from "./beside";
import type { WindowHelper } from "./window-helper";

/** NamiCut's own window, as the controller needs it (Electron's BrowserWindow in the app). */
export type NamiWindow = {
  getBounds(): { x: number; y: number; width: number; height: number };
  setBounds(r: { x: number; y: number; width: number; height: number }, animate?: boolean): void;
  setMinimumSize(w: number, h: number): void;
  isMinimized(): boolean;
  restore(): void;
  showInactive(): void;
  isDestroyed(): boolean;
};
export type BesideDeps = {
  helper: WindowHelper;
  win: () => NamiWindow | undefined;
  /** The usable area (no menu bar or Dock) of the display a rectangle is on. */
  workAreaFor: (r: Rect) => Rect;
  trusted: (prompt: boolean) => boolean;
  emit: (event: Record<string, unknown>) => void;
  namiPids: number[];
  saveLayout: (layout: BesideLayout & { onlyNami?: boolean }) => Promise<void>;
  normalMinimum: { w: number; h: number };
};
export type Target = { library?: boolean; sessionId: string; client: string; video: string; connectorPid?: number; others?: { client: string; video: string }[] };
type State = { library?: boolean; sessionId: string; client: string; video: string; host: HostApp; label: string; mode: BesideMode; movedAgent: boolean };

const toRect = (b: { x: number; y: number; width: number; height: number }): Rect => ({ x: b.x, y: b.y, w: b.width, h: b.height });

/**
 * Places NamiCut beside the window an agent's chat is in, once, then lets go: afterwards both are
 * normal windows the user can move and resize freely. Asking again re-tiles. Only acts when a chat
 * asks ("show me in NamiCut") or the user presses Pull beside.
 */
export class BesideController {
  /** The chat NamiCut was last placed beside (kept so the menu can re-tile, swap or undo). */
  state: State | null = null;
  /** A request waiting for the user's first answer about moving other apps' windows. */
  ask: (Target & { host: HostApp; label: string }) | null = null;
  layout: BesideLayout;
  /** The user chose "Only move NamiCut": never ask macOS to move the agent's window. */
  onlyNami = false;
  /** False once the chat's app has no window on screen (closed, hidden or minimised); the Beside button hides. */
  hostVisible = true;
  private misses = 0;
  /** The narrowest each chat app agreed to be, learned when it refused a smaller size (by bundle id). */
  private agentMin = new Map<string, number>();
  /** Where NamiCut and each chat window were before NamiCut was first placed; Undo puts them back. */
  private origin: { nami: Rect; agents: Map<number, Rect> } | null = null;
  private poll: NodeJS.Timeout | null = null;

  constructor(private readonly d: BesideDeps, layout: BesideLayout & { onlyNami?: boolean }) {
    this.layout = { ratio: layout.ratio, side: layout.side };
    this.onlyNami = !!layout.onlyNami;
  }

  public() {
    const s = this.state, win = this.d.win();
    const minAgentW = s ? this.agentMin.get(s.host.bundleId || String(s.host.pid)) : undefined;
    const blocked = s && win && !win.isDestroyed() ? blockedRatios(this.d.workAreaFor(toRect(win.getBounds())), minAgentW) : [];
    return {
      active: !!s, library: !!s?.library, sessionId: s?.sessionId ?? "", host: s?.label ?? "", client: s?.client ?? "", mode: s?.mode ?? "",
      movedAgent: s?.movedAgent ?? false, blocked: [...blocked], minAgentW: minAgentW ?? 0, hostVisible: !!s && this.hostVisible, ratio: this.layout.ratio, side: this.layout.side,
      trusted: this.d.trusted(false), onlyNami: this.onlyNami,
      ask: this.ask ? { host: this.ask.label, client: this.ask.client, video: this.ask.video } : null,
    };
  }
  private changed() { this.d.emit({ type: "beside", beside: this.public() }); }
  private notice(text: string, actions: Record<string, unknown> = {}) { this.d.emit({ type: "besideNotice", text, ...actions }); }
  private save() { return this.d.saveLayout({ ...this.layout, onlyNami: this.onlyNami }); }

  /** The app the chat is in: walk up from the agent's connector process, else the app in front. */
  async hostFor(connectorPid?: number): Promise<HostApp | null> {
    const pick = (a: any): HostApp | null => (a && a.pid ? { pid: a.pid, name: a.name || "", bundleId: a.bundleId || "" } : null);
    const fromConnector = connectorPid ? pick(await this.d.helper.appForPid(connectorPid).catch(() => null)) : null;
    const frontmost = fromConnector ? null : pick(await this.d.helper.front().catch(() => null));
    return chooseHost({ fromConnector, frontmost, namiPids: this.d.namiPids });
  }

  /** "Show me in NamiCut": the caller has already put the target video on screen. */
  async show(t: Target): Promise<{ message: string; movedAgent: boolean; waiting?: boolean }> {
    const host = await this.hostFor(t.connectorPid);
    if (!host)
      return { message: `NamiCut is showing ${t.video}, but it couldn't tell which window your chat is in. Click into your chat and ask again.`, movedAgent: false };
    const label = hostLabel(host);
    if (!this.onlyNami && !this.d.trusted(false)) {
      this.ask = { ...t, host, label };
      this.revealNami();
      this.changed();
      return { message: `NamiCut is showing ${t.video}. It is asking you once whether it may move ${label} next to it.`, movedAgent: false, waiting: true };
    }
    return this.place({ ...t, host, label });
  }

  /** The user's answer to "Put NamiCut beside …?". */
  async answer(choice: "continue" | "only" | "cancel") {
    const ask = this.ask;
    if (!ask) return this.public();
    if (choice === "cancel") { this.ask = null; this.changed(); return this.public(); }
    if (choice === "only") {
      this.onlyNami = true;
      this.ask = null;
      await this.save();
      await this.place(ask);
      return this.public();
    }
    // Continue: macOS shows its own prompt (or the Accessibility list). Place as soon as it is allowed.
    if (this.d.trusted(true)) { this.ask = null; await this.place(ask); return this.public(); }
    if (this.poll) clearInterval(this.poll);
    const until = Date.now() + 180_000;
    this.poll = setInterval(() => {
      if (this.ask !== ask || Date.now() > until) { clearInterval(this.poll!); this.poll = null; return; }
      if (!this.d.trusted(false)) return;
      clearInterval(this.poll!); this.poll = null;
      this.ask = null;
      void this.place(ask).catch((e) => this.notice(e.message));
    }, 1000);
    this.changed();
    return this.public();
  }

  private async place(t: Target & { host: HostApp; label: string }, mode: BesideMode = "tiled") {
    const win = this.d.win();
    if (!win || win.isDestroyed()) throw new Error("NamiCut's window is closed.");
    const previous = this.state;
    const namiNow = toRect(win.getBounds());
    const move = !this.onlyNami && this.d.trusted(false);
    let agentFrame: Rect | undefined;
    if (move) {
      const w = await this.d.helper.window(t.host.pid).catch((e) => {
        if (e.code === "no-window") throw new Error(`${t.label} has no window open. Open it, then ask again.`);
        throw e;
      });
      if (w.fullScreen) throw new Error(`${t.label} is full screen. Leave full screen there, then ask again.`);
      agentFrame = w.frame;
    }
    if (!this.origin) this.origin = { nami: namiNow, agents: new Map() };
    if (move && agentFrame && !this.origin.agents.has(t.host.pid)) this.origin.agents.set(t.host.pid, agentFrame);
    this.state = { library: t.library, sessionId: t.sessionId, client: t.client, video: t.video, host: t.host, label: t.label, mode, movedAgent: move };
    this.hostVisible = true;
    this.misses = 0;
    await this.arrange(agentFrame ?? namiNow);
    this.changed();
    const message = besideMessage({ host: t.label, video: t.video, movedAgent: move, others: t.others });
    const back = previous && previous.sessionId !== t.sessionId ? { backSessionId: previous.sessionId, backLabel: previous.label } : {};
    this.notice(move ? message : `${message} Drag ${t.label} to the other side, or hold ⌥ and click its green button → Left & Right.`, { undo: true, ...back });
    return { message, movedAgent: move };
  }

  /** Is the chat's app still showing a window? Cheap: the window list needs no permission. */
  async checkHost() {
    const s = this.state;
    if (!s) return;
    const a = await this.d.helper.appForPid(s.host.pid).catch(() => undefined);
    if (a === undefined || this.state !== s) return;
    const visible = !!a.pid && (a.windows?.length ?? 0) > 0;
    // Hide only after two misses in a row, so a window briefly off screen doesn't make the button blink.
    this.misses = visible ? 0 : this.misses + 1;
    const next = visible || (this.misses < 2 && !!a.pid);
    if (next !== this.hostVisible) { this.hostVisible = next; this.changed(); }
  }

  /** Places the two windows once for the current mode. Nothing is watched or followed afterwards. */
  private async arrange(around?: Rect) {
    const s = this.state, win = this.d.win();
    if (!s || !win) return;
    const current = s.movedAgent ? (await this.d.helper.window(s.host.pid).catch(() => null))?.frame : undefined;
    const work = this.d.workAreaFor(current ?? around ?? toRect(win.getBounds()));
    if (s.mode === "mini") {
      win.setMinimumSize(320, 300);
      this.setNami(miniBounds(work, current ?? work, this.layout.side));
      return;
    }
    const { nami, agent } = splitBounds(work, this.layout);
    // NamiCut's layout works down to MIN_NAMI.w, so let the window go that small while tiled.
    win.setMinimumSize(Math.min(this.d.normalMinimum.w, nami.w), this.d.normalMinimum.h);
    if (!s.movedAgent) { this.setNami(nami); return; }
    // Move the chat first, then take exactly the space it really left (apps can refuse to shrink).
    const moved = await this.d.helper.move(s.host.pid, agent).catch((e) => { this.notice(e.message); return null; });
    const actual = moved?.frame;
    if (!actual || !(actual.w > 0)) { this.setNami(nami); return; }
    const key = s.host.bundleId || String(s.host.pid);
    if (actual.w > agent.w + 2) this.agentMin.set(key, Math.max(actual.w, this.agentMin.get(key) ?? 0));
    const fit = fillBeside(work, actual, this.layout.side);
    win.setMinimumSize(Math.min(this.d.normalMinimum.w, fit.nami.w), this.d.normalMinimum.h);
    this.setNami(fit.nami);
    if (fit.overlap > 2) this.notice(`${s.label} can't get narrower than ${Math.round(actual.w)} px, so the windows overlap a little. Try a smaller size or the Mini player.`);
  }

  private setNami(r: Rect) {
    const win = this.d.win();
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }, false);
    win.showInactive();
  }
  private revealNami() {
    const win = this.d.win();
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.showInactive(); }
  }

  /** Menu actions: size, mini player, swap sides, undo, done. */
  async set(op: { ratio?: number; mode?: BesideMode; retile?: boolean; swap?: boolean; detach?: boolean; undo?: boolean; onlyNami?: boolean }) {
    if (typeof op.onlyNami === "boolean") { this.onlyNami = op.onlyNami; await this.save(); }
    if (op.swap) this.layout.side = this.layout.side === "right" ? "left" : "right";
    if (op.ratio && op.ratio >= 0.5 && op.ratio <= 0.7) {
      // A size the chat's app can't reach looks the same as the first one it can't: use that one.
      const blocked = (this.public().blocked as number[]) ?? [];
      const ratio = blocked.some((r) => Math.abs(r - op.ratio!) < 0.01) ? Math.min(...blocked) - 0.1 : op.ratio;
      this.layout.ratio = Math.round(ratio * 10) / 10;
    }
    if (op.swap || op.ratio) await this.save();
    if (op.ratio && this.state) this.state.mode = "tiled";
    const s = this.state;
    if (op.undo && s) {
      const origin = this.origin;
      this.detach();
      if (origin) {
        this.setNami(origin.nami);
        for (const [pid, frame] of origin.agents) await this.d.helper.move(pid, frame).catch(() => {});
      }
      return this.public();
    }
    if (op.detach) { this.detach(); return this.public(); }
    if (s && (op.mode || op.retile || op.swap || op.ratio)) {
      if (op.mode) s.mode = op.mode;
      await this.arrange();
    }
    this.changed();
    return this.public();
  }

  /** Forget the chat NamiCut was placed beside; NamiCut becomes a normal window at its normal size. */
  detach(note?: string) {
    const s = this.state;
    if (!s) return;
    this.state = null;
    this.origin = null;
    const win = this.d.win();
    if (win && !win.isDestroyed()) {
      const b = toRect(win.getBounds()), work = this.d.workAreaFor(b);
      const w = Math.min(work.w, Math.max(b.w, this.d.normalMinimum.w)), h = Math.min(work.h, Math.max(b.h, this.d.normalMinimum.h));
      const x = Math.max(work.x, Math.min(b.x, work.x + work.w - w)), y = Math.max(work.y, Math.min(b.y, work.y + work.h - h));
      win.setMinimumSize(this.d.normalMinimum.w, this.d.normalMinimum.h);
      if (w !== b.w || h !== b.h || x !== b.x || y !== b.y) win.setBounds({ x, y, width: w, height: h }, false);
    }
    if (note) this.notice(note);
    this.changed();
  }

  /** The session NamiCut sits beside went away (Stop, closed chat): leave the windows where they are. */
  sessionGone(sessionId: string) {
    if (this.state?.sessionId === sessionId) { this.state.sessionId = ""; this.changed(); }
  }

  stop() {
    if (this.poll) clearInterval(this.poll);
    this.d.helper.stop();
  }
}
