/**
 * One recording at a time. `take` claims the recorder before the first await (it throws when one is already running
 * or starting), so a double Start can't launch two; when preparing fails the claim is given back.
 */
export async function startExclusive<T>(take: () => void, giveBack: () => void, prepare: () => Promise<T>): Promise<T> {
  take();
  try {
    return await prepare();
  } catch (e) {
    giveBack();
    throw e;
  }
}

/**
 * ScreenCaptureKit can attribute a new stream to a concurrent, short-lived
 * discovery process. Only serialize setup. Stop and frame acknowledgements
 * must still reach the current helper while its start is pending.
 */
export class CaptureSetup {
  private tail: Promise<void> = Promise.resolve();
  private discovering?: Promise<unknown>;

  run<T>(start: () => Promise<T>): Promise<T> {
    const next = this.tail.then(start);
    this.tail = next.then(() => {}, () => {});
    return next;
  }

  idle() { return this.tail; }

  discover(load: () => Promise<unknown>) {
    return this.discovering ??= this.run(load).finally(() => { this.discovering = undefined; });
  }
}

/** Only call after the native writer has finished and emitted its final manifest.
 * Close stdin to wake any remaining readers and drain stdout before releasing ownership. */
export function retireFinalized(child: { stdin: NodeJS.WritableStream; once(event: "close", cb: () => void): unknown; kill(signal: "SIGKILL"): unknown }, graceMs = 1500): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.stdin.end();
  });
}
