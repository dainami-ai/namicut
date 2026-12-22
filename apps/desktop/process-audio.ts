import { echoEstimate, echoFilter } from "./echo";
import { MediaSlots } from "./media-slots";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { binary, type ProjectStore } from "../../packages/project-core/store";
import type { Asset } from "../../packages/project-core";

type Action = "denoise" | "separate" | "normalize" | "enhance" | "deecho";
type Echo = {delayMs:number; gain:number};
type Request = { echo?:Echo; action: Action | "status" | "cancel"; jobId?: string; assetId?: string; revision?: number; humHz?: number; targetLufs?: number; reductionDb?: number };
type Job = {
  id: string; projectId: string; assetId: string; action: Action; humHz: number; targetLufs?: number; reductionDb: number;
  echo?:Echo; detected?:Echo; gainDb?: number; inputLufs?: number; peakLimited?: boolean;
  state: "queued" | "running" | "ready" | "failed" | "cancelled";
  stage: string; error?: string; voiceId?: string; musicId?: string;
};

export function cleanupFilter(humHz: number, reductionDb = 14) {
  if (!Number.isFinite(reductionDb) || reductionDb < 1 || reductionDb > 30) throw Error("reductionDb must be 1–30");
  if (![0,50,60,100,120].includes(humHz)) throw Error("humHz must be 0, 50, 60, 100 or 120");
  // At 48 kHz afftdn has 25 ms latency. Flush the tail before dropping the delayed prefix.
  return ["apad=pad_len=1200", ...(humHz ? [
    `bandreject=f=${humHz}:t=h:w=6`, `bandreject=f=${2*humHz}:t=h:w=8`,
  ] : []), `afftdn=nr=${reductionDb}:nf=-28:gs=5`,"atrim=start_sample=1200","asetpts=PTS-STARTPTS"].join(",");
}

export function speechFilters(job: Pick<Job, "action" | "humHz" | "reductionDb">, samples: number, echo?: Echo) {
  return ["aresample=48000:first_pts=0",
    ...(echo ? [echoFilter(echo.delayMs,echo.gain)] : []),
    ...(["denoise","enhance"].includes(job.action) ? [cleanupFilter(job.humHz,job.reductionDb)] : []),
    ...(job.action==="enhance" ? ["equalizer=f=3000:t=q:w=1:g=1","acompressor=threshold=0.12:ratio=2:attack=2:release=130"] : []),
    // Pin both passes. Otherwise loudnorm can negotiate 192 kHz through the
    // compressor and measure different transients from the final 48 kHz WAV.
    "aformat=sample_rates=48000:sample_fmts=fltp",
    "apad=whole_len="+samples, "atrim=end_sample="+samples];
}

// Preserve dynamics and timing. A peak-limited result may be quieter than requested.
export function loudnessGain(inputLufs:number,peakDb:number,targetLufs:number) {
  if (![inputLufs,peakDb,targetLufs].every(Number.isFinite)) throw Error("No measurable programme loudness");
  const desired = targetLufs-inputLufs;
  const gainDb = Math.min(desired,-1.5-peakDb);
  return {inputLufs,gainDb,peakLimited:gainDb<desired};
}

async function execute(bin: string, args: string[], cwd: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const log = await new Promise<string>((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ["ignore","ignore","pipe"], windowsHide: true,
      env: { ...process.env, HF_HUB_OFFLINE: "1", OMP_NUM_THREADS:"2", MKL_NUM_THREADS:"2" } });
    const abort = () => { child.kill(); };
    signal.addEventListener("abort", abort, {once:true});
    let error = "";
    child.stderr!.on("data", b => { error = (error + b).slice(-4000); });
    child.on("error", reject);
    child.on("close", code => {
      signal.removeEventListener("abort", abort);
      if (code === 0) resolve(error);
      else reject(Error(path.basename(bin) + " failed: " + error.trim().split("\n").pop()));
    });
  });
  signal.throwIfAborted();
  return log;
}

// One local worker. Only register derived assets here. Applying them is a separate revision-checked edit.
export class AudioProcessing {
  constructor(private slots = new MediaSlots()) {}
  private jobs = new Map<string, { job: Job; controller: AbortController }>();
  private queue = Promise.resolve();
  active(projectId: string) {
    return [...this.jobs.values()].some(({job}) => job.projectId === projectId && (job.state === "queued" || job.state === "running"));
  }
  stop() { for (const entry of this.jobs.values()) entry.controller.abort(); }

