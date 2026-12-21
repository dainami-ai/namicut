// A quiet stretch is a good place to send audio to Silero and Whisper.
// Energy only schedules work. It never decides which words to keep.
export type Phrase = { audio: Uint8Array; start: number; end: number };
export class ReviewPhrases {
  private buffer = new Int16Array(16 * 16000);
  private offset = 0;
  private size = 0;
  private quiet = 0;
  private heard = false;
  private consecutive = 0;
  private signalled = false;

  // A short sound can be a keyboard click. Preview sustained input only.
  // The recognizer still receives every sample and decides the actual times.
  constructor(private onSpeech?: (seconds: number) => void) {}

  push(block: Int16Array) {
    this.buffer.set(block, this.size);
    this.size += block.length;
    const power = block.reduce((sum, v) => sum + v * v, 0) / block.length;
    if (power > 160 ** 2) {
      this.heard = true;
      this.consecutive += block.length;
      if (!this.signalled && this.consecutive >= 0.12 * 16000) {
        this.signalled = true;
        this.onSpeech?.((this.offset + this.size - this.consecutive) / 16000);
      }
      this.quiet = 0;
    } else {
      this.quiet += block.length;
      this.consecutive = 0;
    }
    if (
      (this.heard && this.quiet >= 0.68 * 16000) ||
      (this.size >= 6 * 16000 && this.quiet >= 0.2 * 16000) ||
      this.size >= 15 * 16000
    )
      return this.flush();
  }

  flush(): Phrase | undefined {
    if (!this.size) return;
    const start = this.offset / 16000;
    const audio = new Uint8Array(this.buffer.slice(0, this.size).buffer);
    this.offset += this.size;
    this.size = this.quiet = this.consecutive = 0;
    this.signalled = false;
    this.heard = false;
    return { audio, start, end: this.offset / 16000 };
  }
}
