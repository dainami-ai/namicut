import { BrowserWindow } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ProjectStore, run, binary } from "../packages/project-core/store";
import { ticks } from "../packages/project-core/index";
import { template } from "../packages/motion/index";
import { exportProject } from "../packages/motion/export";
export async function verify(
  store: ProjectStore,
  win: BrowserWindow,
  folder: string,
) {
  await fs.mkdir(folder, { recursive: true });
  await store.setWorkspace(path.join(folder));
  await store.create("Motion foundation test");
  const input = path.join(folder, "synthetic-source.mp4");
  await run(binary("ffmpeg"), [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x400:rate=30:duration=4",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    input,
  ]);
  await store.importFiles([input], 0, { trusted: true });
  await store.commit(
    { type: "cutRange", start: ticks(1), end: ticks(2), ripple: true },
    store.project!.revision,
  );
  await store.commit(
    { type: "canvas", value: { width: 640, height: 400 } },
    store.project!.revision,
  );
  const m = template("lower-third");
  m.parameters = {
    ...m.parameters,
    title: "Nami Editor",
    subtitle: "Independent source. Editable motion.",
  };
  m.duration = ticks(3);
  await store.commit(
    { type: "motion", motion: m, start: 0 },
    store.project!.revision,
  );
  await store.commit(
    {
      type: "comment",
      comment: {
        text: "Keep this label below the action.",
        time: ticks(1),
        point: { x: 0.25, y: 0.75 },
      },
    },
    store.project!.revision,
  );
  await new Promise((r) => setTimeout(r, 400));
  const output = await exportProject(
    store.snapshot()!,
    store.directory,
    () => {},
  );
  const probe = JSON.parse(
    await run(binary("ffprobe"), [
      "-v",
      "error",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      output,
    ]),
  );
  const video = probe.streams.find((s: any) => s.codec_type === "video");
  if (
    video.width !== 640 ||
    video.height !== 400 ||
    Math.abs(Number(probe.format.duration) - 3) > 0.1
  )
    throw new Error("Export dimensions/duration mismatch");
  await run(binary("ffmpeg"), [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    "1",
    "-i",
    output,
    "-frames:v",
    "1",
    path.join(folder, "export-frame.png"),
  ]);
  await win.webContents.executeJavaScript(
    `document.querySelector('button[aria-label="Play"]')?.click()`,
  );
  await new Promise((r) => setTimeout(r, 1100));
  await win.webContents.executeJavaScript(
    `document.querySelector('button[aria-label="Pause"]')?.click()`,
  );
  const diagnostics = await win.webContents.executeJavaScript(
    `({videos:[...document.querySelectorAll('.stage video')].map(v=>({ready:v.readyState,time:v.currentTime,width:v.videoWidth,error:v.error?.message})),iframes:[...document.querySelectorAll('iframe')].map(f=>({src:f.src,bg:getComputedStyle(f).backgroundColor}))})`,
  );
  await fs.writeFile(
    path.join(folder, "renderer.json"),
    JSON.stringify(diagnostics, null, 2),
  );
  await fs.writeFile(
    path.join(folder, "editor.png"),
    (await win.webContents.capturePage()).toPNG(),
  );
  await fs.writeFile(
    path.join(folder, "verification.json"),
    JSON.stringify(
      {
        passed: true,
        output,
        width: video.width,
        height: video.height,
        duration: probe.format.duration,
        audio: probe.streams.some((s: any) => s.codec_type === "audio"),
        project: store.project!.id,
        revision: store.project!.revision,
      },
      null,
      2,
    ),
  );
  return output;
}
