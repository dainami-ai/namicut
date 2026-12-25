import { stepFrame } from "../../../packages/project-core/frames";

/**
 * Arrow-key frame steps. Each press moves `latest` at once, so every press counts however fast keys repeat;
 * the playhead is handed to React at most once per scheduled flush (one screen frame), so a burst of presses
 * never chains dozens of synchronous renders (React drops updates past its nested-update limit).
 */
export class FrameSteps {
  private latest = 0;
  private pending?: { repeating: boolean };
  constructor(
    private schedule: (flush: () => void) => void,
    private commit: (time: number, repeating: boolean) => void,
  ) {}
  /** The playhead React is showing. Ignored while steps are waiting to be committed. */
  sync(time: number) {
    if (!this.pending) this.latest = time;
  }
  /** A new position supersedes any arrow step still waiting for the next paint. */
  reset(time: number) {
    this.pending = undefined;
    this.latest = time;
  }
  release() { if (this.pending) this.pending.repeating = false; }
  step(fps: number, delta: number, total: number, repeating = false) {
    this.latest = Math.max(0, Math.min(total, stepFrame(this.latest, fps, delta)));
    if (this.pending) {
      this.pending.repeating = repeating;
      return;
    }
    const batch = this.pending = { repeating };
    this.schedule(() => {
      if (this.pending !== batch) return;
      this.pending = undefined;
      this.commit(this.latest, batch.repeating);
    });
  }
}
