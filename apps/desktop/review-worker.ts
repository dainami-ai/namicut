import { spawn } from "node:child_process";
import path from "node:path";
import {
  merged,
  subtractQuiet,
  type SpeechAnalysis,
} from "../../packages/project-core/speech";
import type { AlignedWord } from "../../packages/project-core/word-alignment";

// Only verified runtime/model paths enter this process. The pipe is private
// to Electron. Never log or cache the mic stream or the returned words.
export function startReviewWorker(
  executable: string,
  model: string,
  vad: string,
  language: string,
) {
  const child = spawn(executable, [model, vad, language], {
    windowsHide: true,
    env: { ...process.env, GGML_BACKEND_PATH: path.dirname(executable) },
  });
  let idle: NodeJS.Timeout;
  let pending: ((line?: string) => void) | undefined;
  let output = "";
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    child.kill();
    pending?.();
  }
  function rest() {
    clearTimeout(idle);
    idle = setTimeout(close, 60_000);
    idle.unref();
  }
  rest();
  child.on("error", close);
  child.on("exit", close);
  child.stdin.on("error", close);
  child.stderr.resume();
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
    if (!pending || output.length > 1_000_000) close();
    else if (output.endsWith("END\n")) {
      const response = output;
      output = "";
      pending(response);
    }
  });
  return {
    model,
    close,
    get closed() {
      return closed;
    },
    async run(pcm: Uint8Array, signal: AbortSignal) {
      signal.throwIfAborted();
      if (closed || pending) throw Error("Speech worker unavailable");
      clearTimeout(idle);
      const reply = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(close, 60_000);
        signal.addEventListener("abort", close, { once: true });
        pending = (data) => {
          pending = undefined;
          clearTimeout(timeout);
          signal.removeEventListener("abort", close);
          if (!data) reject(Error("Local recognition interrupted"));
          else {
            rest();
            resolve(data);
          }
        };
        const header = Buffer.alloc(4);
        header.writeUInt32LE(pcm.byteLength);
        child.stdin.write(header);
        child.stdin.write(pcm);
      });
      const duration = Math.round((pcm.byteLength * 1e6) / 32000);
      const activity = merged(
        [...reply.matchAll(/^V ([\d.]+) ([\d.]+)$/gm)]
          .map((m) => ({
            start: Math.max(0, Math.round(+m[1] * 10000)),
            end: Math.min(duration, Math.round(+m[2] * 10000)),
          }))
          .filter((r) => r.end > r.start),
      );
      const analysis: SpeechAnalysis = {
        version: 1,
        method: "silero-vad",
        duration,
        activity,
        quiet: subtractQuiet({ start: 0, end: duration }, activity),
      };
      const transcription = [
        ...reply.matchAll(/^W (\d+) (\d+) ([0-9a-f]+)$/gm),
      ].map((m) => ({
        offsets: { from: +m[1] * 10, to: +m[2] * 10 },
        text: Buffer.from(m[3], "hex").toString(),
      }));
      return { raw: reviewTiming(transcription, analysis), analysis };
    },
  };
}

// Whisper sometimes puts the last tokens in its own padding or assigns
// them zero duration. Attach them to the adjacent measured word rather
// than inventing a timestamp or silently dropping part of the feedback.
export function reviewTiming(
  segments: { text: string; offsets: { from: number; to: number } }[],
  analysis: SpeechAnalysis,
) {
  const words: AlignedWord[] = [];
  const first = analysis.activity[0],
    last = analysis.activity.at(-1);
  if (!first || !last) return words;
  let prefix = "";
  for (const segment of segments) {
    const text = segment.text.trim();
    if (!text || /^\[.*\]$/u.test(text)) continue;
    const start = Math.max(
      first.start,
      Math.round(segment.offsets.from * 1000),
    );
    const end = Math.min(last.end, Math.round(segment.offsets.to * 1000));
    if (end > start) {
      words.push({ start, end, text: prefix + text });
      prefix = "";
    } else if (words.length) {
      words[words.length - 1].text += " " + text;
    } else prefix += text + " ";
  }
  if (prefix) words.push({ ...first, text: prefix.trim() });
  return words;
}
