// Preview side of the custom effect test: the real compositor on an OffscreenCanvas in a hidden window.
import { Compositor, type DrawLayer } from "../apps/desktop/renderer/engine/compositor";
import { LAYER } from "../apps/desktop/renderer/engine/contract";

(window as any).previewFrame = async (input: { width: number; height: number; records: number[]; prior?: import("../apps/desktop/renderer/engine/contract").LayerChunk["prior"]; customs: string[]; lanes: number; source: string }) => {
  const { width, height } = input;
  const canvas = new OffscreenCanvas(width, height);
  const c = new Compositor(canvas);
  c.project = { width, height };
  c.resize(width, height);
  const bytes = (Uint8Array as any).fromBase64(input.source) as Uint8Array;
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(bytes.buffer as ArrayBuffer), width, height));
  const record = Float32Array.from(input.records);
  const layers: DrawLayer[] = Array.from({ length: input.lanes }, (_, k) => {
    const o = k * LAYER.STRIDE, n = record[o + LAYER.custom];
    return { record, offset: o, prior: input.prior?.[o], picture: record[o + LAYER.picture] === -1 ? null : bitmap, custom: n ? input.customs[n - 1] : undefined };
  });
  c.draw(layers);
  const shot = canvas.transferToImageBitmap();
  const flat = new OffscreenCanvas(width, height).getContext("2d")!;
  flat.drawImage(shot, 0, 0);
  const px = new Uint8Array(flat.getImageData(0, 0, width, height).data.buffer);
  return { pixels: (px as any).toBase64() as string, errors: [...c.shaderErrors.values()] };
};
