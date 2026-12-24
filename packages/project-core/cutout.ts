import { createHash } from "node:crypto";
import type { Asset, Project } from "./index";

/**
 * Make cut-out: a job that writes a see-through copy of a whole source (the person kept, the rest clear) with a
 * free person model, once per source. The engine never runs the model: the file is used as a mask file (masks.ts)
 * or placed like any clip. Pure helpers here; the job runs in apps/desktop/cutout-service.ts.
 */

/** U²-Net human segmentation (Apache-2.0), the model `npx hyperframes remove-background` uses. Fetched on first use. */
export const CUTOUT_MODEL = {
  name: "u2net_human_seg.onnx",
  url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx",
  bytes: 175_997_641,
  sha256: "01eb6a29a5c4d8edb30b56adad9bb3a2a0535338e480724a213e0acfd2d1c73c",
  inputSize: 320,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
} as const;

export type CutoutJob = {
  fast?: boolean;
  projectId: string;
  assetId: string;
  progress: number;
  state: "queued" | "running" | "ready" | "failed";
  /** The cut-out's asset once ready. */
  resultId?: string;
  error?: string;
};

/** "<name> · cut-out.webm" (the source's extension dropped). */
export function cutoutName(sourceName: string) {
  const dot = sourceName.lastIndexOf(".");
  return `${dot > 0 ? sourceName.slice(0, dot) : sourceName} · cut-out.webm`;
}
/** Identity of a source file's content as the job saw it: a changed file gives a new key (and a new cut-out). */
export function sourceKey(asset: Pick<Asset, "id" | "duration">, file: { size: number; mtimeMs: number }) {
  return createHash("sha256").update(`${asset.id}\n${asset.duration}\n${file.size}\n${Math.round(file.mtimeMs)}`).digest("hex").slice(0, 12);
}
/** Where the cut-out of a source with key `key` lives in the project folder. */
export const cutoutPath = (asset: Pick<Asset, "name">, key: string) => `media/cut-outs/${key}/${cutoutName(asset.name)}`;
/** The cut-out already made for this source content, if any (the cache). */
export const cachedCutout = (p: Project, asset: Pick<Asset, "name">, key: string) => p.assets.find((a) => a.path === cutoutPath(asset, key));

const rate = (r?: string) => {
  const [n, d] = String(r || "0/1").split("/").map(Number);
  return d ? n / d : n || 0;
};
/**
 * Frames the job reads: the whole source at its own rate. A variable-rate source (screen and camera .mov
 * recordings) is read as a constant-rate copy at its average rate, so every output frame sits on one clock.
 */
export function framePlan(stream: { r_frame_rate?: string; avg_frame_rate?: string; duration?: string | number; nb_frames?: string | number }, durationUs: number) {
  const r = rate(stream.r_frame_rate), avg = rate(stream.avg_frame_rate) || r;
  const vfr = !!r && !!avg && Math.abs(r - avg) / avg > 0.01;
  const fps = vfr ? avg : r || avg || 30;
  // A rate the encoder accepts exactly: common NTSC rates stay fractions.
  const exact = [24000 / 1001, 30000 / 1001, 60000 / 1001].find((x) => Math.abs(x - fps) < 0.005);
  const fraction = exact ? `${Math.round(exact * 1001)}/1001` : String(Math.round(fps * 1000) / 1000);
  return { fps: exact ?? Math.round(fps * 1000) / 1000, rate: fraction, frames: Math.max(1, Math.round((durationUs / 1e6) * (exact ?? fps))), cfr: vfr };
}
/** Working size: the source size, the long side at most 1920 px, even numbers (VP9 4:2:0). */
export function workingSize(width = 1920, height = 1080) {
  const s = Math.min(1, 1920 / Math.max(width, height));
  return { width: Math.max(2, Math.round((width * s) / 2) * 2), height: Math.max(2, Math.round((height * s) / 2) * 2) };
}
/** FFmpeg output options: VP9 with alpha, tagged BT.709 so preview and export read the colours the same way. */
export const CUTOUT_ENCODE = [
  "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32",
  "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1",
  "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
  "-metadata:s:v:0", "alpha_mode=1",
];

/** Joint bilateral upsampling. Use actual edge colours to steer uncertain alpha toward
 * the matching side of the small model mask. Keep confident interiors and holes. */
export function refineMatte(alpha: Uint8Array, rgb: Uint8Array, w: number, h: number,
  matte: Uint8Array, guide: Uint8Array, side: number) {
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) * side / h - 0.5;
    const cy = Math.round(v);
    for (let x = 0; x < w; x++) {
      const i = y * w + x, a = alpha[i];
      if (a < 8 || a > 247) continue;
      const u = (x + 0.5) * side / w - 0.5;
      const cx = Math.round(u);
      let sum = 0, weights = 0;
      for (let yy = Math.max(cy-1,0); yy <= Math.min(cy+1,side-1); yy++) {
        for (let xx = Math.max(cx-1,0); xx <= Math.min(cx+1,side-1); xx++) {
          const j = yy * side + xx;
          const dr = rgb[3*i] - guide[3*j], dg = rgb[3*i+1] - guide[3*j+1], db = rgb[3*i+2] - guide[3*j+2];
          const distance = (dr*dr + dg*dg + db*db) / 1200;
          const weight = 1 / ((1 + distance) ** 2 * (1 + (u-xx)**2 + (v-yy)**2));
          sum += weight * matte[j];
          weights += weight;
        }
      }
      // Trust matching local colours more than the resized outline, but
      // keep motion blur if the small guide has no good colour match.
      const blend = Math.min(.8, weights);
      alpha[i] = Math.round(a + (sum / weights - a) * blend);
    }
  }
}

