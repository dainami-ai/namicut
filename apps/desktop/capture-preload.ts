import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("captureUI", {
  control: (action: string) => ipcRenderer.send("capture:control", action),
  pick: (value: unknown) => ipcRenderer.send("capture:pick", value),
  /** The camera box being dragged: `move` by a screen delta, then `end` (its spot is remembered). */
  drag: (phase: string, dx: number, dy: number) => ipcRenderer.send("capture:drag", phase, dx, dy),
  status: (cb: (v: unknown) => void) =>
    ipcRenderer.on("capture:status", (_e, v) => cb(v)),
});
