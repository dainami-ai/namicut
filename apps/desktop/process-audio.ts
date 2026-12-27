import { soundSelection, type SoundChange, type SoundCommand } from "../../packages/project-core/sound";
import { checkOperation } from "../../packages/project-core/operation-scope";
import { audition, autoOptions, checkRender, measureAudio, type AutoOptions, type AutoPlan } from "./speech-trial";
import { methods, type Method, type SpeechReport } from "../../packages/project-core/speech-quality";
import { echoEstimate, echoFilter } from "./echo";
import { MediaSlots } from "./media-slots";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { binary, type ProjectStore } from "../../packages/project-core/store";
import type { Asset, Project } from "../../packages/project-core";

type Action = Method | "auto";
type Echo = {delayMs:number; gain:number};
type Request = AutoOptions & { echo?:Echo; action: Action | "status" | "cancel"; jobId?: string; assetId?: string; revision?: number; humHz?: number; targetLufs?: number; reductionDb?: number };
type Job = {
  mix?: boolean; plan?:AutoPlan; report?:SpeechReport;
  id: string; projectId: string; assetId: string; action: Action; humHz: number; targetLufs?: number; reductionDb: number;
  echo?:Echo; detected?:Echo; gainDb?: number; inputLufs?: number; peakLimited?: boolean;
  state: "queued" | "running" | "ready" | "failed" | "cancelled";
  stage: string; error?: string; voiceId?: string; musicId?: string;
};

export function cleanupFilter(humHz: number, reductionDb = 14, floorDb = -28) {
  if (!Number.isFinite(floorDb) || floorDb < -80 || floorDb > -20) throw Error("Invalid noise floor");
  if (!Number.isFinite(reductionDb) || reductionDb < 1 || reductionDb > 30) throw Error("reductionDb must be 1–30");
  if (![0,50,60,100,120].includes(humHz)) throw Error("humHz must be 0, 50, 60, 100 or 120");
  // At 48 kHz afftdn has 25 ms latency. Flush the tail before dropping the delayed prefix.
  return ["apad=pad_len=1200", ...(humHz ? [
    `bandreject=f=${humHz}:t=h:w=6`, `bandreject=f=${2*humHz}:t=h:w=8`,
  ] : []), `afftdn=nr=${reductionDb}:nf=${floorDb}:gs=5`,"atrim=start_sample=1200","asetpts=PTS-STARTPTS"].join(",");
}

