// One shared limit across services. Aborted requests never spawn a queued worker.
export class MediaSlots {
  private active = 0;
  private waiting = new Set<() => void>();
  constructor(private capacity: 1 | 2 = 1, private busy = (_on:boolean) => {}) {}

  async run<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    if (this.active < this.capacity) {
      if (!this.active++) this.busy(true);
    } else {
      await new Promise<void>((resolve,reject) => {
        const start = () => {
          this.waiting.delete(start);
          signal?.removeEventListener("abort",cancel);
          resolve();
        };
        const cancel = () => {
          this.waiting.delete(start);
          reject(signal?.reason);
        };
        this.waiting.add(start);
        signal?.addEventListener("abort",cancel,{once:true});
      });
    }
    try {
      signal?.throwIfAborted();
      return await work();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) next();
      else if (!--this.active) this.busy(false);
    }
  }
}
