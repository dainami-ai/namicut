import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { binary, run } from "../../packages/project-core/store";
import { compareStory, storySamples, type Story } from "../../packages/project-core/story-check";
import { drawSheet, sheetLayout, timecode } from "../../packages/export/preview";
import { readScreenText } from "./screen-text";
import type { PreviewRecord } from "./preview-service";

// Use the actual encoded preview, including its frame rate, captions, crops and occlusion.
// Only planned phrases and match results leave the reader. Discard all OCR transcripts.
export async function inspectStory(plan: Story, video: Pick<PreviewRecord,"start"|"end"|"video"|"fps"|"width"|"height">, helper: string) {
  if (!video.fps) throw new Error("Render a new video preview for this story.");
  const samples = storySamples(plan, video, video.fps);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "namicut-story-"));
  try {
    const select = samples.map(s => "eq(n," + s.frame + ")").join("+");
    await run(binary("ffmpeg"), ["-v","error","-i",video.video,"-vf","select='" + select + "'",
      "-fps_mode","vfr","-frames:v",String(samples.length),path.join(work,"%d.png")]);
    const files = samples.map((_,i) => path.join(work, (i + 1) + ".png"));
    const read = files.filter((_,i) => samples[i].words.length);
    const linesByFile = new Map<string,string[]>();
    if (process.platform === "darwin" && read.length) {
      // Small currency signs can merge with adjacent digits at preview size.
      // Read the same pixels at a second scale, without loosening word boundaries.
      const enlarged: string[] = [];
      if (Math.max(video.width,video.height) < 1280) {
        for (const file of read) {
          const target = file + ".large.png";
          await sharp(file).resize(1280,1280,{fit:"inside"}).toFile(target);
          enlarged.push(target);
        }
      }
      const results = await readScreenText(helper, [...read,...enlarged], undefined, 15000);
      read.forEach((file,i) => {
        const lines = results[i]?.lines;
        const extra = results[i+read.length]?.lines;
        if (lines || extra) linesByFile.set(file, [...(lines ?? []),...(extra ?? [])].map(line => line.text));
      });
    }
    const layout = sheetLayout(samples.length, video);
    const cells = await Promise.all(files.map(file => sharp(file).resize(layout.cellW,layout.cellH,{fit:"fill"})
      .removeAlpha().toColourspace("srgb").raw().toBuffer()));
    const observations = cells.map((cell,i) => {
      const lines = linesByFile.get(files[i]);
      if (!i) return { lines };
      // Ignore minor compression noise. Motion still requires visual confirmation.
      let pixels = 0;
      for (let k = 0; k < cell.length; k += 3)
        if ([0,1,2].some(c => Math.abs(cell[k+c] - cells[i-1][k+c]) > 24)) pixels++;
      return { lines, changed: pixels >= 0.0005 * layout.cellW * layout.cellH };
    });
    // Put timestamps outside the picture. App names and controls often occupy the top-left.
    const bar = 36;
    const padded = cells.map(cell => Buffer.concat([Buffer.alloc(bar * layout.cellW * 3, 24), cell]));
    const grid = { ...layout, cellH: layout.cellH + bar, height: layout.height + layout.rows * bar };
    const raw = drawSheet(padded, samples.map(s => timecode(s.at)), grid);
    const sheet = await sharp(raw, { raw: { width: grid.width, height: grid.height, channels: 3 } }).png().toBuffer();
    return { report: compareStory(plan, samples, observations), sheet };
  } finally {
    await fs.rm(work,{recursive:true,force:true});
  }
}
