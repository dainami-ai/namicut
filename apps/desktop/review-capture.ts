import type { ReviewCapture } from "../../packages/project-core/review";

type Entry = {
  promise: Promise<ReviewCapture>;
  settled: boolean;
  waiters: Map<string, (error: Error) => void>;
  untracked: number;
  cancel?: () => void;
};

export type ReviewFrameOptions = {
  requestId?: string;
  cancel?: () => void;
  force?: boolean;
};

// Only immutable, original-media evidence. Neither a preview nor a renderer
// screenshot is ever promoted to a saved capture.
export class ReviewFrames {
  private cache = new Map<string, Entry>();
  private requests = new Map<string, { key: string; entry: Entry; reject: (error: Error) => void }>();

  get(
    directory: string,
    projectId: string,
    revision: number,
    time: number,
    draw: () => Promise<ReviewCapture>,
    options?: ReviewFrameOptions,
  ) {
    const key = JSON.stringify([directory, projectId, revision, time]);
    let entry = this.cache.get(key);
    if (options?.force && entry && !entry.settled) {
      this.abortEntry(key, entry);
      entry = undefined;
    }
    if (!entry) {
      const pending = draw();
      const created: Entry = {
        promise: pending,
        settled: false,
        waiters: new Map(),
        untracked: 0,
        cancel: options?.cancel,
      };
      this.cache.set(key, created);
      if (this.cache.size > 12) {
        const oldestKey = this.cache.keys().next().value!;
        this.cache.delete(oldestKey);
      }
      pending.then(
        () => {
          created.settled = true;
          for (const id of created.waiters.keys()) this.requests.delete(id);
          created.waiters.clear();
        },
        () => {
          created.settled = true;
          for (const id of created.waiters.keys()) this.requests.delete(id);
          created.waiters.clear();
          if (this.cache.get(key) === created) this.cache.delete(key);
        },
      );
      entry = created;
    }
    const requestId = options?.requestId;
    if (!requestId) {
      if (!entry.settled) entry.untracked++;
      return entry.promise;
    }
    if (entry.settled) return entry.promise;
    // Cancel any prior waiter using the same requestId before attaching.
    this.cancel(requestId);
    const active = entry;
    return new Promise<ReviewCapture>((resolve, reject) => {
      active.waiters.set(requestId, reject);
      this.requests.set(requestId, { key, entry: active, reject });
      active.promise.then(
        (capture) => {
          if (this.requests.get(requestId)?.entry === active) this.requests.delete(requestId);
          active.waiters.delete(requestId);
          resolve(capture);
        },
        (error) => {
          if (this.requests.get(requestId)?.entry === active) this.requests.delete(requestId);
          active.waiters.delete(requestId);
          reject(error);
        },
      );
    });
  }

  /** Cancels one tracked request; aborts and evicts the underlying draw when no waiter remains. */
  cancel(requestId: string): boolean {
    const req = this.requests.get(requestId);
    if (!req) return false;
    this.requests.delete(requestId);
    req.entry.waiters.delete(requestId);
    req.reject(new Error("Frame cancelled"));
    if (!req.entry.settled && req.entry.waiters.size === 0 && req.entry.untracked === 0) {
      if (this.cache.get(req.key) === req.entry) this.cache.delete(req.key);
      req.entry.settled = true;
      req.entry.cancel?.();
    }
    return true;
  }

  private abortEntry(key: string, entry: Entry) {
    if (this.cache.get(key) === entry) this.cache.delete(key);
    entry.settled = true;
    const error = new Error("Frame cancelled");
    for (const [id, reject] of entry.waiters) {
      this.requests.delete(id);
      reject(error);
    }
    entry.waiters.clear();
    entry.cancel?.();
  }
}
