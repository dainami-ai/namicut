import { startReviewWorker, reviewTiming } from "./review-worker";
import { app } from "electron";
import { resources } from "./resources";
import { LocalModels } from "./local-models";
import { CUTOUT_MODEL } from "../../packages/project-core/cutout";
import { promises as fs } from "node:fs";
import path from "node:path";
import os, { availableParallelism } from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { chooseModel, turbo } from "../../packages/project-core/speech-policy";
import { atomic, binary } from "../../packages/project-core/store";
import { detectSpeech, plainNames } from "./speech-audio";
import { parseWhisperWords, speechWords } from "../../packages/project-core/word-alignment";
const revision = "5359861c739e955e79d9a303bcbc70fb988958b1";
const catalog = [
  { id:turbo, name:"Whisper Large v3 Turbo", bytes:574041195,
    sha:"394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2" },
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
let store: LocalModels | undefined;
export function localModels() {
  if (!store) {
    const root = app.getPath("userData");
    store = new LocalModels(root, [
      ...catalog.map(m => ({
        ...m, file: path.join(root, "models", "whisper", "ggml-" + m.id + ".bin"),
        shared: path.join(os.homedir(), ".cache/hyperframes/whisper/models", "ggml-" + m.id + ".bin"),
        url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/" + revision + "/ggml-" + m.id + ".bin",
      })),
      { id: "person", name: "Person cutout", file: path.join(root, "models", CUTOUT_MODEL.name),
        bytes: CUTOUT_MODEL.bytes, sha: CUTOUT_MODEL.sha256, url: CUTOUT_MODEL.url },
    ]);
  }
  return store;
}

export function removeModel(id: string) {
  return localModels().remove(id, file => {
    if (worker?.model === file) {
      worker.close();
      worker = undefined;
    }
  });
}

function runtime(name = "whisper-cli") {
  const folder = resources ? path.join(resources, "transcription")
    : path.join(__dirname, "..", "native", "transcription", "bin");
  return path.join(folder, process.platform === "win32" ? name + ".exe" : name);
}
function speechRuntime() {
  return runtime("whisper-vad-speech-segments");
}
function speechModel() {
  const folder = resources ? path.join(resources, "transcription")
    : path.join(__dirname, "..", "native", "transcription", "models");
  return path.join(folder, "ggml-silero-v6.2.0.bin");
}
export async function speechToolsReady() {
  const readable = async (file: string, mode: number) => {
    try { await fs.access(file, mode); return (await fs.stat(file)).isFile(); } catch { return false; }
  };
  return await readable(runtime(), fs.constants.X_OK) && await readable(speechRuntime(), fs.constants.X_OK)
    && await readable(speechModel(), fs.constants.R_OK);
}
export async function modelStatus() {
  return {
    models: await Promise.all(
      catalog.map(async (m) => ({
        mb: Math.round(m.bytes / 1e6),
        ...(await localModels().describe(m.id)),
      })),
    ),
    progress,
  };
}
/** True while a model download or a transcription runs (only one at a time). */
export function transcriptionBusy() {
  return !!task;
}
export async function installedModel(preferred = "auto", language = "en") {
  return chooseModel((await modelStatus()).models.filter(m=>m.ready).map(m=>m.id), preferred, language);
}
export function cancelModelDownload(id?: string) {
  if (progress && (!id || progress.id === id)) task?.abort();
}
export async function downloadModel(id: string, notify: (e: unknown) => void) {
  if (!catalog.some(m => m.id === id)) throw Error("Unknown local model");
  if (task && progress?.id !== id) throw Error("Finish or cancel the current transcription task");
  const store = localModels();
  if (progress?.id === id) {
    await store.download(id);
    return modelStatus();
  }
  const controller = new AbortController();
  task = controller;
  controller.signal.addEventListener("abort", () => store.cancel(id), {once:true});
  function update(percent: number) {
    progress = { id, message: "Downloading", percent };
    notify({ type: "transcription", progress });
  }
  try {
    update(0);
    await store.download(id, update);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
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
  cwd?: string,
) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      signal,
      cwd,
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
// All callers (Materials, film, timing repair and editor) use one local engine.
// Never let a second job replace the active controller while it verifies weights.
let speechTail = Promise.resolve();
type SpeechOptions = { language?:string; signal?:AbortSignal; force?:boolean; cpu?:boolean };
export function transcribeLocal(file:string, id:string, cache:string, notify:(s:string)=>void, options:SpeechOptions={}) {
  const next = speechTail.then(async () => {
    options.signal?.throwIfAborted();
    return localModels().use(id, () => recognize(file,id,cache,notify,options));
  });
  speechTail = next.then(()=>{},()=>{});
  return next;
}
let worker: ReturnType<typeof startReviewWorker> | undefined;
export async function prepareReviewSpeech(id: string, signal: AbortSignal) {
  const m = catalog.find(m => m.id === id);
  const model = m && await localModels().location(m.id);
  if (!m || !model) throw Error("Verify your local speech model.");
  const exe = runtime("review-speech");
  if (process.platform !== "darwin" || !(await fs.access(exe).then(() => true, () => false))) return;
  signal.throwIfAborted();
  if (worker?.model !== model || worker.closed) {
    worker?.close();
    worker = startReviewWorker(exe, model, speechModel(), id.endsWith(".en") ? "en" : "auto");
  }
  return worker;
}

// The CLI fallback uses the same 16 kHz samples without a second FFmpeg decode.
function wave(pcm: Uint8Array) {
  const file = Buffer.alloc(44 + pcm.byteLength);
  file.write("RIFF");
  file.writeUInt32LE(file.length - 8, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(16000, 24);
  file.writeUInt32LE(32000, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(pcm.byteLength, 40);
  file.set(pcm, 44);
  return file;
}

export async function reviewSpeech(bytes: Uint8Array, model: string, signal: AbortSignal) {
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length % 2 || bytes.length > 16 * 32000)
    throw Error("Invalid voice fragment.");
  const session = await prepareReviewSpeech(model, signal);
  if (session) {
    const result = await session.run(bytes, signal).catch(() => null);
    signal.throwIfAborted();
    if (result) {
      const { words } = timedResult(result.raw, result.analysis);
      if (words.length || !result.analysis.activity.length) return words;
    }
  }
  const dir = await fs.mkdtemp(path.join(app.getPath("temp"), "namicut-voice-"));
  try {
    signal.throwIfAborted();
    const file = path.join(dir, "mic.wav");
    await fs.writeFile(file, wave(bytes), { mode: 0o600 });
    const { words } = await recognize(file, model, dir, () => {}, { signal }, bytes.length);
    return words.map(({ text, start, end }) => ({ text, start, end }));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function recognize(
  file: string,
  id: string,
  cache: string,
  notify: (s: string) => void,
  options: SpeechOptions,
  interactiveBytes = 0,
) {
  const m = catalog.find((m) => m.id === id);
  if (!m) throw new Error("Choose a local model");
  const model = await localModels().location(m.id);
  if (!model) throw new Error("Download or repair this model in Settings → AI models.");
  const language = options.language ?? (id.endsWith(".en") ? "en" : "auto");
  if (language !== "en" && id.endsWith(".en")) throw Error("Choose a multilingual model for this language");
  const identity = async () => {
    const stat = await fs.stat(file);
    return createHash("sha256").update(JSON.stringify([file,stat.size,stat.mtimeMs,stat.ctimeMs,m.sha,language,"a:0/v1"])).digest("hex");
  };
  const key = await identity();
  const saved = path.join(cache,"speech",key+".json");
  options.signal?.throwIfAborted();
  if (!interactiveBytes && task) throw new Error("Finish or cancel the current transcription task");
  options.signal?.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort",cancel,{once:true});
  if (!interactiveBytes) task = controller;
  const dir = path.join(cache, "transcribe-" + crypto.randomUUID());
  try {
    await fs.mkdir(dir, { recursive: true });
    controller.signal.throwIfAborted();
    if (!interactiveBytes && !options.force) {
      const hit = await fs.readFile(saved,"utf8").then(s=>JSON.parse(s)).catch(()=>null);
      if (hit?.key === key && Array.isArray(hit.raw) && hit.analysis?.method === "silero-vad")
        return timedResult(hit.raw,hit.analysis);
    }
    const wav = interactiveBytes ? file : path.join(dir, "audio.wav"),
      out = path.join(dir, "transcript");
    notify("Preparing audio…");
    if (!interactiveBytes) await processRun(
      binary("ffmpeg"),
      [
        "-v",
        "error",
        "-y",
        "-i",
        file,
        "-map","0:a:0",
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
    const names = await plainNames(dir, { wav, out, model, vad: speechModel() });
    const analysis = await detectSpeech(
      names.wav, binary("ffmpeg"), speechRuntime(), names.vad, controller.signal,
      interactiveBytes ? Math.round(interactiveBytes * 1e6 / 32000) : undefined, names.cwd,
    );
    if (!analysis.activity.length && !options.force) {
      if (!interactiveBytes) await atomic(saved,{key,analysis,raw:[]});
      return { words: [], analysis };
    }
    notify("Aligning words to speech…");
    const recognizeWith = (cpu: boolean) => processRun(
      runtime(),
      [
        "-m",
        names.model,
        "-f",
        names.wav,
        "-l",
        language,
        "-ojf",
        "-of",
        names.out,
        "-ml",
        "1",
        "-sow",
        "-pp",
        ...(cpu ? ["-ng"] : []),
        ...(process.platform === "darwin" ? [] : ["-t", String(Math.min(8, Math.max(2, Math.floor(availableParallelism() * 0.75))))]),
        ...(interactiveBytes ? [] : [
          "--vad", "-vm", names.vad,
          "--vad-min-speech-duration-ms", "80",
          "--vad-min-silence-duration-ms", "200",
          "--vad-speech-pad-ms", "30",
        ]),
      ],
      controller.signal,
      notify,
      names.cwd,
    );
    const cpu = options.cpu || process.platform !== "darwin" || process.arch !== "arm64";
    try { await recognizeWith(cpu); }
    catch (error) {
      if (cpu || controller.signal.aborted) throw error;
      notify("Retrying on CPU…");
      await recognizeWith(true);
    }
    const json = JSON.parse(await fs.readFile(out + ".json", "utf8"));
    const raw = interactiveBytes ? reviewTiming(json.transcription, analysis) : parseWhisperWords(json);
    if (await identity() !== key) throw Error("The audio changed during transcription. Retry.");
    const result = timedResult(raw,analysis);
    if (!result.words.length && analysis.activity.length) throw Error("Speech detected but no words recognized. Check the language and retry.");
    if (!interactiveBytes) await atomic(saved,{key,analysis,raw});
    return result;
  } finally {
    options.signal?.removeEventListener("abort",cancel);
    if (!interactiveBytes) task = null;
    // Take the links away first, so clearing the folder can never reach the models behind them.
    if (process.platform === "win32") for (const link of ["model", "vad"]) await fs.unlink(path.join(dir, link)).catch(() => {});
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function timedResult(raw: ReturnType<typeof parseWhisperWords>, analysis: import("../../packages/project-core/speech").SpeechAnalysis) {
  const words = speechWords(raw,analysis).map(w=>({...w,start:w.start/1e6,end:w.end/1e6}));
  return { words,analysis };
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
