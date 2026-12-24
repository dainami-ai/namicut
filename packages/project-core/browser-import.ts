import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { approvedFile, assetRoots } from "./asset-roots";
import { checkOperation } from "./operation-scope";
import { uid, type Project, type Take } from "./index";
import { DemoError, demoCursor, type DemoInput, type DemoInfo } from "./browser-demo";
import { atomic, confined, copyInto, type ChangeMeta, type ProjectSession } from "./store";

export type BrowserTakeRequest = {
  projectId: string;
  revision: number;
  requestId: string;
  file: string;
  /** Inline UTF-8 JSON, never an agent-supplied path. Omit for video only. */
  interactions?: string;
  /** Import a replacement as material without changing the cut. */
  insert?: boolean;
};

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
async function hashFile(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    checkOperation();
    h.update(chunk);
  }
  return h.digest("hex");
}

function receipt(project: Project, take: Take, replay: boolean) {
  const info = take.capture!.browser!;
  const assetId = take.assetIds[0];
  const asset = project.assets.find((a) => a.id === assetId)!;
  const last = info.markers.at(-1);
  const warnings: string[] = [];
  if (!take.capture?.cursor) warnings.push("No measured pointer data. Use point framing.");
  if (info.baked) warnings.push("Pointer already in the picture. Cursor overlay disabled.");
  if (last && last.t > asset.duration - 1_000_000)
    warnings.push("Short ending. Check the last visible result or record a longer hold.");
  return {
    projectId: project.id,
    takeId: take.id,
    assetId,
    revision: info.revision,
    currentRevision: project.revision,
    operationId: info.request,
    replay,
    moves: info.moves,
    clicks: info.clicks,
    markers: info.markers.length,
    rejected: 0,
    warnings,
  };
}

/** Only called from the project session, under its existing operation scope. */
export async function importBrowserTake(
  session: ProjectSession,
  workspace: string,
  req: BrowserTakeRequest,
  meta?: ChangeMeta,
) {
  checkOperation();
  if (
    session.id !== req.projectId ||
    !Number.isSafeInteger(req.revision) ||
    req.revision < 0 ||
    typeof req.requestId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(req.requestId) ||
    typeof req.file !== "string" ||
    (req.insert !== undefined && typeof req.insert !== "boolean")
  )
    throw new Error("Expected project, revision, request ID and a shared recording");
  const json = req.interactions;
  if (json !== undefined && (typeof json !== "string" || Buffer.byteLength(json) > 8_000_000))
    throw new Error("Recording events must be an inline JSON string up to 8 MB");
  const { revision, projectId } = req,
    insert = req.insert !== false;
  const request = digest(req.requestId);
  const fingerprint = digest(JSON.stringify([req.file, insert, json]));
  function retry() {
    checkOperation();
    const prior = session.project.takes.find((t) => t.capture?.browser?.request === request);
    if (!prior) return;
    if (prior.capture!.browser!.fingerprint !== fingerprint)
      throw new Error("Recording request ID already used with different input");
    return receipt(session.project, prior, true);
  }
  const replay = retry();
  if (replay) return replay;
  const current = () => {
    checkOperation();
    if (session.project.revision !== revision) throw new Error("Project changed. Read state before importing.");
  };
  current();
  const file = await approvedFile(await assetRoots(workspace), req.file).catch(() => {
    checkOperation();
    throw new DemoError("Use demo preflight to check the shared recording path, including subfolders.");
  });
  const stat = await fs.stat(file);
  const suffix = path.extname(file).toLowerCase();
  if (!stat.isFile() || !stat.size || ![".mp4", ".webm", ".mov", ".mkv"].includes(suffix))
    throw new DemoError("Choose an MP4, MOV, WebM or MKV recording.");
  const takeId = uid(),
    directory = session.directory;
  const media = await confined(directory, path.join(directory, "media"));
  const name = takeId + suffix,
    staged = path.join(media, name),
    cursor = takeId + ".cursor.json";
  try {
    await copyInto(file, staged, stat.size);
    current();
    // Probe the exact copy we bind. The original approval never grants access to a supplied cursor path.
    const asset = await session.readMedia(staged, { trusted: true, takeId }, false);
    if (
      asset.kind !== "video" ||
      !asset.width ||
      !asset.height ||
      !Number.isSafeInteger(asset.duration) ||
      asset.duration <= 0
    )
      throw new DemoError(
        "Recording needs a known duration and picture size. Index the container or convert it before import.",
      );
    asset.name = path.basename(file);
    const info: DemoInfo = {
      request,
      fingerprint,
      revision: revision + 1,
      automated: false,
      baked: false,
      moves: 0,
      clicks: 0,
      markers: [],
    };
    if (json !== undefined) {
      let input: DemoInput;
      try {
        input = JSON.parse(json);
      } catch {
        throw new Error("Invalid event JSON. Correct the events or retry with video only.");
      }
      const data = demoCursor(input, { ...asset, sha256: await hashFile(staged) });
      info.automated = input.automated;
      info.baked = input.baked;
      info.markers = data.markers;
      info.moves = input.events.filter((e) => e.type === "move").length;
      info.clicks = data.markers.filter((e) => e.type === "down").length;
      await atomic(path.join(media, cursor), data.file, checkOperation);
    }
    current();
    const project = await session.commit(
      {
        type: "import",
        takeId,
        assets: [asset],
        insert,
        ...(insert ? { chunkAction: "append", sceneId: uid() } : {}),
        capture: {
          clock: "browser",
          browser: info,
          sources: [{ assetId: asset.id, role: "screen", startOffset: 0 }],
          ...(json !== undefined ? { cursor: { path: "media/" + cursor, version: 2, baked: info.baked } } : {}),
        },
      },
      revision,
      { projectId, directory },
      meta,
      current,
    );
    return receipt(
      project,
      project.takes.find((t) => t.id === takeId)!,
      false,
    );
  } catch (error) {
    if (!session.project.takes.some((t) => t.id === takeId)) {
      await Promise.all([staged, path.join(media, cursor)].map((f) => fs.rm(f, { force: true })));
      const raced = retry();
      if (raced) return raced;
    }
    throw error;
  }
}