  async request(store: ProjectStore, req: Request) {
    const p = store.project;
    if (!p) throw Error("Open a project first");
    if (req.action === "status" || req.action === "cancel") {
      const entry = this.jobs.get(req.jobId ?? "");
      if (!entry || entry.job.projectId !== p.id) throw Error("Audio job not found in this project");
      if (req.action === "cancel" && entry.job.stage !== "saving") entry.controller.abort();
      return { ...entry.job };
    }
    if (req.action !== "denoise" && req.action !== "separate" && req.action !== "normalize" && req.action !== "deecho" && req.action !== "enhance") throw Error("Choose denoise, normalize, enhance, deecho or separate");
    if (p.revision !== req.revision) throw Error("Read the current project revision first");
    const asset = p.assets.find(a => a.id === req.assetId);
    if (!asset?.hasAudio) throw Error("Choose a source with audio");
    const humHz = req.humHz ?? 0;
    const echo = req.echo && { delayMs:req.echo.delayMs, gain:req.echo.gain };
    if (echo!==undefined) {
      if (!echo || req.action!=="deecho") throw Error("echo applies only to deecho");
      echoFilter(echo.delayMs,echo.gain);
    }
    const echoKey=JSON.stringify(echo);
    const reductionDb = req.reductionDb ?? 14;
    const targetLufs = req.targetLufs ?? (req.action === "normalize" || req.action === "enhance" ? -16 : undefined);
    if (targetLufs !== undefined && (!Number.isFinite(targetLufs) || targetLufs < -30 || targetLufs > -10))
      throw Error("targetLufs must be -30 to -10");
    cleanupFilter(humHz,reductionDb);
    if (req.action !== "denoise" && req.action !== "enhance" && (humHz || req.reductionDb !== undefined)) throw Error("humHz and reductionDb apply only to denoise or enhance");
    const provider = process.env.NAMI_DEMUCS ?? (process.platform === "win32" ? undefined : path.join(os.homedir(), ".local", "bin", "demucs"));
    const stat = await fs.stat(await store.assetPath(asset.id));
    const fingerprint = [asset.path, stat.size, stat.mtimeMs].join(":");
    const saved = p.assets.filter(a => a.processed?.fingerprint === fingerprint &&
      a.processed.sourceId === asset.id && a.processed.action === req.action && a.processed.humHz === humHz &&
      (a.processed.reductionDb ?? 14) === reductionDb && a.processed.targetLufs === targetLufs && JSON.stringify(a.processed.echo)===echoKey);
    const voice = saved.findLast(a => a.processed?.stem === "voice");
    const music = saved.find(a => a.processed?.stem === "music" && a.processed.run === voice?.processed?.run);
    if (voice && (music || req.action !== "separate")) {
      const present = await Promise.all([voice, music].map(async a => {
        if (!a) return true;
        try { return (await fs.stat(await store.assetPath(a.id))).size > 0; } catch { return false; }
      }));
      if (present.every(Boolean)) return {state:"ready", voiceId:voice.id, musicId:music?.id};
    }
    if (req.action === "separate" && (!provider || !path.isAbsolute(provider) ||
        !await fs.stat(provider).then(s => s.isFile(), () => false)))
      throw Error("Music separation unavailable. Configure NAMI_DEMUCS with the local Demucs executable and cached HTDemucs model.");
    if (store.project?.revision !== req.revision) throw Error("Project changed while checking audio");
    for (const {job} of this.jobs.values()) {
      if (job.projectId === p.id && job.assetId === asset.id && job.action === req.action && job.humHz === humHz &&
          job.reductionDb === reductionDb && job.targetLufs === targetLufs && JSON.stringify(job.echo)===echoKey &&
          (job.state === "queued" || job.state === "running")) return {...job};
    }
    const job: Job = {id:randomUUID(), projectId:p.id, assetId:asset.id, action:req.action, echo, humHz, targetLufs, reductionDb, state:"queued",stage:"waiting"};
    const controller = new AbortController();
    for (const [id, entry] of this.jobs) {
      if (this.jobs.size < 100) break;
      if (entry.job.state !== "queued" && entry.job.state !== "running") this.jobs.delete(id);
    }
    if (this.jobs.size >= 100) throw Error("Audio queue full");
    this.jobs.set(job.id,{job,controller});
    this.queue = this.queue.then(() => this.slots.run(() => this.run(store, asset, job, controller.signal, provider),controller.signal)).catch(e => {
      job.state = controller.signal.aborted ? "cancelled" : "failed";
      if (job.state === "failed") job.error = String(e?.message || e);
    });
    return {...job};
  }

