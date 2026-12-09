import type { Motion } from "../project-core/index";

export type PreviewState = { clipId?:string; active?:boolean; motion: Motion; time: number; playing: boolean; rate: number; suspended?: boolean;
  /** The graphic enters within about 2 s: run it hidden once so its first real entry is not its first play. */
  warmup?: boolean };
export type PreviewStatus = { kind: "loading" | "updating" | "ready" | "error"; message?: string; retained: boolean; loadMs?: number; swapMs?: number };
export type PlayerEvent = { kind: "ready" | "painted" | "bridge" } |
  { kind: "frame"; requestId: number } | { kind: "error"; message: string };
export interface PreviewPort {
  readonly currentTime: number;
  readonly paused: boolean;
  rate(value: number): void;
  pause(): void;
  play(): void;
  seek(time: number): void;
  post(message: object): void;
  show(visible: boolean): void;
  destroy(): void;
}
type Slot = {
  motion: Motion; port: PreviewPort; ready: boolean; bridge: boolean; painted: boolean;
  params?: string; request?: { id: number; time: number; params: string };
  started: number; loadMs?: number; timer?: ReturnType<typeof setTimeout>; warmed?: boolean;
};
/** How long a hidden warm-up plays before it goes back to the first frame. */
export const WARMUP_MS = 600;
const identity=(m:Motion)=>JSON.stringify([m.id,m.source,m.package?m.parameters:null]);
/** A request-generation tag, not a security credential. */
export function parameterKey(parameters:Motion["parameters"]):string {
  const value=JSON.stringify(parameters);let hash=2166136261;
  for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
  return `${value.length}-${hash>>>0}`;
}

/** At most two isolated documents: last good preview and its replacement.
 * No project writes. Only a matching acknowledged frame may replace the preview.
 */
export class MotionPreviewSession {
  private front?: Slot;
  private pending?: Slot;
  private state?: PreviewState;
  private requestId = 0;
  private failedSource?: string;
  private disposed = false;
  constructor(
    private create: (motion: Motion, receive: (event: PlayerEvent) => void) => PreviewPort,
    private report: (status: PreviewStatus) => void,
    private now = () => performance.now(),
  ) {}

  update(state: PreviewState) {
    if (this.disposed) return;
    if(this.state?.active===false&&state.active!==false)this.failedSource=undefined;
    this.state = state;
    const matches = (s?: Slot) => s?.motion.id === state.motion.id && s.motion.source === state.motion.source && (!state.motion.package || JSON.stringify(s.motion.parameters) === JSON.stringify(state.motion.parameters));
    if (matches(this.front)) {
      if (this.pending || this.failedSource !== undefined) {
        this.dropPending();
        this.failedSource = undefined;
        this.report({ kind: "ready", retained: false });
      }
      this.sync(this.front!);
      this.warm(this.front!);
      return;
    }
    this.front?.port.pause();
    if (matches(this.pending)) {
      this.deadline(this.pending!);
      const slot = this.pending!;
      if (!state.suspended && slot.ready && slot.bridge && slot.painted && !slot.request) this.prepare(slot);
      return;
    }
    if (this.failedSource === identity(state.motion)) return;
    this.dropPending();
    this.failedSource = undefined;
    const slot = { motion: state.motion, ready: false, bridge: false, painted: false, started: this.now() } as Slot;
    this.pending = slot;
    this.report({ kind: this.front ? "updating" : "loading", retained: !!this.front });
    slot.port = this.create(state.motion, event => this.receive(slot, event));
    slot.port.show(false);
    this.deadline(slot);
  }

  private deadline(slot: Slot) {
    // Hidden editor panels cannot acknowledge compositor frames. Do not turn
    // time spent in Overview into a spurious loading failure.
    if (this.state?.suspended || this.state?.active===false) { clearTimeout(slot.timer); slot.timer = undefined; }
    else if (!slot.timer) slot.timer = setTimeout(() => this.fail(slot, "Animation did not become ready. Fix or undo this change to retry."), 12_000);
  }

