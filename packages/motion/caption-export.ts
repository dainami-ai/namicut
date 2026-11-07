import { rasterSVG } from "./export-visuals";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Project, duration, seconds } from "../project-core/index";
import { activeCaption, captionSVG } from "../project-core/captions";
import { run, binary } from "../project-core/store";
export async function renderCaptions(p: Project, cache: string) {
  const { width, height, fps } = p.canvas,
    end = duration(p);
  const times = [
    ...new Set([
      0,
      end,
      ...(p.captions || [])
        .flatMap((c) => [c.start, c.start + c.duration])
        .filter((t) => t > 0 && t < end),
    ]),
  ].sort((a, b) => a - b);
  const images = new Map<string, string>();
  const entries: string[] = [];
  try {
    for (let i = 0; i < times.length - 1; i++) {
      const text = activeCaption(p, times[i])?.text || "";
      let file = images.get(text);
      if (!file) {
        file = `caption-${images.size}.png`;
        const rendered = await rasterSVG(
          captionSVG(text, width, height),
          width,
          height,
          cache,
        );
        await fs.copyFile(rendered, path.join(cache, file));
        images.set(text, file);
      }
      entries.push(
        `file '${file}'\nduration ${seconds(times[i + 1] - times[i])}`,
      );
    }
    entries.push(entries.at(-1)!.split("\n")[0]);
    const list = path.join(cache, "captions.ffconcat");
    await fs.writeFile(list, "ffconcat version 1.0\n" + entries.join("\n"));
    const out = path.join(cache, "captions.mov");
    await run(binary("ffmpeg"), [
      "-v",
      "error",
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      list,
      "-vf",
      `scale=${width}:${height},fps=${fps}`,
      "-t",
      String(seconds(end)),
      "-c:v",
      "qtrle",
      "-pix_fmt",
      "argb",
      out,
    ]);
    return out;
  } finally {
    // Export owns the temporary render directory.
  }
}
