import {
  splitBounds, fillRest, ratioOf, attachedBounds, miniBounds, sameRect, chooseHost, hostLabel, besideMessage,
  MIN_NAMI, type Rect, type BesideLayout, type BesideMode, type HostApp,
} from "./beside";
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
  saveLayout: (layout: BesideLayout) => Promise<void>;
  normalMinimum: { w: number; h: number };
  /** Called whenever the beside state changes (mode, active), e.g. to rescale the app. */
  changed?: () => void;
};
export type Target = { sessionId: string; client: string; video: string; connectorPid?: number; others?: { client: string; video: string }[] };
type State = {
  sessionId: string; client: string; video: string; host: HostApp; label: string;
  mode: BesideMode; movedAgent: boolean; work: Rect; agent?: Rect;
};

const toRect = (b: { x: number; y: number; width: number; height: number }): Rect => ({ x: b.x, y: b.y, w: b.width, h: b.height });

/**
 * Puts NamiCut beside the window an agent's chat is in, keeps the two together, and undoes it.
 * Only acts when a chat asks ("show me in NamiCut") or the user presses Pull beside.
 */
export class BesideController {
  state: State | null = null;
  /** A request waiting for the user's first answer about moving other apps' windows. */
  ask: (Target & { host: HostApp; label: string }) | null = null;
  layout: BesideLayout;
  /** The user chose "Only move NamiCut": never ask macOS to move the agent's window. */
  onlyNami = false;
  private ownUntil = 0;
  /** Where NamiCut and each agent window were before NamiCut first came beside; Undo puts them back. */
  private origin: { nami: Rect; agents: Map<number, Rect> } | null = null;
  private moveTimer: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;

  constructor(private readonly d: BesideDeps, layout: BesideLayout & { onlyNami?: boolean }) {
    this.layout = { ratio: layout.ratio, side: layout.side };
    this.onlyNami = !!layout.onlyNami;
    d.helper.onEvent = (e) => this.hostChanged(e.pid, e.frame);
  }

  public() {
    const s = this.state;
    return {
      active: !!s, sessionId: s?.sessionId ?? "", host: s?.label ?? "", client: s?.client ?? "", mode: s?.mode ?? "",
      movedAgent: s?.movedAgent ?? false, ratio: this.layout.ratio, side: this.layout.side,
      trusted: this.d.trusted(false), onlyNami: this.onlyNami,
      ask: this.ask ? { host: this.ask.label, client: this.ask.client, video: this.ask.video } : null,
    };
  }
  private changed() { this.d.emit({ type: "beside", beside: this.public() }); this.d.changed?.(); }
  private notice(text: string, actions: Record<string, unknown> = {}) { this.d.emit({ type: "besideNotice", text, ...actions }); }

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
      await this.d.saveLayout({ ...this.layout, onlyNami: true } as BesideLayout);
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

