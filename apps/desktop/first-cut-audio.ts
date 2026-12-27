import { moveFile } from "../../packages/project-core/files";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  ENVELOPE_SAMPLE_RATE,
  StreamingRmsEnvelope,
  type AudioEnvelope,
} from "../../packages/project-core/measured-silence";

const SECOND = 1_000_000;

/**
 * Decode a source file's primary audio stream to a compact 16 kHz RMS dBFS envelope
 * and cache it in `.cache/first-cut/<assetId>.<size>-<mtime>.json`.
 * Uses file-only atomic rename (never renames directories, safe on Nami Cloud).
 */
export async function loadOrBuildAudioEnvelope(
  ffmpeg: string,
  file: string,
  cacheDir: string,
  assetId: string,
  signal?: AbortSignal,
): Promise<AudioEnvelope> {
  const stat = await fs.stat(file);
  const safeId = assetId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const cachePath = path.join(cacheDir, `${safeId}.${stat.size}-${Math.round(stat.mtimeMs)}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(cachePath, "utf8")) as AudioEnvelope;
    if (cached && cached.version === 1 && Array.isArray(cached.db) && cached.db.length > 0) {
      return cached;
    }
  } catch {}

  const env = await decodeRmsEnvelope(ffmpeg, file, signal);
  try {
    await fs.mkdir(cacheDir, { recursive: true });
    const tmp = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(env));
    await moveFile(tmp, cachePath);
  } catch {}
  return env;
}

/** Stream 16 kHz mono s16le PCM from ffmpeg into StreamingRmsEnvelope. */
export function decodeRmsEnvelope(
  ffmpeg: string,
  file: string,
  signal?: AbortSignal,
): Promise<AudioEnvelope> {
  return new Promise((resolve, reject) => {
    const acc = new StreamingRmsEnvelope(ENVELOPE_SAMPLE_RATE);
    const carry: { byte?: number } = {};
    const child = spawn(
      ffmpeg,
      [
        "-v", "error",
        "-i", file,
        "-map", "0:a:0",
        "-vn",
        "-ar", String(ENVELOPE_SAMPLE_RATE),
        "-ac", "1",
        "-f", "s16le",
        "pipe:1",
      ],
      { windowsHide: true, signal },
    );
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => acc.pushInt16Chunk(chunk, carry));
    child.stderr.on("data", (d) => { err = (err + String(d)).slice(-2000); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (signal?.aborted) reject(new Error("Audio envelope measurement cancelled"));
      else if (code !== 0) reject(new Error(err || "Cannot decode source audio for silence measurement"));
      else resolve(acc.finish());
    });
  });
}

function atempoFilters(speed: number): string[] {
  if (Math.abs(speed - 1) < 1e-4) return [];
  const filters: string[] = [];
  let rem = speed;
  while (rem > 2.0) { filters.push("atempo=2.0"); rem /= 2.0; }
  while (rem < 0.5) { filters.push("atempo=0.5"); rem /= 0.5; }
  if (Math.abs(rem - 1) >= 1e-4) filters.push(`atempo=${rem.toFixed(5)}`);
  return filters;
}

function decodePcmSlice(
  ffmpeg: string,
  file: string,
  inUs: number,
  durationUs: number,
  speed = 1,
  signal?: AbortSignal,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const srcDurSec = (durationUs * speed) / SECOND;
    const args = [
      "-v", "error",
      "-ss", (inUs / SECOND).toFixed(6),
      "-t", srcDurSec.toFixed(6),
      "-i", file,
      "-map", "0:a:0",
      "-vn",
    ];
    const af = atempoFilters(speed);
    if (af.length) args.push("-af", af.join(","));
    args.push("-ar", String(ENVELOPE_SAMPLE_RATE), "-ac", "1", "-f", "s16le", "pipe:1");
    const child = spawn(ffmpeg, args, { windowsHide: true, signal });
    const chunks: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (d) => { err = (err + String(d)).slice(-2000); });
    child.on("error", reject);
    child.on("close", (code) => {
      if (signal?.aborted) reject(new Error("Audio rebuild cancelled"));
      else if (code !== 0) reject(new Error(err || "Failed to decode audio segment"));
      else resolve(Buffer.concat(chunks));
    });
  });
}

/**
 * Rebuild the kept audio segments into one 16 kHz mono 16-bit PCM WAV file so the result
 * can be re-transcribed and verified for zero clipped words (as in render_check.py).
 */
export async function rebuildKeptAudioWav(
  ffmpeg: string,
  segments: { file: string; inUs: number; durationUs: number; speed?: number }[],
  outWavPath: string,
  signal?: AbortSignal,
): Promise<{ durationUs: number; samples: number }> {
  const parts: Buffer[] = [];
  for (const seg of segments) {
    if (seg.durationUs <= 0) continue;
    const raw = await decodePcmSlice(ffmpeg, seg.file, seg.inUs, seg.durationUs, seg.speed ?? 1, signal);
    // Ensure even byte length (16-bit samples).
    parts.push(raw.length % 2 === 0 ? raw : raw.subarray(0, raw.length - 1));
  }
  const pcm = Buffer.concat(parts);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(ENVELOPE_SAMPLE_RATE, 24);
  header.writeUInt32LE(ENVELOPE_SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  await fs.mkdir(path.dirname(outWavPath), { recursive: true });
  await fs.writeFile(outWavPath, Buffer.concat([header, pcm]));
  const samples = pcm.length / 2;
  return { durationUs: Math.round((samples / ENVELOPE_SAMPLE_RATE) * SECOND), samples };
}
