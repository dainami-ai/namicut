import type { ReviewCapture } from "../../packages/project-core/review";

// Only immutable, original-media evidence. Neither a preview nor a renderer
// screenshot is ever promoted to a saved capture.
export class ReviewFrames {
  private cache = new Map<string, Promise<ReviewCapture>>();
  get(
    directory: string,
    projectId: string,
    revision: number,
    time: number,
    draw: () => Promise<ReviewCapture>,
  ) {
    const key = JSON.stringify([directory, projectId, revision, time]);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const pending = draw();
    this.cache.set(key, pending);
    if (this.cache.size > 12)
      this.cache.delete(this.cache.keys().next().value!);
    pending.catch(() => {
      if (this.cache.get(key) === pending) this.cache.delete(key);
    });
    return pending;
  }
}
