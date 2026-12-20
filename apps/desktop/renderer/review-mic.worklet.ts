export {};
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

// Send 40 ms at a time. Never route the microphone to the speakers.
class ReviewMic extends AudioWorkletProcessor {
  private pcm = new Int16Array(640);
  private size = 0;
  process(inputs: Float32Array[][]) {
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
    }
    return true;
  }
}
registerProcessor("review-mic", ReviewMic);
