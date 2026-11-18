import { nativeImage, type BrowserWindow } from "electron";
import { capturePixels } from "./capture-pixels";
/** Hidden render windows need a submitted compositor frame before copying pixels. */
export async function captureStill(win: BrowserWindow, outputSize?: { width: number; height: number }) {
  let failure: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await win.webContents.executeJavaScript(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      );
      const image = await win.webContents.capturePage(undefined, {
        stayHidden: true,
        stayAwake: true,
      });
      if (image.isEmpty()) throw new Error("Renderer returned an empty frame");
      if (!outputSize) return image;
      // capturePage returns device pixels on Retina even for a logical-sized window.
      // Normalize the encoded PNG, not only NativeImage's logical dimensions.
      return nativeImage.createFromBuffer(await capturePixels(image.toPNG(), outputSize));
    } catch (e) {
      failure = e;
      await new Promise((r) => setTimeout(r, 80 * (attempt + 1)));
    }
  }
  throw new Error("Could not capture the rendered frame: " + String(failure));
}
