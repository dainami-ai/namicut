import { spawn } from "node:child_process";
import { SpeechEnergy, type SpeechAnalysis } from "../../packages/project-core/speech";

/** Stream decoded PCM; memory grows with 20 ms bins, never with raw media bytes. */
export function decodeSpeechBoundaries(file:string, ffmpeg:string, signal?:AbortSignal):Promise<SpeechAnalysis> {
  return new Promise((resolve,reject)=>{
    const energy=new SpeechEnergy();
    const child=spawn(ffmpeg,["-v","error","-i",file,"-map","0:a:0","-vn","-ar","16000","-ac","1","-f","s16le","pipe:1"],{signal});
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
