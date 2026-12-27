import { promises as fs } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { SpeechEnergy, merged, subtractQuiet, type SpeechAnalysis } from "../../packages/project-core/speech";

/** Stream decoded PCM; memory grows with 20 ms bins, never with raw media bytes. */
export function decodeSpeechBoundaries(file:string, ffmpeg:string, signal?:AbortSignal):Promise<SpeechAnalysis> {
  return new Promise((resolve,reject)=>{
    const energy=new SpeechEnergy();
    const child=spawn(ffmpeg,["-v","error","-i",file,"-map","0:a:0","-vn","-ar","16000","-ac","1","-f","s16le","pipe:1"],{ windowsHide: true, signal});
    let carry: number|undefined, errors="";
    child.stdout.on("data",(data:Buffer)=>{
      let offset=0;
      if(carry!==undefined && data.length) {
        const value=carry | (data[0]<<8);
        energy.push((value>=32768?value-65536:value)/32768);
        carry=undefined; offset=1;
      }
      for(;offset+1<data.length;offset+=2) energy.push(data.readInt16LE(offset)/32768);
      if(offset<data.length) carry=data[offset];
    });
    child.stderr.on("data",d=>{ errors=(errors+String(d)).slice(-2000); });
    child.on("error",reject);
    child.on("close",code=>{
      if(signal?.aborted) reject(new Error("Speech timing analysis cancelled"));
      else if(code!==0) reject(new Error(errors||"Cannot analyze this source’s audio"));
      else resolve(energy.finish());
    });
  });
}

/** Local speech classification tolerates the background noise that defeats a
 * simple volume gate. CLI segment values are centiseconds (whisper.cpp 1.8.6). */
type SpeechFiles = { wav: string; out: string; model: string; vad: string };
/**
 * Whisper on Windows can't open a path with letters like é or 陈 (a user name often has them). Run it inside the working
 * folder with short names there: two folder links that need no admin rights and go away with the folder.
 */
export async function plainNames(dir: string, files: SpeechFiles, windows = process.platform === "win32"): Promise<SpeechFiles & { cwd?: string }> {
  if (!windows || Object.values(files).every(f => /^[\x20-\x7e]*$/.test(f))) return files;
  try {
    await fs.symlink(path.dirname(files.model), path.join(dir, "model"), "junction");
    await fs.symlink(path.dirname(files.vad), path.join(dir, "vad"), "junction");
  } catch { return files; }
  return { cwd: dir, wav: path.relative(dir, files.wav), out: path.relative(dir, files.out),
    model: path.join("model", path.basename(files.model)), vad: path.join("vad", path.basename(files.vad)) };
}

export async function detectSpeech(
  wav: string, ffmpeg: string, executable: string, model: string, signal: AbortSignal, durationUs?: number, cwd?: string,
): Promise<SpeechAnalysis> {
  const duration = durationUs ?? (await decodeSpeechBoundaries(cwd ? path.resolve(cwd, wav) : wav, ffmpeg, signal)).duration;
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(executable, ["-f", wav, "-vm", model,
      "--vad-min-speech-duration-ms", "80", "--vad-min-silence-duration-ms", "200",
      "--vad-speech-pad-ms", "30"], { windowsHide: true, signal, cwd });
    let out = "", err = "";
    child.stdout.on("data", d => { out += d; if (out.length > 5_000_000) child.kill(); });
    child.stderr.on("data", d => { err = (err + d).slice(-3000); });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(out) : reject(new Error(err || "Speech detection failed")));
  });
  const activity = merged([...output.matchAll(/Speech segment \d+: start = ([\d.]+), end = ([\d.]+)/g)]
    .map(m => ({ start: Math.max(0, Math.round(Number(m[1]) * 10000)), end: Math.min(duration, Math.round(Number(m[2]) * 10000)) }))
    .filter(r => r.end > r.start));
  if (!/Detected \d+ speech segments/.test(output)) throw new Error("Unrecognized speech detector output");
  return { version: 1, method: "silero-vad", duration, activity, quiet: subtractQuiet({ start: 0, end: duration }, activity) };
}
