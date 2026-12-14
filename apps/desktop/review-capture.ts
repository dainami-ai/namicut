import type { BrowserWindow } from "electron";
import type { ProjectStore } from "../../packages/project-core/store";
import { writeCapture } from "../../packages/project-core/review-files";

/** Runs only in the trusted editor main frame; opaque motion frames only receive seek messages. */
async function prepareFrame(projectId: string, revision: number, time: number, waitForSeek=false) {
  const stage = document.querySelector<HTMLElement>(".stage");
  if(waitForSeek){
    const deadline=performance.now()+3000;
    while(stage?.dataset.projectId===projectId && Number(stage.dataset.revision)===revision &&
      (Number(stage.dataset.time)!==time || stage.dataset.playing!=="false") && performance.now()<deadline)
      await new Promise(r=>setTimeout(r,25));
  }
  const check = () => {
    if (
      !stage ||
      stage.dataset.projectId !== projectId ||
      Number(stage.dataset.revision) !== revision ||
      Number(stage.dataset.time) !== time ||
      stage.dataset.playing !== "false" ||
      !stage.getBoundingClientRect().width ||
      stage.closest('[style*="display: none"]')
    )
      throw new Error(
        "Pause the requested frame in the visible editor before capturing.",
      );
  };
  check();
  const visible = (e: Element) => !e.closest('[aria-hidden="true"]');
  // Notes show the originals, not the light preview copies: switch the paused picture to them first.
  if ((window as any).__namiPreviewOriginals?.(true)) {
    const until = performance.now() + 3000;
    while (([...stage!.querySelectorAll<HTMLVideoElement>("video")].some((v) => v.src.includes("//preview/")) ||
      [...stage!.querySelectorAll<HTMLElement>(".preview-swap-cover")].some((c) => c.style.display !== "none")) && performance.now() < until)
      await new Promise((r) => setTimeout(r, 25));
  }
  // The new player draws on a canvas: wait until it shows this exact frame (from the originals) instead of video tags.
  const engine = (window as any).__namiEngine;
  if (engine?.whenShown) {
    // The switch to the originals reaches the player as a new model (copies it can't decode stay copies).
    const until = performance.now() + 3000;
    do await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    while (engine.model?.sources.some((s: { url: string }) => s.url.includes("//preview/")) && performance.now() < until);
    check();
    if (!(await engine.whenShown(time, 8000)))
      throw new Error("Frame is still loading. Your draft is safe; retry when it is ready.");
  }
  const start = performance.now();
  while (true) {
    check();
    const videos = [
      ...stage!.querySelectorAll<HTMLVideoElement>("video"),
    ].filter(visible);
    const motions = [
      ...stage!.querySelectorAll<HTMLElement>(".motion-player"),
    ].filter(visible);
    for (const v of videos) {
      const expected = Number(v.dataset.reviewTime);
      if (
        !v.seeking &&
        v.readyState >= 1 &&
        Math.abs(v.currentTime - expected) > 0.001
      )
        v.currentTime = expected;
    }
    if (
      motions.some((m) => m.dataset.state === "error") ||
      videos.some((v) => v.error)
    )
      throw new Error(
        "A visible source could not load. Fix it before capturing feedback.",
      );
    if (
      videos.every(
        (v) =>
          v.readyState >= 2 &&
          !v.seeking &&
          Math.abs(v.currentTime - Number(v.dataset.reviewTime)) < 0.002,
      ) &&
      motions.every((m) => m.dataset.state === "ready")
    )
      break;
    if (performance.now() - start > 15000)
      throw new Error(
        "Frame is still loading. Your draft is safe; retry when it is ready.",
      );
    await new Promise((r) => setTimeout(r, 40));
  }
  const bounded = <T>(work: Promise<T>, label: string): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `${label} did not finish loading. Keep your draft and retry.`,
            ),
          ),
        8000,
      );
      work.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  await bounded(document.fonts.ready, "Fonts");
  const images = [...stage!.querySelectorAll<HTMLImageElement>("img")].filter(
    (e) => visible(e) && !e.closest("[data-review-ui]"),
  );
  // Quoted match: gradient SVG data URLs contain url(#g), so a lazy match would cut them short.
  const bg = getComputedStyle(stage!).backgroundImage.match(
    /url\("((?:[^"\\]|\\.)*)"\)/,
  );
  if (bg) {
    const img = new Image();
    img.src = bg[1];
    images.push(img);
  }
  await bounded(Promise.all(images.map((img) => img.decode())), "Images");
  await Promise.all(
    [...stage!.querySelectorAll<HTMLElement>("[data-review-motion]")]
      .filter(visible)
      .map(
        (node) =>
          new Promise<void>((resolve, reject) => {
            const player = node.querySelector("hyperframes-player") as any;
            const frame = (
              node instanceof HTMLIFrameElement ? node : player?.iframeElement
            ) as HTMLIFrameElement | undefined;
            if (!frame?.contentWindow) {
              reject(new Error("Animation frame unavailable"));
              return;
            }
            const requestId = `review-${crypto.randomUUID()}`;
            const timer = setTimeout(
              () =>
                finish(
                  new Error(
                    "Animation did not confirm this frame. Retry capture.",
                  ),
                ),
              8000,
            );
            function finish(error?: Error) {
              clearTimeout(timer);
              window.removeEventListener("message", receive);
              error ? reject(error) : resolve();
            }
            function receive(e: MessageEvent) {
              if (
                e.source !== frame!.contentWindow ||
                e.data?.requestId !== requestId
              )
                return;
              if (e.data.kind === "nami:frame") finish();
              if (e.data.kind === "nami:motion-error")
                finish(new Error(String(e.data.message)));
            }
            window.addEventListener("message", receive);
            frame.contentWindow.postMessage(
              {
                kind: "nami:seek",
                requestId,
                time: Number(node.dataset.reviewMotion),
                parameters: JSON.parse(node.dataset.reviewParameters || "{}"),
              },
              "*",
            );
          }),
      ),
  );
  check();
  stage!.classList.add("review-capturing");
  await new Promise((r) =>
    requestAnimationFrame(() => requestAnimationFrame(r)),
  );
  check();
  const box = stage!.getBoundingClientRect();
  if (
    box.left < 0 ||
    box.top < 0 ||
    box.right > innerWidth ||
    box.bottom > innerHeight
  )
    throw new Error("The entire picture must be visible to capture feedback.");
  return {
    x: Math.ceil(box.left),
    y: Math.ceil(box.top),
    width: Math.floor(box.width) - 1,
    height: Math.floor(box.height) - 1,
  };
}
let capturing = false;
export async function captureReviewFrame(
  win: BrowserWindow,
  store: ProjectStore,
  time: number,
  revision: number,
  waitForSeek=false,
) {
  if (capturing) throw new Error("Another review capture is in progress");
  const p = store.snapshot(),
    root = store.directory;
  if (!p || p.revision !== revision || !Number.isSafeInteger(time) || time < 0)
    throw new Error("Project changed. Refresh before capturing.");
  capturing = true;
  try {
    // Errors thrown in the page arrive as {}; pass the message back as data so the user sees it.
    const prepared = await win.webContents.executeJavaScript(
      `(${prepareFrame.toString()})(${JSON.stringify(p.id)},${revision},${time},${waitForSeek}).catch((e)=>({error:String(e?.message||e)}))`,
    );
    if (prepared?.error) throw new Error(prepared.error);
    const rect = prepared;
    const image = await win.webContents.capturePage(rect);
    const same = await win.webContents.executeJavaScript(
      `(()=>{const e=document.querySelector('.stage');return e?.dataset.projectId===${JSON.stringify(p.id)} && Number(e.dataset.revision)===${revision} && Number(e.dataset.time)===${time} && e.dataset.playing==='false'})()`,
    );
    if (
      !same ||
      store.directory !== root ||
      store.project?.id !== p.id ||
      store.project?.revision !== revision
    )
      throw new Error(
        "The frame changed during capture. Keep your draft and retry.",
      );
    if (image.isEmpty())
      throw new Error(
        "Frame capture was empty. Retry with the editor visible.",
      );
    return await writeCapture(root, p, time, image.toPNG());
  } finally {
    capturing = false;
    if (!win.isDestroyed())
      await win.webContents
        .executeJavaScript(
          "document.querySelector('.stage')?.classList.remove('review-capturing');window.__namiPreviewOriginals?.(false)",
        )
        .catch(() => {});
  }
}
