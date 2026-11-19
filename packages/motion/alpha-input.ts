import { binary, run } from "../project-core/store";
/** Decoder selection must precede -i. Container extension alone does not identify the codec. */
export function alphaDecoder(stream: { codec_name?: string; tags?: Record<string,string>; pix_fmt?: string }): string[] {
  return stream.codec_name === "vp9" && (stream.tags?.alpha_mode === "1" || stream.tags?.ALPHA_MODE === "1" || stream.pix_fmt?.includes("yuva"))
    ? ["-c:v", "libvpx-vp9"] : [];
}
export async function alphaInputOptions(file: string): Promise<string[]> {
  const probe = JSON.parse(await run(binary("ffprobe"), ["-v","error","-select_streams","v:0","-show_streams","-of","json",file]));
  return alphaDecoder(probe.streams?.[0] || {});
}
