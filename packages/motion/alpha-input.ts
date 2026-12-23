import { binary, run } from "../project-core/store";
/** Decoder selection must precede -i. Container extension alone does not identify the codec. */
export function alphaDecoder(stream: { codec_name?: string; tags?: Record<string,string>; pix_fmt?: string }): string[] {
  return stream.codec_name === "vp9" && (stream.tags?.alpha_mode === "1" || stream.tags?.ALPHA_MODE === "1" || stream.pix_fmt?.includes("yuva"))
    ? ["-c:v", "libvpx-vp9"] : [];
}
/** Only the tested camera formats qualify for accelerated delivery. */
export function uhdH264(s: { codec_name?: string; pix_fmt?: string; profile?: string; width?: number; height?: number }) {
  const w = s.width ?? 0, h = s.height ?? 0;
  return s.codec_name === "h264" && s.pix_fmt === "yuv420p" &&
    (s.profile === "High" || s.profile === "Main") &&
    Math.max(w, h) === 3840 && Math.min(w, h) === 2160;
}
export async function videoInput(file: string) {
  const probe = JSON.parse(await run(binary("ffprobe"), ["-v","error","-select_streams","v:0","-show_streams","-of","json",file]));
  const stream = probe.streams?.[0] || {};
  return { alpha: alphaDecoder(stream), uhd: uhdH264(stream), h264: stream.codec_name === "h264" && stream.pix_fmt === "yuv420p" };
}

export async function alphaInputOptions(file: string): Promise<string[]> {
  return (await videoInput(file)).alpha;
}
