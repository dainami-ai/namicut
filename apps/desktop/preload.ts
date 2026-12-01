import { contextBridge, ipcRenderer, webUtils } from "electron";
contextBridge.exposeInMainWorld("nami", {
  call: (method: string, args: unknown) =>
    ipcRenderer.invoke("nami:call", method, args),
  subscribe: (callback: (event: unknown) => void) => {
    const listener = (_e: unknown, event: unknown) => callback(event);
    ipcRenderer.on("nami:event", listener);
    return () => ipcRenderer.removeListener("nami:event", listener);
  },
  /** The path of a file dropped from Finder ("" for files that have none). */
  pathFor: (file: File) => {
    try { return webUtils.getPathForFile(file); } catch { return ""; }
  },
});