  private async run(store: ProjectStore, asset: Asset, job: Job, signal: AbortSignal, provider?: string) {
    signal.throwIfAborted();
    job.state = "running";
    job.stage = "decoding";
    const directory = store.directory;
    const src = await store.assetPath(asset.id);
    const before = await fs.stat(src);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "namicut-speech-"));
    const assets: Asset[] = [];
    const ff = (...args: string[]) => execute(binary("ffmpeg"), ["-nostdin","-v","error","-threads","2","-filter_threads","1",...args], tmp, signal);
    const separate = job.action === "separate";
    try {
      const input = ["-i",src,"-map","0:a:0","-vn"];
      if (separate) {
        await ff(...input,"-af","aresample=44100:first_pts=0","-ar","44100","-ac","2","input.wav");
        job.stage = "separating";
        await execute(provider!, ["-n","hf://htdemucs","--two-stems","vocals","--device","cpu","--shifts","0","-o","out","input.wav"], tmp, signal);
      }
      if (job.action==="deecho" && !job.echo) {
        job.stage="finding echo";
        await ff(...input,"-t","6","-ac","1","-ar","8000","-f","f32le","sample.raw");
        const raw=await fs.readFile(path.join(tmp,"sample.raw"));
        job.detected=echoEstimate(new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4));
        if (!job.detected) throw Error("No reliable single echo found in the first six seconds. Check the source or supply measured echo settings.");
      }
      const samples = Math.round(asset.duration * 48000 / 1e6);
      for (const stem of (["voice","music"] as const)) {
        if (!separate && stem === "music") continue;
        const file = path.join(tmp, stem + ".wav");
        const stemName = stem === "voice" ? "vocals" : "no_vocals";
        const args = separate ? ["-i", "out/htdemucs/input/"+stemName+".wav"] : input;
        const echo = job.echo ?? job.detected;
        const filters = speechFilters(job, samples, echo);
        if (job.targetLufs !== undefined && stem === "voice") {
          job.stage = "measuring";
          const log = await ff("-v","info","-nostats",...args,"-af",
            [...filters,"loudnorm=print_format=json"].join(","),"-f","null","-");
          const report = JSON.parse(log.slice(log.lastIndexOf("{"),log.lastIndexOf("}")+1));
          const gain = loudnessGain(Number(report.input_i),Number(report.input_tp),job.targetLufs);
          Object.assign(job,gain);
          filters.push("volume="+gain.gainDb+"dB");
        }
        job.stage = job.action === "denoise" ? "denoising" : "aligning";
        await ff(...args,"-af",filters.join(","),"-c:a","pcm_s24le",file);
        signal.throwIfAborted();
        const made = await store.readMedia(file,{trusted:true,mode:"copy"});
        assets.push(made);
        if (!made.hasAudio || Math.abs(made.duration - asset.duration) > 22) throw Error("Audio duration mismatch");
        delete made.originalPath;
        made.duration = asset.duration;
        made.name = asset.name + " · " + (separate ? stem : job.action === "denoise" ? "cleaned" : job.action) + ".wav";
        made.processed = {sourceId:asset.id, action:job.action, echo:job.echo, detected:job.detected, humHz:job.humHz, reductionDb:job.reductionDb, targetLufs:job.targetLufs, stem, run:job.id, fingerprint:[asset.path, before.size, before.mtimeMs].join(":")};
      }
      const after = await fs.stat(src);
      const current = store.project;
      if (!current || current.id !== job.projectId || store.directory !== directory ||
          !current.assets.some(a => a.id === asset.id && a.path === asset.path && a.duration === asset.duration) ||
          before.size !== after.size || before.mtimeMs !== after.mtimeMs || await store.assetPath(asset.id) !== src)
        throw Error("Source changed while processing. Read the project again.");
      signal.throwIfAborted();
      job.stage = "saving";
      await store.commit({type:"import",assets,insert:false}, current.revision,{projectId:job.projectId,directory});
      job.voiceId = assets[0].id;
      job.musicId = assets[1]?.id;
      job.state = "ready";
      job.stage = "done";
    } finally {
      if (job.state !== "ready") for (const a of assets) {
        if (!store.project?.assets.some(x => x.id === a.id))
          await fs.rm(path.join(directory,a.path),{force:true}).catch(()=>{});
      }
      await fs.rm(tmp,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
    }
  }
}
