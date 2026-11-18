import sharp from "sharp";
/** Resolve the display ICC profile before FFmpeg (which does not apply PNG ICC). */
export async function capturePixels(
  png: Buffer,
  size: { width: number; height: number },
): Promise<Buffer> {
  return sharp(png)
    .toColourspace("srgb")
    .resize(size.width, size.height, { fit: "fill" })
    .png()
    .toBuffer();
}
