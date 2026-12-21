export {};
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

// Send 40 ms at a time. Never route the microphone to the speakers.
class ReviewMic extends AudioWorkletProcessor {
  private pcm = new Int16Array(640);
  private size = 0;
  // The renderer timer can stall while the audio thread keeps running.
  private remaining = 300 * 16000;
  private finished = false;
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === "flush") this.finish();
    };
  }
  private finish() {
    if (this.finished) return;
    this.finished = true;
    if (this.size) this.port.postMessage(this.pcm.slice(0, this.size));
    // The port preserves ordering, including complete blocks already queued.
    this.port.postMessage(null);
  }
  process(inputs: Float32Array[][]) {
    if (this.finished) return false;
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const sample of input) {
      this.pcm[this.size++] = Math.max(
        -32768,
        Math.min(32767, Math.round(sample * 32768)),
      );
      if (this.size === this.pcm.length) {
        this.port.postMessage(this.pcm, [this.pcm.buffer]);
        this.pcm = new Int16Array(640);
        this.size = 0;
      }
      if (--this.remaining === 0) {
        this.finish();
        return false;
      }
    }
    return true;
  }
}
registerProcessor("review-mic", ReviewMic);
