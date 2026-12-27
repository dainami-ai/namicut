import { createHash, randomUUID } from "node:crypto";
import { promises as fs, constants } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { approvedFile, type AssetRoot } from "../../packages/project-core/asset-roots";
import { readDelivery } from "../../packages/project-core/delivery";
import { stagePick } from "../../packages/project-core/home-types";
import { operationScope } from "../../packages/project-core/operation-scope";
import { addPublishFile, editPack, publishFile, readPack, readPage, setStage } from "../../packages/project-core/project-home";
import { addCover, applyPackOps, type Pack, type PackApp, type PackOp } from "../../packages/project-core/publish-pack";
import { ToolFailure } from "../../packages/mcp/failures";
import { AccessProblem } from "./agent-access-help";

type Context = {
  directory: string; projectId: string; client: string;
  verify(): void;
  waiting(): boolean;
  roots(useFolder: boolean): Promise<AssetRoot[]>;
  pick(): Promise<string[]>;
  frame(directory: string, id: string, seconds: number): Promise<{path: string}>;
};

// A selection refers only to this version and video. Never encode the account.
function ref(id: string, version: number, index: number) {
  return createHash("sha256").update(JSON.stringify([id, version, index])).digest("hex").slice(0, 20);
}

async function snapshot({ directory }: Context) {
  const [page, delivery] = await Promise.all([readPage(directory), readDelivery(directory)]);
  const { pack, migrated } = await readPack(directory, page.madeFor);
  const videos = delivery.exports.filter(e => !e.kind || e.kind === "video")
    .map(({id, duration, revision, width, height}) => ({id, duration, revision, width, height, final: id === delivery.finalExportId}));
  const initial = videos.find(v => v.final) ?? videos.at(-1);
  return { madeFor: page.madeFor, pack, videos, initial: migrated ? initial?.id : undefined };
}

export async function readLocalDraft(ctx: Context) {
  const { pack, videos, initial } = await snapshot(ctx);
  ctx.verify();
  return { projectId: ctx.projectId, version: pack.version, localDraft: true, waitingReview: ctx.waiting(),
    titles: pack.titles, videoExportId: pack.videoExportId, defaultExportId: initial, exports: videos,
    covers: pack.covers.map(({id, picked}) => ({id, picked})),
    apps: pack.apps.map(({app, text, titleId, extra}, i) => ({
      rowRef: ref(ctx.projectId, pack.version, i), app, text, titleId, extra,
    })),
    blocks: pack.blocks.map(({id, type, text}) => ({id, type, text})), for: pack.for };
}

function only(obj: any, keys: string[]) {
  return !!obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k));
}

// Never pass untrusted app fields to the generic writer. Its platform-only form
// targets every account, and adding a row there normally enables delivery.
function contentOp(projectId: string, pack: Pack, op: any, extras: Map<string, PackApp["extra"]>): PackOp {
  if (op.op !== "app.set") {
    if (op.op.startsWith("app.")) throw new AccessProblem("posting");
    if (op.block?.path !== undefined || op.patch?.path !== undefined ||
        op.block?.files !== undefined || op.patch?.files !== undefined) throw new AccessProblem("source");
    return op;
  }
  if (!only(op, ["op","app","rowRef","text","titleId","extra"]) ||
      (op.extra !== undefined && !only(op.extra, ["tags","comment","link"]))) throw new AccessProblem("posting");
  if (op.text === undefined && op.titleId === undefined && op.extra === undefined) throw new AccessProblem("draft");
  const matches = pack.apps.filter(a => a.app === op.app);
  const row = op.rowRef === undefined ? matches[0] : pack.apps.find((a,i) =>
    a.app === op.app && ref(projectId, pack.version, i) === op.rowRef);
  if (op.rowRef === undefined ? matches.length > 1 : !row) throw new AccessProblem("row");
  const key = JSON.stringify([op.app, row?.account]);
  if (op.extra !== undefined) extras.set(key, {...(extras.get(key) ?? row?.extra), ...op.extra});
  return { op: "app.set", app: op.app, account: row?.account ?? null,
    ...(!row && {on:false}), ...(op.text !== undefined && {text: op.text}),
    ...(op.titleId !== undefined && {titleId: op.titleId}),
    ...(op.extra !== undefined && {extra:extras.get(key)}) };
}

