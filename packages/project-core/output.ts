import type { Project } from "./index";

export type OutputOptions = {
  kind: "video" | "audio" | "subtitles" | "text";
  originalPicture?: boolean;
  preset?: "fast" | "balanced" | "best" | "custom";
  size?: "original" | "720" | "1080" | "2160" | "custom";
  width?: number;
  fps?: number;
  quality?: "standard" | "high" | "maximum";
  format?: "mp4" | "wav" | "m4a" | "srt" | "txt";
  channels?: 1 | 2;
  captions?: boolean;
};
export function resolveOutput(p: Project, options: OutputOptions) {
  if (!["video", "audio", "subtitles", "text"].includes(options.kind))
    throw new Error("Choose an output type");
  if (options.originalPicture !== undefined && typeof options.originalPicture !== "boolean")
    throw Error("originalPicture must be boolean");
  if (options.originalPicture && (options.kind !== "video" || options.format || options.preset ||
      options.quality || options.width !== undefined || options.fps !== undefined || (options.size && options.size !== "original")))
    throw Error("Use {kind:'video',originalPicture:true} without encoding, size or frame rate overrides");
  const preset = options.preset || "balanced";
  if (!["fast", "balanced", "best", "custom"].includes(preset))
    throw new Error("Invalid export preset");
  const size =
    options.size ||
    (preset === "fast" ? "720" : preset === "best" ? "2160" : "1080");
  if (!["original", "720", "1080", "2160", "custom"].includes(size))
    throw new Error("Invalid output size");
  const landscape = p.canvas.width >= p.canvas.height;
  const target =
    size === "original"
      ? p.canvas.width
      : size === "custom"
        ? Number(options.width)
        : Number(size) * (landscape ? 16 / 9 : 1);
  if (!Number.isFinite(target) || target < 16 || target > 7680)
    throw new Error("Output width must be between 16 and 7680 pixels");
  const scale =
    size === "custom"
      ? target / p.canvas.width
      : size === "original"
        ? 1
        : Math.min(
            1,
            target / p.canvas.width,
            (landscape ? Number(size) : (Number(size) * 16) / 9) /
              p.canvas.height,
          );
  const width = Math.max(16, Math.round(p.canvas.width * scale));
  const height = Math.max(16, Math.round(p.canvas.height * scale));
  if (height > 7680) throw new Error("Output height exceeds 7680 pixels");
  // Every preset keeps the project frame rate; only a frame rate the user picks changes it.
  const fps = options.fps ?? p.canvas.fps;
  if (!Number.isInteger(fps) || fps < 1 || fps > 60)
    throw new Error("Frame rate must be 1–60 fps");
  const quality = options.quality || (preset === "fast" ? "standard" : "high");
  if (!["standard", "high", "maximum"].includes(quality))
    throw new Error("Invalid compression quality");
  const format =
    options.kind === "video"
      ? (options.originalPicture ? "mov" : "mp4")
      : options.kind === "audio"
        ? options.format || "wav"
        : options.kind === "subtitles"
          ? "srt"
          : "txt";
  if (options.kind === "audio" && !["wav", "m4a"].includes(format))
    throw new Error("Choose WAV or M4A audio");
  const channels = options.channels ?? 2;
  if (channels !== 1 && channels !== 2)
    throw new Error("Choose channels 1 for mono or 2 for stereo");
  return {
    ...options,
    preset,
    size,
    width,
    height,
    encodedWidth: width + (width % 2),
    encodedHeight: height + (height % 2),
    fps,
    quality,
    crf: quality === "maximum" ? 16 : quality === "high" ? 18 : 24,
    encoderPreset: preset === "fast" ? "veryfast" : "fast",
    format,
    channels,
    sampleRate: 48000,
    captions: options.captions ?? p.captionsEnabled !== false,
  };
}
export type ResolvedOutput = ReturnType<typeof resolveOutput>;
export function outputName(
  p: Project,
  output: ResolvedOutput,
  stamp = Date.now(),
) {
  const name =
    p.name
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "video";
  return `${name}-r${p.revision}-${output.kind === "video" ? `${output.encodedWidth}x${output.encodedHeight}` : output.kind}-${stamp}.${output.format}`;
}
