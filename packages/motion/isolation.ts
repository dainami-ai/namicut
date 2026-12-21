import type { WebContents } from "electron";

/** Install before loading any untrusted document. The trusted top-level renderer
 * can create composition frames; a composition can never navigate itself or peers.
 * This complements CSP (which does not restrict a frame's own navigation).
 * One listener per session: these sessions never perform renderer network I/O.
 */
export function isolateMotionFrames(contents: WebContents) {
  if(Number(process.versions.chrome?.split('.')[0] || 0)<152)throw new Error("Motion isolation requires Chromium 152 or newer");
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-frame-navigate", event => {
    if (event.isMainFrame || event.initiator !== contents.mainFrame)
      event.preventDefault();
  });
  contents.on("will-attach-webview", event => event.preventDefault());
  contents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.webRequest.onBeforeRequest({urls:["http://*/*","https://*/*","ws://*/*","wss://*/*","ftp://*/*"]}, (_details, callback) => callback({cancel:true}));
}

/** Export's loopback host serves only the selected pack. Child navigations must
 * be rejected even to this host; CSP alone does not cover document navigation.
 */
export function allowMotionCaptureRequest(url:string, document:boolean, mainFrame:boolean, entry:string, assets:Set<string>) {
  if(document) return mainFrame && url === entry;
  return assets.has(url.split(/[?#]/,1)[0]) || url.startsWith("data:");
}

/** Chromium 152+ enforces this at the network layer, including WebRTC,
 * preconnect, DNS prefetch and redirects, which CSP alone does not cover.
 * Local pack protocol requests remain subject to CSP and manifest confinement.
 */
export function motionConnections(assetPrefix?:string, footage: string[] = []) {
  return "(" + [...(assetPrefix ? [assetPrefix + "*"] : []), ...footage].map(v => JSON.stringify(v)).join(" ") + ")";
}