  private receive(slot: Slot, event: PlayerEvent) {
    if (this.disposed || (slot !== this.pending && slot !== this.front)) return;
    if (event.kind === "error") { this.fail(slot, event.message); return; }
    if (slot !== this.pending) return;
    if (event.kind === "frame") {
      if (event.requestId !== slot.request?.id || !this.state) return;
      const { time, motion, playing } = this.state;
      // While playing, time moves on while the frame is drawn. Asking again whenever the answer came back more
      // than 80 ms late could go on for the whole graphic (it never showed when the Mac was busy); take the
      // frame and let sync() move the player to the current time.
      if ((!playing && Math.abs(slot.request.time - time) > 0.001) ||
          slot.request.params !== JSON.stringify(motion.parameters)) {
        slot.request = undefined;
        this.prepare(slot);
        return;
      }
      clearTimeout(slot.timer);
      const previous = this.front;
      this.front = slot;
      this.pending = undefined;
      slot.port.show(true);
      previous?.port.destroy();
      this.sync(slot);
      this.warm(slot);
      this.report({ kind: "ready", retained: false, loadMs: slot.loadMs, swapMs: this.now() - slot.started });
      return;
    }
    slot[event.kind] = true;
    if (slot.ready && slot.bridge && slot.painted && !slot.request) {
      slot.loadMs = this.now() - slot.started;
      this.prepare(slot);
    }
  }

  private prepare(slot: Slot) {
    const v = this.state!;
    if (v.suspended) return;
    slot.port.pause();
    slot.port.seek(v.time);
    slot.request = { id: ++this.requestId, time: v.time, params: JSON.stringify(v.motion.parameters) };
    slot.params = slot.request.params;
    slot.port.post({ kind: "nami:seek", requestId: slot.request.id, time: v.time, parameters: v.motion.parameters });
  }

  /** Plays the hidden graphic briefly, then puts it back: scripts, fonts and pictures are ready before it shows. */
  private warm(slot: Slot) {
    const v = this.state!;
    if (!v.warmup || slot.warmed || v.suspended || v.active) return;
    slot.warmed = true;
    slot.port.rate(1);
    slot.port.seek(v.time);
    slot.port.play();
    setTimeout(() => {
      if (this.disposed || this.front !== slot || !this.state) return;
      const now = this.state;
      if (now.active && now.playing) return; // it is on screen by now; sync owns it
      slot.port.pause();
      if (!now.suspended) slot.port.seek(now.time);
    }, WARMUP_MS);
  }

  private sync(slot: Slot) {
    const v = this.state!;
    const params = JSON.stringify(v.motion.parameters);
    if (slot.params !== params) {
      slot.port.post({ kind: "nami:parameters", parameters: v.motion.parameters });
      slot.params = params;
    }
    slot.port.rate(v.rate);
    if (!v.playing || v.suspended) {
      slot.port.pause();
      if (!v.suspended) slot.port.seek(v.time);
    } else {
      if (slot.port.paused || Math.abs(slot.port.currentTime - v.time) > 0.15) slot.port.seek(v.time);
      if (slot.port.paused) slot.port.play();
    }
  }

  private fail(slot: Slot, message: string) {
    if (this.disposed || (slot !== this.pending && slot !== this.front)) return;
    console.error("NAMI_MEDIA_ERROR Preview failed", JSON.stringify({ready:slot.ready,bridge:slot.bridge,painted:slot.painted,pendingFrame:!!slot.request,message}));
    this.failedSource = this.state && identity(this.state.motion);
    if (slot === this.pending) this.dropPending();
    else { slot.port.destroy(); this.front = undefined; }
    this.report({ kind: "error", message, retained: !!this.front });
  }

  private dropPending() {
    if (!this.pending) return;
    const slot = this.pending;
    this.pending = undefined;
    clearTimeout(slot.timer);
    slot.port.destroy();
  }

  dispose() {
    this.disposed = true;
    this.dropPending();
    this.front?.port.destroy();
    this.front = undefined;
  }
}