  private async place(t: Target & { host: HostApp; label: string }, mode: BesideMode = "snapped") {
    const win = this.d.win();
    if (!win || win.isDestroyed()) throw new Error("NamiCut's window is closed.");
    const previous = this.state;
    if (previous && previous.host.pid !== t.host.pid) void this.d.helper.unwatch(previous.host.pid);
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
    } else {
      const app = await this.d.helper.appForPid(t.host.pid).catch(() => null);
      agentFrame = app?.windows?.[0]?.frame;
    }
    const work = this.d.workAreaFor(agentFrame ?? namiNow);
    if (!this.origin) this.origin = { nami: namiNow, agents: new Map() };
    if (move && agentFrame && !this.origin.agents.has(t.host.pid)) this.origin.agents.set(t.host.pid, agentFrame);
    this.state = { sessionId: t.sessionId, client: t.client, video: t.video, host: t.host, label: t.label, mode, movedAgent: move, work, agent: agentFrame };
    await this.arrange();
    if (move) await this.d.helper.watch(t.host.pid).catch(() => {});
    this.changed();
    const message = besideMessage({ host: t.label, video: t.video, movedAgent: move, others: t.others });
    const back = previous && previous.sessionId !== t.sessionId ? { backSessionId: previous.sessionId, backLabel: previous.label } : {};
    this.notice(move ? message : `${message} Drag ${t.label} to the other half, or hold ⌥ and click its green button → Left & Right.`, { undo: true, ...back });
    return { message, movedAgent: move };
  }

  /** Lays the two windows out for the current mode and layout. */
  private async arrange() {
    const s = this.state, win = this.d.win();
    if (!s || !win) return;
    win.setMinimumSize(Math.min(MIN_NAMI.w, 380), 360);
    if (s.mode === "mini") {
      const agent = s.movedAgent ? (await this.d.helper.window(s.host.pid).catch(() => null))?.frame ?? s.agent : s.agent;
      this.setNami(miniBounds(s.work, agent ?? s.work, this.layout.side));
      return;
    }
    const { nami, agent } = splitBounds(s.work, this.layout);
    this.setNami(nami);
    if (s.movedAgent) {
      s.agent = (await this.d.helper.move(s.host.pid, agent).catch((e) => { this.notice(e.message); return null; }))?.frame ?? agent;
    }
  }

  private setNami(r: Rect) {
    const win = this.d.win();
    if (!win || win.isDestroyed()) return;
    this.ownUntil = Date.now() + 700;
    if (win.isMinimized()) win.restore();
    win.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }, false);
    win.showInactive();
  }
  private revealNami() {
    const win = this.d.win();
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.showInactive(); }
  }

  /** The agent's window moved or resized. Ours are ignored; the user's make NamiCut follow. */
  private hostChanged(pid: number, frame: Rect) {
    const s = this.state, win = this.d.win();
    if (!s || !win || pid !== s.host.pid || !frame || !("w" in frame)) return;
    if (sameRect(frame, s.agent)) return;
    s.agent = frame;
    s.work = this.d.workAreaFor(frame);
    if (s.mode === "snapped") s.mode = "attached";
    const now = toRect(win.getBounds());
    this.setNami(s.mode === "mini" ? miniBounds(s.work, frame, this.layout.side) : attachedBounds(s.work, frame, now.w, this.layout.side));
    this.changed();
  }

  /** The user resized NamiCut while side by side: the agent window fills the rest. */
  namiResized() {
    const s = this.state, win = this.d.win();
    if (!s || !win || Date.now() < this.ownUntil || s.mode !== "snapped") return;
    const nami = toRect(win.getBounds());
    this.layout.ratio = ratioOf(s.work, nami);
    if (!s.movedAgent) return;
    const agent = fillRest(s.work, nami, this.layout.side);
    s.agent = agent;
    if (this.moveTimer) return;
    this.moveTimer = setTimeout(() => {
      this.moveTimer = null;
      if (this.state === s) void this.d.helper.move(s.host.pid, s.agent!).then((r) => { s.agent = r.frame; }).catch(() => {});
    }, 60);
  }
  namiResizeEnded() {
    if (this.state && Date.now() >= this.ownUntil) { void this.d.saveLayout(this.layout); this.changed(); }
  }
  /** The user dragged NamiCut by its title bar: it stops sitting beside the agent. */
  namiMoved() {
    if (!this.state || Date.now() < this.ownUntil) return;
    this.detach("NamiCut is a normal window again.");
  }

  async set(op: { ratio?: number; mode?: BesideMode; swap?: boolean; show?: boolean; detach?: boolean; undo?: boolean; onlyNami?: boolean }) {
    if (typeof op.onlyNami === "boolean") { this.onlyNami = op.onlyNami; await this.d.saveLayout({ ...this.layout, onlyNami: this.onlyNami } as BesideLayout); }
    if (op.ratio && op.ratio >= 0.3 && op.ratio <= 0.8) { this.layout.ratio = op.ratio; if (this.state) this.state.mode = "snapped"; }
    if (op.swap) this.layout.side = this.layout.side === "right" ? "left" : "right";
    if (op.ratio || op.swap) await this.d.saveLayout({ ...this.layout, onlyNami: this.onlyNami } as BesideLayout);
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
    if (op.show && s) await this.d.helper.activate(s.host.pid).catch(() => {});
    if (s && (op.mode || op.ratio || op.swap)) {
      if (op.mode) s.mode = op.mode;
      if (s.mode === "attached") s.mode = "snapped";
      await this.arrange();
    }
    this.changed();
    return this.public();
  }

  detach(note?: string) {
    const s = this.state;
    if (!s) return;
    void this.d.helper.unwatch(s.host.pid);
    this.state = null;
    this.origin = null;
    const win = this.d.win();
    if (win && !win.isDestroyed()) {
      this.ownUntil = Date.now() + 700;
      // Lowering the minimum while beside let NamiCut be narrow; the normal minimum comes back,
      // growing the window inside the screen it is on rather than past its edge.
      const b = toRect(win.getBounds()), work = this.d.workAreaFor(b);
      const w = Math.min(work.w, Math.max(b.w, this.d.normalMinimum.w)), h = Math.min(work.h, Math.max(b.h, this.d.normalMinimum.h));
      const x = Math.max(work.x, Math.min(b.x, work.x + work.w - w)), y = Math.max(work.y, Math.min(b.y, work.y + work.h - h));
      if (w !== b.w || h !== b.h || x !== b.x || y !== b.y) win.setBounds({ x, y, width: w, height: h }, false);
      win.setMinimumSize(this.d.normalMinimum.w, this.d.normalMinimum.h);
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
    if (this.moveTimer) clearTimeout(this.moveTimer);
    this.d.helper.stop();
  }
}
