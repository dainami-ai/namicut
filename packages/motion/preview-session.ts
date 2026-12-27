import type { Motion } from "../project-core/index";
import { bakedDuration } from "../project-core/scene-length";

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
  /** The graphic's last reported time while playing (seconds) and when it arrived (performance.now ms). */
  sample?(): { time: number; at: number } | null;
  post(message: object): void;
  show(visible: boolean): void;
  destroy(): void;
}
type Slot = {
  motion: Motion; port: PreviewPort; ready: boolean; bridge: boolean; painted: boolean;
  params?: string; request?: { id: number; time: number; params: string };
  started: number; loadMs?: number; timer?: ReturnType<typeof setTimeout>; warmed?: boolean;
  /** Speed factor that steers it back to the clock (1 = none), and when follow() last moved it. */
  nudge?: number; movedAt?: number; followedAt?: number;
  /** Seconds of animation in the source. A graphic held past it stays on its last picture. */
  end: number;
};
/** Steering of a playing graphic, in screen frames of drift: speed it up or slow it down past one frame,
 * jump past three. A graphic seek is cheap (no video decoder), so it does not wait like video does. */
const SCREEN_FRAME = 1 / 60, NUDGE = 0.05, JUMP_FRAMES = 3;
/** A jump lands this much later in the graphic, about one message hop. */
const JUMP_LEAD = 0.008;
/** Reports that may still be from before a jump are not trusted for this long. */
const SETTLE_MS = 60;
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
    const slot = { motion: state.motion, ready: false, bridge: false, painted: false, started: this.now(),
      end: (bakedDuration(state.motion.source) ?? Infinity) / 1e6 } as Slot;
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
    slot.movedAt = this.now();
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
    slot.movedAt = this.now();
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
    // Playing past the end would start the graphic again.
    if (!v.playing || v.suspended || v.time >= slot.end) {
      slot.nudge = 1;
      slot.port.rate(v.rate);
      slot.port.pause();
      if (!v.suspended) slot.port.seek(v.time);
    } else {
      slot.port.rate(v.rate * (slot.nudge ?? 1));
      // follow() keeps it on the clock every frame; this only catches a graphic that nothing follows.
      const followed = slot.followedAt !== undefined && this.now() - slot.followedAt < 250;
      if (slot.port.paused || (!followed && Math.abs(slot.port.currentTime - v.time) > 0.15)) {
        slot.port.seek(v.time);
        slot.movedAt = this.now();
      }
      if (slot.port.paused) slot.port.play();
    }
  }

  /**
   * Called on every screen frame while playing with the clock's time for this graphic (seconds). The graphic plays
   * on its own clock inside its page; this keeps it within a frame of NamiCut's clock: past one frame it runs a
   * little faster or slower, past three it jumps. Returns the drift it saw (seconds, ahead > 0), or null.
   */
  follow(time: number, now = this.now()): number | null {
    const v = this.state, slot = this.front;
    if (!v || !slot || !v.playing || v.suspended || v.active === false || !slot.port.sample) return null;
    if (time >= slot.end) {
      if (!slot.port.paused) { slot.port.pause(); slot.port.seek(time); slot.movedAt = now; }
      return null;
    }
    const sample = slot.port.sample();
    if (slot.port.paused || !sample || now - sample.at > 250) {
      // A delayed pause from hidden warmup can race the first play. If
      // reports stop and the graphic is falling behind, restart at the
      // playhead. Give a pending seek time to settle before retrying.
      if (now - (slot.movedAt ?? slot.started) > 150 && time - slot.port.currentTime > 0.12 * v.rate) {
        slot.movedAt = now;
        slot.port.pause();
        slot.port.seek(time);
        slot.port.play();
      }
      return null;
    }
    slot.followedAt = now;
    if (sample.at < (slot.movedAt ?? -Infinity) + SETTLE_MS) return null;
    const rate = v.rate * (slot.nudge ?? 1);
    const drift = sample.time + ((now - sample.at) / 1000) * rate - time;
    const frame = SCREEN_FRAME * v.rate;
    let nudge = 1;
    if (Math.abs(drift) > JUMP_FRAMES * frame) {
      slot.port.seek(time + JUMP_LEAD * v.rate);
      slot.movedAt = now;
    } else if (Math.abs(drift) > frame) nudge = drift > 0 ? 1 - NUDGE : 1 + NUDGE;
    if (nudge !== slot.nudge) { slot.nudge = nudge; slot.port.rate(v.rate * nudge); }
    return drift;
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
