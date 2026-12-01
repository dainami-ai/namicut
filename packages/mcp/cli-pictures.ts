import { writeFile } from "node:fs/promises";
import path from "node:path";

/** Replaces pictures in a tool result with files in `dir` (`image` → frame.png, `images` → picture-N.png/.jpg). */
export async function savePictures(value: any, dir: string) {
  if (value?.image?.data) {
    const png = path.join(dir, "frame.png");
    await writeFile(png, Buffer.from(value.image.data, "base64"));
    value.image = { file: png };
  }
  if (Array.isArray(value?.images))
    value.images = await Promise.all(value.images.map(async (img: any, i: number) => {
      const file = path.join(dir, `picture-${i + 1}.${img?.mimeType === "image/jpeg" ? "jpg" : "png"}`);
      await writeFile(file, Buffer.from(String(img?.data ?? ""), "base64"));
      return { file };
    }));
  return value;
}
