import { app } from "electron";
import { promises as fs, createReadStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { binary } from "../../packages/project-core/store";
import { detectSpeech } from "./speech-audio";
import { alignExistingWords, parseWhisperWords } from "../../packages/project-core/word-alignment";
import { repairWordTimings, subtractQuiet, type SpeechRange } from "../../packages/project-core/speech";
const revision = "5359861c739e955e79d9a303bcbc70fb988958b1";
const catalog = [
  {
    id: "tiny.en",
    name: "Whisper tiny.en",
    bytes: 77704715,
    sha: "921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f",
  },
  {
    id: "base.en",
    name: "Whisper base.en",
    bytes: 147964211,
    sha: "a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002",
  },
  {
    id: "small.en",
    name: "Whisper small.en",
    bytes: 487614201,
    sha: "c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d",
  },
  {
    id: "base",
    name: "Whisper base",
    bytes: 147951465,
    sha: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  },
  {
    id: "small",
    name: "Whisper small",
    bytes: 487601967,
    sha: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
  },
];
let task: AbortController | null = null;
let progress: { id: string; message: string; percent?: number } | null = null;
function directory() {
  return path.join(app.getPath("userData"), "models", "whisper");
}
function runtime() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "transcription", "whisper-cli")
    : path.join(app.getAppPath(), "native/transcription/bin/whisper-cli");
}
function speechRuntime() {
  return path.join(path.dirname(runtime()), "whisper-vad-speech-segments");
}
function speechModel() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "transcription", "ggml-silero-v6.2.0.bin")
    : path.join(app.getAppPath(), "native/transcription/models/ggml-silero-v6.2.0.bin");
}
async function existing(m: (typeof catalog)[number]) {
  for (const root of [
    directory(),
    path.join(os.homedir(), ".cache/hyperframes/whisper/models"),
  ]) {
    const file = path.join(root, `ggml-${m.id}.bin`);
    try {
      if ((await fs.stat(file)).size === m.bytes) return file;
    } catch {}
  }
  return null;
}
async function hash(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
export async function modelStatus() {
  return {
    models: await Promise.all(
      catalog.map(async (m) => ({
        id: m.id,
        name: m.name,
        mb: Math.round(m.bytes / 1e6),
        ready: !!(await existing(m)),
      })),
    ),
    progress,
  };
}
/** True while a model download or a transcription runs (only one at a time). */
export function transcriptionBusy() {
  return !!task;
}
/** The model to use: the chosen one if installed, else the best installed one, else null. */
export async function installedModel(preferred?: string) {
  const ready = new Set((await modelStatus()).models.filter((m) => m.ready).map((m) => m.id));
  if (preferred && ready.has(preferred)) return preferred;
  return ["small.en", "small", "base.en", "base", "tiny.en"].find((id) => ready.has(id)) ?? null;
}
export function cancelTranscription() {
  task?.abort();
}
export async function downloadModel(id: string, notify: (e: unknown) => void) {
  if (task) throw new Error("Finish or cancel the current transcription task");
  const m = catalog.find((m) => m.id === id);
  if (!m) throw new Error("Unknown local model");
  if (await existing(m)) return modelStatus();
  const controller = new AbortController();
  task = controller;
  await fs.mkdir(directory(), { recursive: true });
  const file = path.join(directory(), `ggml-${id}.bin`),
    part = file + ".part";
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  function update(message: string, percent?: number) {
    progress = { id, message, percent };
    notify({ type: "transcription", progress });
  }
  try {
    update("Downloading", 0);
    const response = await fetch(
      `https://huggingface.co/ggerganov/whisper.cpp/resolve/${revision}/ggml-${id}.bin`,
      { signal: controller.signal },
    );
    if (!response.ok || !response.body)
      throw new Error("Model download failed: " + response.status);
    handle = await fs.open(part, "w");
    let size = 0,
      last = 0;
    const h = createHash("sha256");
    for await (const data of response.body as any) {
      controller.signal.throwIfAborted();
      size += data.length;
      if (size > m.bytes) throw new Error("Unexpected model size");
      h.update(data);
      await handle.write(data);
      if (Date.now() - last > 250) {
        update("Downloading", Math.floor((size / m.bytes) * 100));
        last = Date.now();
      }
    }
    if (size !== m.bytes || h.digest("hex") !== m.sha)
      throw new Error("Model verification failed");
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(part, file);
    update("Ready", 100);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    await handle?.close();
    await fs.rm(part, { force: true });
    task = null;
    progress = null;
    notify({ type: "transcription", progress: null });
  }
  return modelStatus();
}
function processRun(
  command: string,
  args: string[],
  signal: AbortSignal,
  notify: (s: string) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      signal,
      env: { ...process.env, GGML_BACKEND_PATH: path.dirname(runtime()) },
    });
    let errors = "";
    child.stdout.resume();
    child.stderr.on("data", (d) => {
      errors = (errors + d).slice(-3000);
      const percent = String(d).match(/progress.*?(\d+)%/);
      if (percent) notify("Transcribing " + percent[1] + "%");
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(
            new Error(
              signal.aborted
                ? "Transcription cancelled"
                : errors || "Transcription failed",
            ),
          ),
    );
  });
}
export async function transcribeLocal(
  file: string,
  id: string,
  cache: string,
  notify: (s: string) => void,
) {
  if (task) throw new Error("Finish or cancel the current transcription task");
  const m = catalog.find((m) => m.id === id);
  if (!m) throw new Error("Choose a local model");
  const model = await existing(m);
  if (!model) throw new Error("Download this model first");
  const controller = new AbortController();
  task = controller;
  const dir = path.join(cache, "transcribe-" + crypto.randomUUID());
  await fs.mkdir(dir, { recursive: true });
  try {
    notify("Verifying local model…");
    if ((await hash(model)) !== m.sha)
      throw new Error("Model verification failed");
    controller.signal.throwIfAborted();
    const wav = path.join(dir, "audio.wav"),
      out = path.join(dir, "transcript");
    notify("Preparing audio…");
    await processRun(
      binary("ffmpeg"),
      [
        "-v",
        "error",
        "-y",
        "-i",
        file,
        "-vn",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-c:a",
        "pcm_s16le",
        wav,
      ],
      controller.signal,
      notify,
    );
    notify("Detecting speech…");
    const analysis = await detectSpeech(wav, binary("ffmpeg"), speechRuntime(), speechModel(), controller.signal);
    if (!analysis.activity.length) return { words: [], analysis };
    notify("Aligning words to speech…");
    await processRun(
      runtime(),
      [
        "-m",
        model,
        "-f",
        wav,
        "-l",
        id.endsWith(".en") ? "en" : "auto",
        "-ojf",
        "-of",
        out,
        "-ml",
        "1",
        "-sow",
        "-pp",
        "-ng",
        "--vad",
        "-vm", speechModel(),
        "--vad-min-speech-duration-ms", "80",
        "--vad-min-silence-duration-ms", "200",
        "--vad-speech-pad-ms", "30",
      ],
      controller.signal,
      notify,
    );
    const json = JSON.parse(await fs.readFile(out + ".json", "utf8"));
    const words = parseWhisperWords(json);
    const repaired = repairWordTimings(words, analysis);
    return {words: repaired.map(w=>({...w,timingUncertain:subtractQuiet(w,analysis.quiet).length!==1,start:w.start/1e6,end:w.end/1e6})), analysis};
  } finally {
    task = null;
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Existing transcript repair only changes timing; originals and recognized text remain intact. */
export async function repairTranscriptTiming<T extends SpeechRange & {text:string}>(
  file:string, words:T[], cache:string, notify:(message:string)=>void, preferredModel?: string,
) {
  // Repair corrected transcripts using an installed acoustic model, preserving
  // word identities and wording. No background model downloads.
  const ordered = [...catalog].sort((a,b) => Number(b.id === preferredModel)-Number(a.id === preferredModel));
  let model: string | undefined;
  for (const m of ordered) if (await existing(m)) { model = m.id; break; }
  if (!model) throw new Error("Install a local transcription model before checking word timing");
  const result = await transcribeLocal(file, model, cache, notify);
  const recognized = result.words.map(w => ({ ...w, start: Math.round(w.start*1e6), end: Math.round(w.end*1e6) }));
  return { words: alignExistingWords(words, recognized, result.analysis), analysis: result.analysis };
}
export async function analyzeSpeechBoundaries(file:string, cache:string, notify:(message:string)=>void) {
  if(task) throw new Error("Finish or cancel the current transcription task");
  const controller=new AbortController();
  task=controller;
  const dir = path.join(cache, "speech-" + crypto.randomUUID());
  await fs.mkdir(dir, {recursive:true});
  try {
    notify("Checking speech boundaries…");
    const wav = path.join(dir,"audio.wav");
    await processRun(binary("ffmpeg"),["-v","error","-y","-i",file,"-vn","-ar","16000","-ac","1",wav],controller.signal,notify);
    return await detectSpeech(wav,binary("ffmpeg"),speechRuntime(),speechModel(),controller.signal);
  } finally { task=null; await fs.rm(dir,{recursive:true,force:true}); }
}