/** Short-lived colour and opacity evidence at model resolution. A stationary
 * surface can reappear between moving fingers. Trust it only while its colour
 * and nearby predictions agree, and let persistent new evidence replace it. */
export function matteHistory(side: number) {
  const size = side * side;
  const anchor = new Uint8Array(3 * size), prior = new Uint8Array(size), age = new Uint8Array(size);
  const proposal = new Uint8Array(size), confidence = new Uint8Array(size), original = new Uint8Array(size);
  return (alpha: Uint8Array, rgb: Uint8Array) => {
    proposal.set(alpha);
    confidence.fill(0);
    for (let i = 0; i < size; i++) {
      const j = i * 3, a = alpha[i];
      const diff = Math.max(Math.abs(rgb[j] - anchor[j]), Math.abs(rgb[j+1] - anchor[j+1]), Math.abs(rgb[j+2] - anchor[j+2]));
      if (age[i] && diff < 30) {
        confidence[i] = Math.min(age[i], 12);
        if (Math.abs(a - prior[i]) > 18) {
          const weight = Math.min(.96, age[i] / 12) * Math.min(1, (30 - diff) / 14);
          proposal[i] = Math.round(a + (prior[i] - a) * weight);
          age[i] = Math.max(0, age[i] - 2);
          continue;
        }
        age[i] = a < 10 || a > 245 ? Math.min(24, age[i] + 2) : age[i] - 1;
      } else if (age[i]) {
        age[i]--;
        continue;
      } else if (a < 10 || a > 245) age[i] = 1;
      else continue;
      anchor[j] = rgb[j]; anchor[j+1] = rgb[j+1]; anchor[j+2] = rgb[j+2];
      prior[i] = a;
    }
    // A single pixel with a similar colour is weak evidence. Filter proposed
    // repairs in a sparse neighbourhood before scaling the matte up.
    original.set(alpha);
    for (let i = 0; i < size; i++) {
      const x = i % side, y = (i - x) / side, j = i * 3;
      const a = original[i];
      if (proposal[i] === a && (a === 0 || a === 255) &&
          (!x || proposal[i-1] === a) && (x === side-1 || proposal[i+1] === a)) continue;
      let sum = 0, weights = 0, change = 0;
      for (let v = Math.max(0, y-6); v <= Math.min(side-1, y+6); v += 2) {
        for (let u = Math.max(0, x-6); u <= Math.min(side-1, x+6); u += 2) {
          const q = v * side + u, k = q * 3;
          const dr = rgb[j]-rgb[k], dg = rgb[j+1]-rgb[k+1], db = rgb[j+2]-rgb[k+2];
          const w = (1 + confidence[q]/3) / (1 + (dr*dr + dg*dg + db*db)/900) ** 2;
          weights += w;
          sum += w * proposal[q];
          change += w * Math.abs(proposal[q] - original[q]);
        }
      }
      if (weights > 5 && change) {
        const blend = Math.min(1, change / (weights * 36));
        const target = 255 * Math.max(0, Math.min(1, (sum / weights - 38) / 179));
        alpha[i] = Math.round(a + blend * (target - a));
      }
    }
  };
}

/** Damp small changes in the matte on still pixels only. Run in output order. */
export function stabilizeMatte(rgba:Uint8Array,previous:Uint8Array) {
  if(previous.length!==rgba.length) return;
  for(let i=3;i<rgba.length;i+=4) {
    const delta=Math.abs(rgba[i]-previous[i]);
    if(delta<2||delta>72) continue;
    const change=Math.max(Math.abs(rgba[i-1]-previous[i-1]),Math.abs(rgba[i-2]-previous[i-2]),Math.abs(rgba[i-3]-previous[i-3]));
    if(change<12) rgba[i]=Math.round(rgba[i]+(previous[i]-rgba[i])*.6*(1-change/12));
  }
}

/** A second view is useful on ambiguous edges or a sudden change in silhouette.
 * Compare successive frames in decode order, even when model calls overlap. */
export function matteQuality(mask:Uint8Array,previous?:number) {
  let sum=0,uncertain=0;
  for(const a of mask){sum+=a;if(a>40&&a<215) uncertain++;}
  const share=sum/(255*mask.length),soft=uncertain/mask.length;
  const jump=previous===undefined?0:Math.abs(share-previous);
  const extreme=share<.008||share>.985;
  return {share,retry:extreme||soft>.025||jump>.035,score:soft+jump+(extreme?1:0)};
}

export function combineMattes(first:Uint8Array,second:Uint8Array,previous?:number){
  const a=matteQuality(first,previous),b=matteQuality(second,previous);
  if(b.score>a.score+.08) return;
  if(a.score>b.score+.08){first.set(second);return;}
  // Avoid a double outline where the predictions strongly disagree.
  for(let i=0;i<first.length;i++){
    const x=first[i],y=second[i];
    if(Math.abs(x-y)<128) first[i]=Math.round(.5*(x+y));
    else if(b.score<a.score) first[i]=y;
  }
}
