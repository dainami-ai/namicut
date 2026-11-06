import { contextBridge, ipcRenderer } from "electron";
contextBridge.exposeInMainWorld("nami", {
  call: (method: string, args: unknown) =>
    ipcRenderer.invoke("nami:call", method, args),
  subscribe: (callback: (event: unknown) => void) => {
    const listener = (_e: unknown, event: unknown) => callback(event);
    ipcRenderer.on("nami:event", listener);
    return () => ipcRenderer.removeListener("nami:event", listener);
  },
});
