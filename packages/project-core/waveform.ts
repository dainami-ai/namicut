import { moveFile } from "./files";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { binary, run } from "./store";

// 12 frames at 48 kHz = 250 µs. Never infer this stride from the length of a movie.
const rate = 48000, frames = 12, header = 4096, pair = 4;
type Level = { offset: number; count: number; step: number };
type Index = { samples: number; maximum: number; levels: Level[] };
export type WaveWindow = { start: number; step: number; maximum: number; peaks: Int16Array };
const jobs = new Map<string, Promise<Index>>();
let audioQueue: Promise<void> = Promise.resolve();

async function read(h: FileHandle, offset: number, length: number) {
  const data = Buffer.alloc(length);
  for (let i = 0; i < length;) {
    const { bytesRead } = await h.read(data, i, length - i, offset + i);
    if (!bytesRead) throw Error("Incomplete waveform cache");
    i += bytesRead;
  }
  return data;
}
async function write(h: FileHandle, offset: number, data: Buffer) {
  for (let i = 0; i < data.length;) {
    const { bytesWritten } = await h.write(data, i, data.length - i, offset + i);
    if (!bytesWritten) throw Error("Failed to save waveform");
    i += bytesWritten;
  }
}

// Preserve the stronger channel, including opposite-phase stereo. Like export,
// the first decoded sample is source zero. The clip carries the take offset.
async function decode(file: string, h: FileHandle): Promise<Index> {
  const channels = Number(await run(binary("ffprobe"), ["-v","error","-select_streams","a:0",
    "-show_entries","stream=channels","-of","csv=p=0",file])) === 1 ? 1 : 2;
  const child = spawn(binary("ffmpeg"), ["-v","error","-i",file,"-map","0:a:0","-vn",
    "-af","asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0:min_hard_comp=0.001",
    "-ac", String(channels), "-f","s16le","pipe:1"], { windowsHide: true, stdio:["ignore","pipe","pipe"]});
  let errors = "", samples = 0, maximum = 0, low = 0, high = 0, bytes = 0, pos = 0;
  const buffer = Buffer.alloc(65536);
  function emit() {
    maximum = Math.max(maximum, -low, high);
    buffer.writeInt16LE(low, pos);
    buffer.writeInt16LE(high, pos + 2);
    pos += pair; low = high = 0;
  }
  child.stderr.on("data", d => { errors = (errors + d).slice(-1000); });
  const closed = new Promise<number | null>(resolve => {
    child.once("error", e => { errors = e.message; resolve(null); });
    child.once("close", resolve);
  });
  const timeout = setTimeout(() => child.kill(), 600000);
  try {
    let carry: Buffer = Buffer.alloc(0);
    for await (const chunk of child.stdout) {
      const data = carry.length ? Buffer.concat([carry, chunk]) : chunk as Buffer;
      let i = 0;
      for (; i + channels * 2 <= data.length; i += channels * 2) {
        const l = data.readInt16LE(i), r = channels === 1 ? l : data.readInt16LE(i + 2);
        low = Math.min(low, l, r); high = Math.max(high, l, r);
        if (++samples % frames === 0) emit();
        if (pos === buffer.length) {
          await write(h, header + bytes, buffer);
          bytes += pos; pos = 0;
        }
      }
      carry = data.subarray(i);
    }
    if (await closed !== 0) throw Error(errors || "Audio analysis failed");
    if (samples % frames) emit();
    await write(h, header + bytes, buffer.subarray(0, pos));
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null && !child.signalCode) child.kill();
  }
  const levels = [{ offset: header, count: Math.ceil(samples / frames), step: frames * 1e6 / rate }];
  // Reduce adjacent pairs in fixed-size pages. The last page may be partial.
  while (levels.at(-1)!.count > 1) {
    const prev = levels.at(-1)!;
    const next = { offset: prev.offset + prev.count * pair, count: Math.ceil(prev.count / 4), step: prev.step * 4 };
    for (let i = 0; i < prev.count; i += 65536) {
      const data = await read(h, prev.offset + i * pair, Math.min(65536,prev.count - i) * pair);
      let out = 0;
      for (let j = 0; j < data.length; j += 4 * pair) {
        let lo = 0, hi = 0;
        for (let k = j; k < Math.min(data.length,j + 4 * pair); k += pair) {
          lo = Math.min(lo,data.readInt16LE(k)); hi = Math.max(hi,data.readInt16LE(k + 2));
        }
        data.writeInt16LE(lo,out); data.writeInt16LE(hi,out + 2); out += pair;
      }
      await write(h, next.offset + i, data.subarray(0,out));
    }
    levels.push(next);
  }
  return { samples, maximum, levels };
}