export function speechFilters(job: Pick<Job, "action" | "humHz" | "reductionDb">, samples: number, echo?: Echo, floorDb?: number) {
  return ["aresample=48000:first_pts=0",
    ...(echo ? [echoFilter(echo.delayMs,echo.gain)] : []),
    ...(["denoise","enhance"].includes(job.action) ? [cleanupFilter(job.humHz,job.reductionDb,floorDb)] : []),
    ...(job.action==="level" ? ["dynaudnorm=f=150:g=5:p=0.85:m=10:r=0.15:b=1"] : []),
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

// A completed job and an audible treatment are separate facts. Recompute the
// placement from the current project, including after a trim, undo or retry.
export function voicePlacement(p: Project, assetId: string, voiceId: string) {
  const active = (c: Project["clips"][number]) => !c.muted && c.volume > 0 && c.sourceStream !== "picture" &&
    !p.tracks.find(t => t.id === c.trackId)?.muted;
  const clips = p.clips.filter(c => c.assetId === voiceId || (c.denoise?.enabled && c.denoise.voiceId === voiceId));
  const originals = p.clips.filter(c => c.assetId === assetId && !(c.denoise?.enabled && c.denoise.voiceId === voiceId) && active(c));
  const state = !p.assets.some(a => a.id === voiceId) ? "missing" :
    !clips.length ? "unplaced" : clips.some(active) ? "placed" : "muted";
  return { revision:p.revision, state, voiceClips:clips.length, unmutedOriginals:originals.length,
    hint:state === "missing" ? "The result is no longer in Materials. Check history or process again." :
      state === "unplaced" ? "Only in Materials. After placing the originals, use audioApply with the intended clipIds and voiceId. Verify the mix." :
      state === "muted" ? "Check voice clip and lane levels before exporting." :
      "Check sound across cuts. Confirm each intended take has the right voice and no duplicate audio." };
}

// Advanced jobs register assets only. A requested mix commits the new asset and clip settings together.
export class AudioProcessing {
  constructor(private slots = new MediaSlots()) {}
  private jobs = new Map<string, { job: Job; controller: AbortController; owner?: string }>();
  private queue = Promise.resolve();
  active(projectId: string) {
    return [...this.jobs.values()].some(({job}) => job.projectId === projectId && (job.state === "queued" || job.state === "running"));
  }
  revoke(owner: string, projectId?: string) {
    for (const [id, entry] of this.jobs) if (entry.owner === owner && (!projectId || entry.job.projectId === projectId)) {
      entry.controller.abort();
      this.jobs.delete(id);
    }
  }
  stop() { for (const entry of this.jobs.values()) entry.controller.abort(); }

  /** One user/agent operation. Commit the derived file and mix together so undo never leaves a half-applied edit. */
  async mix(store: ProjectStore, req: SoundChange & { revision: number }, owner?: string, agent?: string) {
    checkOperation();
    const p = store.project;
    if (!p || p.revision !== req.revision) throw Error("Read the current project revision first");
    const { source } = soundSelection(p, req);
    const change: SoundCommand = { type: "sound", clipIds: req.clipIds, denoise: req.denoise, volume: req.volume, agent };
    if (!change.denoise) {
      const saved = await store.commit(change, req.revision, { projectId: p.id, directory: store.directory });
      return { state: "ready", revision: saved.revision };
    }
    return this.request(store, { action: "denoise", assetId: source.id, revision: req.revision }, owner, change);
  }

  async request(store: ProjectStore, req: Request, owner?: string, mix?: SoundCommand) {
    checkOperation();
    const p = store.project;
    if (!p) throw Error("Open a project first");
    if (req.action === "status" || req.action === "cancel") {
      const entry = this.jobs.get(req.jobId ?? "");
      if (!entry || entry.owner !== owner || entry.job.projectId !== p.id) throw Error("Audio job not found in this project");
      if (req.action === "cancel" && entry.job.stage !== "saving") entry.controller.abort();
      const {job} = entry;
      return { ...job, ...(job.state === "ready" && job.voiceId ?
        {placement:voicePlacement(p,job.assetId,job.voiceId)} : {}) };
    }
    if (req.action !== "auto" && !methods.includes(req.action)) throw Error("Choose auto, denoise, level, normalize, enhance, deecho or separate");
    if (req.action!=="auto" && [req.policy,req.methods,req.compareOnly,req.sampleStartsUs].some(v=>v!==undefined))
      throw Error("Use auto for comparisons, sampling and policy");
    if (p.revision !== req.revision) throw Error("Read the current project revision first");
    const asset = p.assets.find(a => a.id === req.assetId);
    if (!asset?.hasAudio) throw Error("Choose a source with audio");
    const plan=req.action==="auto" ? autoOptions(req,asset.duration) : undefined;
    const planKey=JSON.stringify(plan);
    const humHz = req.humHz ?? 0;
    const echo = req.echo && { delayMs:req.echo.delayMs, gain:req.echo.gain };
    if (echo!==undefined) {
      if (!echo || req.action!=="deecho") throw Error("echo applies only to deecho");
      echoFilter(echo.delayMs,echo.gain);
    }
    const echoKey=JSON.stringify(echo);
    const reductionDb = req.reductionDb ?? 14;
    if(plan?.methods?.includes("normalize") && req.targetLufs===undefined) throw Error("Specify targetLufs to compare normalization");
    const targetLufs = req.targetLufs ?? (req.action === "normalize" || req.action === "enhance" ? -16 : undefined);
    if (targetLufs !== undefined && (!Number.isFinite(targetLufs) || targetLufs < -30 || targetLufs > -10))
      throw Error("targetLufs must be -30 to -10");
    cleanupFilter(humHz,reductionDb);
    if (req.action !== "denoise" && req.action !== "enhance" && (humHz || req.reductionDb !== undefined)) throw Error("humHz and reductionDb apply only to denoise or enhance");
    const provider = process.env.NAMI_DEMUCS ?? (process.platform === "win32" ? undefined : path.join(os.homedir(), ".local", "bin", "demucs"));
    const stat = await fs.stat(await store.assetPath(asset.id));
    const fingerprint = [asset.path, stat.size, stat.mtimeMs].join(":");
    const saved = p.assets.filter(a => {
      const info=a.processed;
      if(!info || info.fingerprint!==fingerprint || info.sourceId!==asset.id || info.targetLufs!==targetLufs) return false;
      if(plan) return !plan.compareOnly && info.automatic?.key===planKey && !info.automatic.report.trials.some(t=>t.rejected && t.method==="separate");
      return !info.automatic && info.action===req.action && info.humHz===humHz &&
        (info.reductionDb ?? 14)===reductionDb && JSON.stringify(info.echo)===echoKey;
    });
    const voice = saved.findLast(a => a.processed?.stem === "voice");
    const music = saved.find(a => a.processed?.stem === "music" && a.processed.run === voice?.processed?.run);
    if (voice && (music || voice.processed?.action !== "separate")) {
      const present = await Promise.all([voice, music].map(async a => {
        if (!a) return true;
        try { return (await fs.stat(await store.assetPath(a.id))).size > 0; } catch { return false; }
      }));
      const current = store.project;
      if (!current || current.id !== p.id) throw Error("Open the original project again");
      if (mix && present.every(Boolean)) {
        checkOperation();
        const saved = await store.commit({ ...mix, voiceId: voice.id }, p.revision, { projectId: p.id, directory: store.directory });
        return { state: "ready", voiceId: voice.id, placement: voicePlacement(saved, asset.id, voice.id) };
      }
      if (present.every(Boolean)) return {state:"ready", voiceId:voice.id, musicId:music?.id,
        placement:voicePlacement(current,asset.id,voice.id), report:voice.processed?.automatic?.report};
    }
    if (req.action === "separate" && (!provider || !path.isAbsolute(provider) ||
        !await fs.stat(provider).then(s => s.isFile(), () => false)))
      throw Error("Music separation unavailable. Configure NAMI_DEMUCS with the local Demucs executable and cached HTDemucs model.");
    if (store.project?.revision !== req.revision) throw Error("Project changed while checking audio");
    checkOperation();
    for (const {job, owner: caller} of this.jobs.values()) {
      if (caller !== owner || mix || job.mix) continue;
      if (job.projectId === p.id && job.assetId === asset.id && job.action === req.action && JSON.stringify(job.plan)===planKey && job.humHz === humHz &&
          job.reductionDb === reductionDb && job.targetLufs === targetLufs && JSON.stringify(job.echo)===echoKey &&
          (job.state === "queued" || job.state === "running")) return {...job};
    }
    const job: Job = {mix: mix ? true : undefined, id:randomUUID(), projectId:p.id, assetId:asset.id, action:req.action, plan, echo, humHz, targetLufs, reductionDb, state:"queued",stage:"waiting"};
    const controller = new AbortController();
    for (const [id, entry] of this.jobs) {
      if (this.jobs.size < 100) break;
      if (entry.job.state !== "queued" && entry.job.state !== "running") this.jobs.delete(id);
    }
    if (this.jobs.size >= 100) throw Error("Audio queue full");
    this.jobs.set(job.id,{job,controller,owner});
    this.queue = this.queue.then(() => this.slots.run(() => this.run(store, asset, job, controller.signal, provider, mix, p.revision),controller.signal)).catch(e => {
      job.state = controller.signal.aborted ? "cancelled" : "failed";
      if (job.state === "failed") job.error = owner ? "Audio processing failed during " + job.stage : String(e?.message || e);
    });
    return {...job};
  }

  private async run(store: ProjectStore, asset: Asset, job: Job, signal: AbortSignal, provider?: string, mix?: SoundCommand, revision?: number) {
    signal.throwIfAborted();
    checkOperation();
    job.state = "running";
    job.stage = "decoding";
    const directory = store.directory;
    const src = await store.assetPath(asset.id);
    const before = await fs.stat(src);
    const verifySource=async ()=>{
      const after=await fs.stat(src);
      const current=store.project;
      if (!current || current.id!==job.projectId || store.directory!==directory ||
          !current.assets.some(a=>a.id===asset.id && a.path===asset.path && a.duration===asset.duration) ||
          before.size!==after.size || before.mtimeMs!==after.mtimeMs || await store.assetPath(asset.id)!==src)
        throw Error("Source changed while processing. Read the project again.");
      signal.throwIfAborted();
      return current;
    };
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "namicut-speech-"));
    const assets: Asset[] = [];
    const ff = (...args: string[]) => execute(binary("ffmpeg"), ["-nostdin","-v","error","-threads","2","-filter_threads","1",...args], tmp, signal);
    const split = async (args:string[],folder:string) => {
      if(!provider || !path.isAbsolute(provider) || !await fs.stat(provider).then(s=>s.isFile(),()=>false))
        throw Error("Offline Demucs unavailable");
      await ff("-y",...args,"-af","aresample=44100:first_pts=0","-ar","44100","-ac","2","input.wav");
      await execute(provider, ["-n","hf://htdemucs","--two-stems","vocals","--device","cpu","--shifts","0","-o",folder,"input.wav"], tmp, signal);
    };
    try {
      const input = ["-i",src,"-map","0:a:0","-vn"];
      const samples = Math.round(asset.duration * 48000 / 1e6);
      const plan=job.plan;
      let method=job.action;
      let reference:Float32Array|undefined;
      let humHz=job.humHz;
      let folder="out";
      if (plan) {
        job.stage="sampling";
        const trial=await audition(ff,tmp,src,plan,job.targetLufs,async (choice,hum,floor,repeat,count)=>{
          job.stage="comparing "+choice;
          let args=["-i","probe.wav"];
          if(choice==="separate"){
            await split(args,"trial");
            args=["-i","trial/htdemucs/input/vocals.wav"];
          }
          const filters=speechFilters({...job,action:choice,humHz:hum},count,choice==="deecho"?repeat:undefined,floor);
          const file=choice+".wav";
          await ff(...args,"-af",filters.join(","),"-c:a","pcm_f32le",file);
          return file;
        },signal);
        signal.throwIfAborted();
        job.report=trial.report;
        if(plan.compareOnly || trial.report.selected==="original") {
          await verifySource();
          job.stage=plan.compareOnly?"compared":"unchanged";
          job.state="ready";
          return;
        }
        method=trial.report.selected;
        reference=trial.sample;
        if(method==="deecho") job.detected=trial.repeat;
        if(method==="denoise" || method==="enhance") humHz=trial.report.humHz;
        if(plan.ranges.length===1 && plan.ranges[0].length===asset.duration) folder="trial";
      }
      if(method==="auto") throw Error("Missing speech analysis");
      const separate=method==="separate";
      if(separate && folder!=="trial") {
        job.stage="separating";
        await split(input,folder);
      }
      if (job.action==="deecho" && !job.echo) {
        job.stage="finding echo";
        await ff(...input,"-t","6","-ac","1","-ar","8000","-f","f32le","sample.raw");
        const raw=await fs.readFile(path.join(tmp,"sample.raw"));
        job.detected=echoEstimate(new Float32Array(raw.buffer,raw.byteOffset,raw.byteLength/4));
        if (!job.detected) throw Error("No reliable single echo found in the first six seconds. Check the source or supply measured echo settings.");
      }
      for (const stem of (["voice","music"] as const)) {
        if (!separate && stem === "music") continue;
        const file = path.join(tmp, stem + ".wav");
        const stemName = stem === "voice" ? "vocals" : "no_vocals";
        const args = separate ? ["-i", folder+"/htdemucs/input/"+stemName+".wav"] : input;
        const echo = job.echo ?? job.detected;
        const filters = speechFilters({...job,action:method,humHz}, samples, echo,job.report?.filterFloorDb);
        if ((plan || job.targetLufs !== undefined) && stem === "voice") {
          job.stage = "measuring";
          const {lufs,peak}=await measureAudio(ff,args,filters,false);
          const maximum=plan ? Math.max(peak,(await measureAudio(ff,args,filters,true)).peak) : peak;
          const gain=loudnessGain(lufs,maximum,job.targetLufs ?? lufs);
          Object.assign(job,gain);
          filters.push("volume="+gain.gainDb+"dB");
        }
        job.stage = job.action === "denoise" ? "denoising" : "aligning";
        await ff(...args,"-af",filters.join(","),"-c:a","pcm_s24le",file);
        signal.throwIfAborted();
        if (plan && reference && job.report && stem==="voice") {
          job.stage="verifying";
          const metrics=await checkRender(ff,tmp,file,plan,reference,method,job.detected && job.detected.delayMs*8);
          job.report.final={...metrics,samples};
        }
        checkOperation();
        signal.throwIfAborted();
        // Recording-only projects may have no imported media directory yet.
        await fs.mkdir(path.join(directory, "media"), { recursive: true });
        await verifySource();
        const made = await store.readMedia(file,{trusted:true,mode:"copy"});
        assets.push(made);
        if (!made.hasAudio || Math.abs(made.duration - asset.duration) > 22) throw Error("Audio duration mismatch");
        delete made.originalPath;
        made.duration = asset.duration;
        made.name = asset.name + " · " + (separate ? stem : method === "denoise" ? "cleaned" : method) + ".wav";
        made.processed = {sourceId:asset.id, action:method, automatic:plan && job.report ? {key:JSON.stringify(plan),report:job.report} : undefined, echo:job.echo, detected:job.detected, humHz, reductionDb:job.reductionDb, targetLufs:job.targetLufs, stem, run:job.id, fingerprint:[asset.path, before.size, before.mtimeMs].join(":")};
      }
      const current=await verifySource();
      signal.throwIfAborted();
      checkOperation();
      job.stage = "saving";
      const context = { projectId: job.projectId, directory };
      if (mix) {
        if (revision !== current.revision) throw Error("The project changed during denoising. Check your selection and retry.");
        await store.commit({ ...mix, voice: assets[0], voiceId: assets[0].id }, revision, context);
      } else await store.commit({type:"import",assets,insert:false}, current.revision,context);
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
