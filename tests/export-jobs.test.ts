import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  writeFile,
  readFile,
  mkdir,
  stat,
  lstat,
  realpath,
  symlink,
  utimes,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ExportJobs, type ExportRunner } from "../packages/export/jobs";
import { exportRange, type ExportRequest } from "../packages/export/types";
import { createProject } from "../packages/project-core";
import { resolveOutput } from "../packages/project-core/output";
import { materializeSnapshot, verifyLinkedSources, shouldLinkSnapshotFile } from "../packages/export/snapshot";
import { confinedMedia } from "../packages/project-core/store";
const tick = () => new Promise((r) => setTimeout(r, 15));
function input(workspace: string) {
  const project = createProject("Proof");
  return {
    project,
    files: [],
    filename: "proof.mp4",
    sourceCache: "",
    cacheRoot: "",
    job: {
      projectId: project.id,
      projectName: project.name,
      revision: 0,
      workspace,
      projectDirectory: workspace,
      settings: resolveOutput(project, { kind: "video" }),
      range: { start: 0, end: 1000000 },
      initiator: "user" as const,
    },
  };
}
test("export ranges reject invalid or out-of-timeline times", () => {
  const p = createProject();
  p.clips = [{ start: 0, duration: 2e6 }] as any;
  assert.deepEqual(exportRange(p), { start: 0, end: 2e6 });
  for (const r of [
    { start: -1, end: 2 },
    { start: 2, end: 2 },
    { start: 0, end: 3e6 },
    { start: 0.5, end: 2 },
    { start: 0, end: Infinity },
  ])
    assert.throws(() => exportRange(p, r));
});
test("durable queue bounds concurrency; duplicate submission and workspace scope", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-jobs-"));
  let active = 0,
    max = 0;
  const releases: (() => void)[] = [];
  const runner: ExportRunner = async () => {
    active++;
    max = Math.max(max, active);
    await new Promise<void>((r) => releases.push(r));
    active--;
    return { file: "done.mp4", bytes: 12, delivery: {} };
  };
  const jobs = new ExportJobs(root, runner, () => 2);
  await jobs.init();
  const a = input(root);
  a.job = Object.assign(a.job, { idempotencyKey: "same" });
  const one = await jobs.submit(a),
    duplicate = await jobs.submit(a);
  assert.equal(one.id, duplicate.id);
  await assert.rejects(
    () => jobs.submit({ ...a, filename: "different.mp4" }),
    /different export/,
  );
  const two = await jobs.submit(input(root)),
    three = await jobs.submit(input(root));
  await tick();
  assert.equal(max, 2);
  assert.equal(jobs.get(three.id, root).stage, "queued");
  assert.throws(() => jobs.get(one.id, "elsewhere"), /workspace/);
  assert.deepEqual(jobs.list("elsewhere"), []);
  await jobs.cancel(three.id, root);
  assert.equal(jobs.get(three.id, root).stage, "cancelled");
  for (const r of releases) r();
  await jobs.wait(one.id, root);
  await jobs.wait(two.id, root);
  await jobs.dismiss(one.id, root);
  assert.equal(jobs.get(one.id, root).dismissed, true);
  await jobs.clear(root);
  assert.equal(jobs.list(root).filter((j) => j.dismissed).length, 3);
  const reopened = new ExportJobs(root, runner);
  await reopened.init();
  assert.equal(reopened.get(one.id, root).stage, "completed");
  await rm(root, { recursive: true, force: true });
});
test("4K exports run alone in submission order, including portrait", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-uhd-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pending = new Map<string, () => void>();
  const started = Array.from({ length: 4 }, () => {
    let signal!: () => void;
    const ready = new Promise<void>((resolve) => { signal = resolve; });
    return { ready, signal };
  });
  let count = 0;
  const jobs = new ExportJobs(root, async ({ job }) => {
    await new Promise<void>((resolve) => {
      pending.set(job.id, resolve);
      started[count++].signal();
    });
    return { file: "done.mp4", bytes: 12, delivery: {} };
  }, () => 2);
  await jobs.init();
  const uhd = input(root);
  Object.assign(uhd.project.canvas, { width: 2160, height: 3840 });
  uhd.job.settings = resolveOutput(uhd.project, { kind: "video", size: "original" });
  const a = await jobs.submit(input(root));
  const b = await jobs.submit(uhd);
  const c = await jobs.submit(input(root));
  await started[0].ready;
  assert.equal(jobs.get(b.id, root).stage, "queued");
  assert.equal(jobs.get(c.id, root).stage, "queued");
  pending.get(a.id)!();
  await jobs.wait(a.id, root);
  await started[1].ready;
  assert.equal(jobs.get(b.id, root).stage, "preparing");
  assert.equal(jobs.get(c.id, root).stage, "queued");
  pending.get(b.id)!();
  await jobs.wait(b.id, root);
  await started[2].ready;
  const d = await jobs.submit(uhd);
  const e = await jobs.submit(input(root));
  assert.equal(jobs.get(e.id, root).stage, "queued");
  await jobs.cancel(d.id, root);
  await started[3].ready;
  assert.equal(jobs.get(e.id, root).stage, "preparing");
  pending.get(c.id)!();
  pending.get(e.id)!();
  await Promise.all([jobs.wait(c.id, root), jobs.wait(e.id, root)]);
});
test("shutdown preserves Interrupted and a retry uses the immutable source snapshot", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-snapshot-")),
    source = path.join(root, "source");
  await writeFile(source, "original");
  const st = await stat(source);
  let started!: () => void;
  const ready = new Promise<void>((r) => (started = r));
  let seen = "";
  const runner: ExportRunner = async (request, signal, report) => {
    const snapshot = await materializeSnapshot(request, () => {}, signal);
    seen = await readFile(path.join(snapshot, "media/source"), "utf8");
    report({ stage: "assembling", message: "Rendering", completed: 84, total: 18000,
      unit: "frames", scene: "Opening", cached: true });
    started();
    await new Promise<void>((_, reject) =>
      signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      }),
    );
    throw Error("unreachable");
  };
  const jobs = new ExportJobs(root, runner);
  await jobs.init();
  const a = input(root);
  const first = await jobs.submit({
    ...a,
    files: [
      { source, target: "media/source", size: st.size, mtimeMs: st.mtimeMs },
    ],
  });
  await ready;
  assert.equal(seen, "original");
  assert.equal(jobs.get(first.id, root).completed, 84);
  await jobs.shutdown();
  await tick();
  assert.equal(jobs.get(first.id, root).stage, "interrupted");
  await writeFile(source, "edited since");
  const next = new ExportJobs(root, async (request) => {
    const snapshot = await materializeSnapshot(
      request,
      () => {},
      new AbortController().signal,
    );
    assert.equal(
      await readFile(path.join(snapshot, "media/source"), "utf8"),
      "original",
    );
    return { file: "done", bytes: 8, delivery: {} };
  });
  await next.init();
  const retry = await next.retry(first.id, root);
  for (const key of ["completed", "total", "unit", "scene", "cached"] as const)
    assert.equal(retry[key], undefined, key);
  await next.wait(retry.id, root);
  assert.equal(retry.revision, first.revision);
  assert.equal(retry.retryOf, first.id);
  await rm(root, { recursive: true, force: true });
});
test("snapshot rejects source changes and path traversal", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-pin-")),
    source = path.join(root, "source");
  await writeFile(source, "one");
  const st = await stat(source),
    base = input(root),
    request = {
      ...base,
      job: { ...base.job, id: "test" },
      directory: path.join(root, "job"),
      files: [
        { source, target: "media/one", size: st.size, mtimeMs: st.mtimeMs },
      ],
    } as ExportRequest;
  await writeFile(source, "changed");
  await assert.rejects(
    () => materializeSnapshot(request, () => {}, new AbortController().signal),
    /Source changed/,
  );
  request.files[0].target = "../escape";
  await assert.rejects(
    () => materializeSnapshot(request, () => {}, new AbortController().signal),
    /escapes/,
  );
  await rm(root, { recursive: true, force: true });
});
test("runner failure is visible and cancellation is idempotent", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-failure-"));
  const jobs = new ExportJobs(root, async () => {
    throw new Error("Disk full");
  });
  await jobs.init();
  const j = await jobs.submit(input(root));
  await assert.rejects(() => jobs.wait(j.id, root), /Disk full/);
  assert.equal(jobs.get(j.id, root).stage, "failed");
  await jobs.cancel(j.id, root);
  assert.equal(jobs.get(j.id, root).stage, "failed");
  await rm(root, { recursive: true, force: true });
});
import { exportAudio } from "../packages/motion/audio-mix";
import { binary, run } from "../packages/project-core/store";
test("fractional-second audio export reaches EOF instead of padding forever", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-audio-end-"));
  const signal = AbortSignal.timeout(8000);
  try {
    await run(
      binary("ffmpeg"),
      [
        "-v",
        "error",
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=48000:duration=1",
        "-c:a",
        "pcm_s24le",
        path.join(root, "tone.wav"),
      ],
      { signal },
    );
    const p = createProject();
    p.assets = [
      {
        id: "tone",
        name: "tone",
        kind: "audio",
        path: "tone.wav",
        duration: 1e6,
        hasAudio: true,
      },
    ];
    p.clips = [
      {
        id: "a",
        assetId: "tone",
        trackId: p.tracks[0].id,
        start: 0,
        in: 0,
        duration: 600000,
        volume: 1,
        speed: 1,
      },
      {
        id: "b",
        assetId: "tone",
        trackId: p.tracks[0].id,
        start: 74800000,
        in: 100000,
        duration: 333333,
        volume: 1,
        speed: 1,
      },
    ] as any;
    await exportAudio(
      p,
      root,
      path.join(root, "out.wav"),
      "wav",
      2,
      signal,
      undefined,
      { start: 0, end: 75133333 },
    );
    const meta = JSON.parse(
      await run(
        binary("ffprobe"),
        [
          "-v",
          "error",
          "-show_format",
          "-of",
          "json",
          path.join(root, "out.wav"),
        ],
        { signal },
      ),
    );
    assert.ok(Math.abs(Number(meta.format.duration) - 75.133333) < 1 / 48000);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
import { createHash } from "node:crypto";
test("relaunch recovers a verified published file even if delivery update was interrupted", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-recovery-")),
    project = path.join(root, "project"),
    id = crypto.randomUUID(),
    jobdir = path.join(root, id);
  await mkdir(path.join(project, "exports"), { recursive: true });
  await mkdir(jobdir, { recursive: true });
  const file = path.join(project, "exports", "recovered.mp4");
  await writeFile(file, "verified output");
  const contentHash = createHash("sha256")
      .update("verified output")
      .digest("hex"),
    base = input(root),
    job = {
      ...base.job,
      id,
      projectDirectory: project,
      stage: "saving",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      message: "Saving",
      fingerprint: "f",
    };
  const record = {
    path: file,
    revision: 0,
    duration: 1000000,
    width: 1920,
    height: 1080,
    fps: 30,
    kind: "video",
    format: "mp4",
    bytes: 15,
  };
  await writeFile(path.join(root, "jobs.json"), JSON.stringify([job]));
  await writeFile(
    path.join(jobdir, "published.json"),
    JSON.stringify({ file, bytes: 15, contentHash, record }),
  );
  await writeFile(path.join(jobdir, "request.json"), JSON.stringify({ job, directory: jobdir }));
  await writeFile(path.join(jobdir, "result.partial"), "verified output");
  await mkdir(path.join(jobdir, "snapshot"));
  const jobs = new ExportJobs(root, async () => {
    throw Error("Should not rerender");
  });
  await jobs.init();
  assert.equal(jobs.get(id, root).stage, "completed");
  await assert.rejects(stat(path.join(jobdir, "snapshot")), { code: "ENOENT" });
  await assert.rejects(stat(path.join(jobdir, "result.partial")), { code: "ENOENT" });
  assert.equal(await readFile(file, "utf8"), "verified output");
  assert.equal(jobs.get(id, root).result?.file, file);
  assert.equal(jobs.get(id, root).result?.exportId, JSON.parse(await readFile(path.join(project, "delivery.nami.json"), "utf8")).exports[0].id);
  assert.equal(
    JSON.parse(await readFile(path.join(project, "delivery.nami.json"), "utf8"))
      .exports.length,
    1,
  );
  await rm(root, { recursive: true, force: true });
});
import { Writable } from "node:stream";
import { pipeVideo } from "../packages/export/video-pipe";
test("an unavailable hardware decoder retries once on software without duplicating frames", async () => {
  const args = ["-v", "error", "-f", "lavfi", "-i", "color=s=16x16:r=30:d=0.2",
    "-pix_fmt", "yuv420p", "-threads", "1", "-f", "rawvideo", "pipe:1"];
  const accelerated = ["-hwaccel", "videotoolbox_unavailable", ...args];
  let disabled = 0, bytes = 0;
  const stream = new Writable({ write(chunk, _, cb) { bytes += chunk.length; cb(); } });
  const options = { args: accelerated, disable: () => { disabled++; } };
  await pipeVideo(args, stream, AbortSignal.timeout(5000), options);
  assert.equal(bytes, 6 * 16 * 16 * 1.5);
  assert.equal(disabled, 1);
  await assert.rejects(pipeVideo(args, stream, AbortSignal.abort(), options), /cancelled/);
  assert.equal(disabled, 1);
  stream.end();
});

test("an encoder write error cannot restart a partially delivered block", async () => {
  const args = ["-v", "error", "-f", "lavfi", "-i", "color=s=256x256:r=30:d=0.5",
    "-pix_fmt", "yuv420p", "-threads", "1", "-f", "rawvideo", "pipe:1"];
  let writes = 0, disabled = false;
  const stream = new Writable({ write(_, _enc, cb) {
    cb(++writes === 2 ? new Error("videotoolbox pipe closed") : undefined);
  } });
  await assert.rejects(pipeVideo(args, stream, AbortSignal.timeout(5000),
    { args, disable: () => { disabled = true; } }), /videotoolbox pipe closed/);
  assert.equal(writes, 2);
  assert.equal(disabled, false);
});

test("raw-frame composition respects a slow destination and stops on cancellation", async () => {
  let bytes = 0;
  const destination = new Writable({
    highWaterMark: 128,
    write(chunk, encoding, next) {
      bytes += chunk.length;
      setTimeout(next, 5);
    },
  });
  const args = [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=s=16x16:r=30:d=0.2",
    "-pix_fmt",
    "yuv420p",
    "-f",
    "rawvideo",
    "pipe:1",
  ];
  await pipeVideo(args, destination, AbortSignal.timeout(5000));
  assert.equal(bytes, 6 * 16 * 16 * 1.5);
  destination.end();
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    () =>
      pipeVideo(
        args,
        new Writable({
          write(c, e, n) {
            n();
          },
        }),
        cancelled.signal,
      ),
    /cancelled/,
  );
});
import { exportProject } from "../packages/motion/export";
test("a fractional range keeps the last visible motion frame across a composition boundary", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-last-motion-")),
    signal = AbortSignal.timeout(10000);
  try {
    const motion = path.join(root, "motion.mov");
    await run(
      binary("ffmpeg"),
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=16x16:r=30:d=2.5",
        "-c:v",
        "qtrle",
        "-pix_fmt",
        "argb",
        motion,
      ],
      { signal },
    );
    const p = createProject("Last motion frame");
    p.canvas = {
      ...p.canvas,
      width: 16,
      height: 16,
      fps: 30,
      background: "#000000",
      backdrop: "solid",
    };
    p.clips = [
      {
        id: "motion",
        name: "Motion",
        motionId: "m",
        trackId: p.tracks[0].id,
        start: 72633300,
        in: 0,
        duration: 2500000,
        speed: 1,
        volume: 0,
        muted: true,
        fit: "contain",
        rect: { x: 0, y: 0, width: 1, height: 1 },
      },
    ];
    const chunks: Buffer[] = [],
      destination = new Writable({
        write(chunk, encoding, next) {
          chunks.push(Buffer.from(chunk));
          next();
        },
      });
    await exportProject(p, root, () => {}, {
      output: path.join(root, "unused"),
      losslessVideoOnly: true,
      videoStream: destination,
      videoFrames: 34,
      preparedMotion: { motion },
      motionOffsets: { motion: 0 },
      range: { start: 74000000, end: 75133333 },
      signal,
    });
    destination.end();
    const raw = Buffer.concat(chunks),
      frameBytes = 16 * 16 * 1.5;
    assert.equal(raw.length, 34 * frameBytes);
    // Red's limited-range luma is about 81; a prematurely vanished overlay reveals black (16).
    assert.ok(
      raw[raw.length - frameBytes] > 60,
      `Final motion frame vanished: luma ${raw[raw.length - frameBytes]}`,
    );
    p.clips = [];
    p.captions = [
      { id: "caption", text: "Caption", start: 0, duration: 2500000 },
    ] as any;
    const captionChunks: Buffer[] = [];
    const captionDestination = new Writable({
      write(chunk, encoding, next) {
        captionChunks.push(Buffer.from(chunk));
        next();
      },
    });
    await exportProject(p, root, () => {}, {
      output: path.join(root, "unused-captions"),
      losslessVideoOnly: true,
      videoStream: captionDestination,
      videoFrames: 34,
      preparedCaptions: motion,
      range: { start: 1366700, end: 2500033 },
      signal,
    });
    captionDestination.end();
    const captionRaw = Buffer.concat(captionChunks);
    assert.equal(captionRaw.length, 34 * frameBytes);
    assert.ok(captionRaw[0] > 60, "First native caption frame vanished");
    assert.ok(
      captionRaw[captionRaw.length - frameBytes] > 60,
      "Final native caption frame vanished",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("snapshot links big files on another drive instead of copying them, and still refuses changed sources", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-link-")),
    source = path.join(root, "film.mp4");
  await writeFile(source, "x".repeat(4096));
  const st = await stat(source), base = input(root);
  const request = {
    ...base,
    job: { ...base.job, id: "link" },
    directory: path.join(root, "job"),
    files: [{ source, target: "media/film.mp4", size: st.size, mtimeMs: st.mtimeMs }],
  } as ExportRequest;
  const progress: string[] = [];
  const snap = await materializeSnapshot(request, (p) => progress.push(p.message), new AbortController().signal, { link: () => true });
  const target = path.join(snap, "media/film.mp4");
  assert.equal((await lstat(target)).isSymbolicLink(), true, "pointed to, not copied");
  assert.equal(await readFile(target, "utf8"), "x".repeat(4096));
  assert.equal(request.files[0].linked, true);
  await verifyLinkedSources(request);
  // Rendering may read the linked file only because the manifest lists it; a stray link is still refused.
  assert.equal(await confinedMedia(snap, "media/film.mp4"), await realpath(source));
  await symlink(source, path.join(snap, "media/stray.mp4"));
  await assert.rejects(confinedMedia(snap, "media/stray.mp4"), /outside the selected workspace/);
  await assert.rejects(confinedMedia(snap, "../job/request.json"), /outside the selected workspace/);
  // A source that changes while the export runs is reported, never silently used.
  await writeFile(source, "changed");
  await assert.rejects(verifyLinkedSources(request), /changed while exporting/);
  await rm(root, { recursive: true, force: true });
});
test("snapshot link choice: big files on another drive are linked; small or same-drive files are copied", () => {
  assert.equal(shouldLinkSnapshotFile(3_000_000_000, 10, 20), true);
  assert.equal(shouldLinkSnapshotFile(3_000_000_000, 10, 10), false);
  assert.equal(shouldLinkSnapshotFile(1_000_000, 10, 20), false);
});

for (const scenario of ["unchanged", "changed", "offline", "unknown"] as const) {
  test("cancel stops the worker before cleanup and preserves the frozen retry when " + scenario, async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "namicut-cancel-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const source = path.join(root, "source");
    await writeFile(source, "original");
    const time = new Date(1700000000000);
    await utimes(source, time, time);
    const { size, mtimeMs } = await stat(source);
    let started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    let stopped = false;
    let lateProgress!: () => void;
    const jobs = new ExportJobs(root, async (r, signal, report) => {
      lateProgress = () => report({ stage: "assembling", message: "Still rendering" });
      const snapshot = await materializeSnapshot(r, () => {}, signal);
      const copy = path.join(snapshot, "media/clip");
      assert.equal(await readFile(copy, "utf8"), "original");
      if (r.job.retryOf) return { file: "done", bytes: 8, delivery: {} };
      const partial = path.join(r.directory, "result.partial");
      await writeFile(partial, "in progress");
      started();
      await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
      await tick();
      assert.equal(await readFile(partial, "utf8"), "in progress");
      assert.equal(await readFile(copy, "utf8"), "original");
      stopped = true;
      throw Error("cancelled");
    });
    await jobs.init();
    const a = input(root);
    a.job.revision = 100;
    const job = await jobs.submit({ ...a, files: [{ source, target: "media/clip", size, mtimeMs }] });
    await ready;
    const dir = path.join(root, job.id), copy = path.join(dir, "snapshot/media/clip");
    if (scenario === "changed") {
      await writeFile(source, "replaced");
      await utimes(source, time, time);
    } else if (scenario === "offline") await rm(source);
    else if (scenario === "unknown") await symlink(source, path.join(dir, "snapshot/other"));
    const ended = assert.rejects(jobs.wait(job.id, root), /cancelled/);
    const cancelling = jobs.cancel(job.id, root);
    // Worker progress can arrive while the cancellation is being saved to disk.
    if (scenario === "unchanged") lateProgress();
    await cancelling;
    await ended;
    assert.ok(stopped);
    const retry = await jobs.retry(job.id, root);
    assert.equal(retry.revision, 100);
    await jobs.wait(retry.id, root);
    await assert.rejects(stat(path.join(dir, "result.partial")), { code: "ENOENT" });
    if (scenario === "unchanged") {
      await assert.rejects(stat(copy), { code: "ENOENT" });
      // Even with size and time restored, the original manifest hash must survive relaunch.
      await writeFile(source, "replaced");
      await utimes(source, time, time);
      const again = new ExportJobs(root, async (r, signal) => {
        await materializeSnapshot(r, () => {}, signal);
        throw Error("unexpected success");
      });
      await again.init();
      const changed = await again.retry(job.id, root);
      await assert.rejects(again.wait(changed.id, root), /integrity verification/);
    } else assert.equal(await readFile(copy, "utf8"), "original");
  });
}

