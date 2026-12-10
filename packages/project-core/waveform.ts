import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { binary, atomic } from "./store";
const jobs = new Map<string, Promise<number[]>>();
let audioQueue: Promise<void> = Promise.resolve();
export async function waveform(
  file: string,
  directory: string,
  duration: number,
): Promise<number[]> {
  const stat = await fs.stat(file);
  const key = createHash("sha256")
    .update(`${file}:${stat.size}:${stat.mtimeMs}:v2`)
    .digest("hex");
  const cache = path.join(directory, ".cache", "waveforms", key + ".json");
  try {
    return JSON.parse(await fs.readFile(cache, "utf8"));
  } catch {}
  if (jobs.has(key)) return jobs.get(key)!;
  const job = audioQueue.then(async () => {
    const count = Math.max(
      1,
      Math.min(240000, Math.ceil((duration / 1e6) * 200)),
    );
    const samplesPerBin = Math.max(
      1,
      Math.ceil(((duration / 1e6) * 8000) / count),
    );
    const peaks = Array<number>(count).fill(0);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        binary("ffmpeg"),
        [
          "-v",
          "error",
          "-i",
          file,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "8000",
          "-f",
          "f32le",
          "pipe:1",
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let carry = Buffer.alloc(0),
        sample = 0,
        errors = "";
      const timeout = setTimeout(() => {
        child.kill();
        reject(new Error("Waveform analysis timed out"));
      }, 600000);
      child.stdout.on("data", (part: Buffer) => {
        const data = Buffer.concat([carry, part]);
        let offset = 0;
        for (; offset + 4 <= data.length; offset += 4) {
          const bin = Math.min(count - 1, Math.floor(sample++ / samplesPerBin));
          const value = Math.abs(data.readFloatLE(offset));
          if (Number.isFinite(value))
            peaks[bin] = Math.max(peaks[bin], Math.min(1, value));
        }
        carry = data.subarray(offset);
      });
      child.stderr.on("data", (d) => (errors = (errors + d).slice(-1000)));
      child.on("error", (e) => {
        clearTimeout(timeout);
        reject(e);
      });
      child.on("close", (code) => {
        clearTimeout(timeout);
        code === 0
          ? resolve()
          : reject(new Error(errors || "Audio analysis failed"));
      });
    });
    await atomic(cache, peaks);
    return peaks;
  });
  audioQueue = job.then(
    () => {},
    () => {},
  );
  jobs.set(key, job);
  try {
    return await job;
  } finally {
    jobs.delete(key);
  }
}
