import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("captureUI", {
  control: (action: string) => ipcRenderer.send("capture:control", action),
  pick: (value: unknown) => ipcRenderer.send("capture:pick", value),
  status: (cb: (v: unknown) => void) =>
    ipcRenderer.on("capture:status", (_e, v) => cb(v)),
});