type ImageInput = { from: string; roots?: AssetRoot[] };
type Cover = ImageInput | { time: number };
async function coverInputs(ctx: Context, ops: any[], pack: Pack, check: () => void) {
  const inputs: Cover[] = [];
  let pick = false;
  for (const op of ops) {
    if (op.pick === true && only(op, ["op","pick"]) && !pick) pick = true;
    else if (typeof op.source === "string" && only(op, ["op","source"])) {
      try {
        const roots = await ctx.roots(op.source.startsWith("source/") || path.isAbsolute(op.source));
        const from = await operationScope.run({check, inputs:roots}, () => approvedFile(roots, op.source));
        inputs.push({from, roots});
      } catch { check(); throw new AccessProblem("source"); }
    } else if (Number.isFinite(op.time) && op.time >= 0 && pack.videoExportId && only(op, ["op","time"]))
      inputs.push({time: op.time});
    else throw new AccessProblem("image");
  }
  if (pack.covers.length + inputs.length + Number(pick) > 3) throw new AccessProblem("image");
  if (pick) {
    check();
    const files = await ctx.pick();
    check();
    if (!files.length) throw new AccessProblem("cancelled");
    if (pack.covers.length + inputs.length + files.length > 3) throw new AccessProblem("image");
    inputs.push(...files.map(from => ({from})));
  }
  return inputs;
}

async function readImage({from, roots}: ImageInput, check: () => void) {
  // A picker or a concurrent draft edit can leave a long gap after approval.
  // Validate the opened file against the current approved path, then read only that handle.
  check();
  const handle = await fs.open(from, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat({bigint:true});
    if (!info.isFile() || info.size > 50 * 1024 * 1024) throw new AccessProblem("image");
    const current = roots ? await operationScope.run({check, inputs:roots}, () => approvedFile(roots, from)) : from;
    const expected = await fs.lstat(current,{bigint:true});
    if (!expected.isFile() || info.dev !== expected.dev || info.ino !== expected.ino) throw new AccessProblem("image");
    check();
    return await handle.readFile();
  } finally { await handle.close(); }
}

async function saveImage(directory: string, input: ImageInput, check: () => void) {
  const bytes = await readImage(input, check);
  const {format} = await sharp(bytes).metadata();
  if (!format || !["png","jpeg","webp"].includes(format)) throw new AccessProblem("image");
  return addPublishFile(directory, `cover-${randomUUID()}.${format}`, bytes);
}

export async function writeLocalDraft(ctx: Context, args: {version?: number; ops?: any[]; stage?: string}) {
  const {directory, projectId} = ctx;
  const check = () => {
    ctx.verify();
    if (ctx.waiting()) throw new AccessProblem("review");
  };
  check();
  const stage = args.stage === undefined ? undefined : stagePick(args.stage);
  if (stage === "Posted") throw new AccessProblem("posting");
  if (stage && args.ops === undefined) {
    await operationScope.run({check}, () => setStage(directory, stage, "agent"));
    return {projectId, stage};
  }
  if (!args.ops?.length || !Number.isSafeInteger(args.version)) throw new AccessProblem("draft");
  const {pack, videos, initial, madeFor} = await snapshot(ctx);
  if (args.version !== pack.version) throw new AccessProblem("stale");
  const author = {by:"agent" as const, agent:ctx.client};
  const ids = videos.map(v => v.id);
  const edits = args.ops.filter(op => op.op !== "cover.add");
  const covers = args.ops.filter(op => op.op === "cover.add");
  const apply = (before: Pack) => {
    const next = initial ? {...before, videoExportId:initial} : before;
    const extras = new Map<string, PackApp["extra"]>();
    const ops = edits.map(op => contentOp(projectId, next, op, extras));
    return ops.length ? applyPackOps(next, ops, author, ids) : next;
  };
  const added: string[] = [];
  try {
    // Resolve the user's selection before taking the pack lock. A concurrent
    // save or permission change during the dialog must win.
    const inputs = await coverInputs(ctx, covers, apply(pack), check);
    check();
    const saved = await operationScope.run({check}, () => editPack(directory, madeFor, [], pack.version, author, ids,
      async before => {
        let next = apply(before);
        for (const input of inputs) {
          check();
          const file = await ("from" in input ? saveImage(directory, input, check) :
            ctx.frame(directory, next.videoExportId!, input.time)).catch(() => { check(); throw new AccessProblem("image"); });
          added.push(file.path);
          next = addCover(next, file.path);
        }
        return next;
      }, stage));
    return {projectId, version:saved.version, covers:saved.covers.length, titles:saved.titles.length,
      apps:saved.apps.map(a => a.app), ...(stage && {stage})};
  } catch (error) {
    for (const rel of added) {
      try { await fs.unlink(await publishFile(directory, rel)); } catch { /* Never remove another file. */ }
    }
    if (error instanceof ToolFailure) throw error;
    if (error instanceof Error && error.message.startsWith("The publishing pack changed")) throw new AccessProblem("stale");
    throw new AccessProblem("draft");
  }
}