test("drag copies preserve originals, isolate names and reject stale tokens", async () => {
  const { FileDrags, stageFile } = await import("../apps/desktop/file-drag");
  const { randomUUID } = await import("node:crypto");
  const root = await mkdtemp(path.join(os.tmpdir(), "file-drag-"));
  try {
    const source = path.join(root, "original.mp4");
    await writeFile(source, "media");
    const queue = new FileDrags(path.join(root, "cache"));
    const build = (name: string) => queue.prepare("workspace", randomUUID(), (dir, signal) =>
      stageFile(source, dir, signal, () => {}, name));
    const token = await build("Test movie.mp4");
    assert.throws(() => queue.take("other", token));
    const file = queue.take("workspace", token);
    assert.equal(path.basename(file), "Test movie.mp4");
    assert.throws(() => queue.take("workspace", token));
    const second = queue.take("workspace", await build("Test movie.mp4"));
    assert.notEqual(file, second);
    const unsafe = queue.take("workspace", await build("../hidden.mp4"));
    assert.equal(path.basename(unsafe), "original.mp4");
    await writeFile(file, "changed");
    assert.equal(await readFile(source, "utf8"), "media");
    assert.equal(await readFile(second, "utf8"), "media");
    const discarded = await build("test.mp4");
    await queue.discard(discarded);
    assert.throws(() => queue.take("workspace", discarded));
    const key = randomUUID();
    await assert.rejects(queue.prepare("workspace", key, async (dir, signal) => {
      queue.cancel(key);
      return stageFile(source, dir, signal, () => {});
    }), /abort/i);
    await assert.rejects(stat(path.join(root, "cache", "drag-" + key)));
    await utimes(path.dirname(file), new Date(0), new Date(0));
    await queue.sweep();
    await assert.rejects(stat(file));
    assert.equal(await readFile(source, "utf8"), "media");
  } finally { await rm(root, { recursive: true, force: true }); }
});