async function indexFor(file: string, directory: string, duration: number) {
  const stat = await fs.stat(file);
  const key = createHash("sha256").update(JSON.stringify([file,stat.size,stat.mtimeMs,stat.ctimeMs,duration,"a:0/v3"])).digest("hex");
  const cache = path.join(directory, ".cache", "waveforms", key + ".pcmpeaks");
  let job = jobs.get(cache);
  if (!job) {
    job = (async () => {
      try {
        const h = await fs.open(cache,"r");
        try {
          const index = JSON.parse((await read(h,0,header)).toString().trim()) as Index;
          const last = index.levels.at(-1)!;
          if (index.levels[0].step === 250 && last.offset + last.count * pair === (await h.stat()).size) return index;
        } finally { await h.close(); }
      } catch { /* disposable cache */ }
      const build = audioQueue.then(async () => {
        await fs.mkdir(path.dirname(cache), { recursive:true });
        const tmp = cache + "." + randomUUID();
        try {
          const h = await fs.open(tmp,"wx+",0o600);
          let index: Index;
          try {
            index = await decode(file,h);
            await write(h,0,Buffer.from(JSON.stringify(index).padEnd(header)));
          } finally { await h.close(); }
          await moveFile(tmp,cache);
          return index;
        } finally { await fs.rm(tmp,{force:true}); }
      });
      audioQueue = build.then(() => {}, () => {});
      return build;
    })().finally(() => jobs.delete(cache));
    jobs.set(cache, job);
  }
  return { cache, index: await job };
}

export async function waveformWindow(file: string, directory: string, duration: number,
  range: { start: number; end: number; step: number }): Promise<WaveWindow> {
  const { start, end, step } = range;
  if (![start,end,step].every(Number.isFinite) || step <= 0 || end < start) throw Error("Invalid audio range");
  const { cache, index } = await indexFor(file,directory,duration);
  const level = index.levels.findLast(l => l.step <= step) ?? index.levels[0];
  const first = Math.max(0,Math.floor(start / level.step));
  const count = Math.max(0,Math.min(level.count,Math.ceil(Math.min(end,duration) / level.step)) - first);
  if (count > 65536) throw Error("Audio range too wide");
  const h = await fs.open(cache,"r");
  try {
    const bytes = await read(h,level.offset + first * pair, count * pair);
    const peaks = new Int16Array(bytes.buffer, bytes.byteOffset, count * 2);
    // A summary bin can straddle a cut. Recompute the exposed part from
    // the finest peaks so a neighbouring clip cannot leak into this one.
    const base = index.levels[0];
    if (count && base !== level) {
      for (const i of new Set([0,count-1])) {
        const t = (first+i)*level.step;
        if (t >= start && t+level.step <= Math.min(end,duration)) continue;
        const lo = Math.floor(Math.max(t,start)/base.step);
        const hi = Math.min(base.count,Math.ceil(Math.min(t+level.step,end,duration)/base.step));
        peaks[2*i] = peaks[2*i+1] = 0;
        for (let j=lo; j<hi; j+=4096) {
          const tail = await read(h,base.offset+j*pair,Math.min(hi-j,4096)*pair);
          for (let k=0;k<tail.length;k+=pair) {
            peaks[2*i] = Math.min(peaks[2*i],tail.readInt16LE(k));
            peaks[2*i+1] = Math.max(peaks[2*i+1],tail.readInt16LE(k+2));
          }
        }
      }
    }
    return { start:first * level.step, step:level.step, maximum:index.maximum, peaks };
  } finally { await h.close(); }
}

/** Uniform source-time grid used for replacement matching only. */
export async function waveform(file: string, directory: string, duration: number): Promise<number[]> {
  const count = Math.max(1,Math.min(240000,Math.ceil(duration / 5000)));
  const peaks = Array<number>(count).fill(0), step = duration / count || 1;
  for (let i = 0; i < count; i += 4096) {
    const end = Math.min(count,i + 4096);
    const w = await waveformWindow(file,directory,duration,{start:i*step,end:end*step,step:step/2});
    for (let j = 0; j < w.peaks.length; j += 2) {
      const k = Math.floor((w.start + j/2*w.step) / step);
      if (k >= i && k < end) peaks[k] = Math.max(peaks[k],-w.peaks[j]/32768,w.peaks[j+1]/32768);
    }
  }
  return peaks;
}
