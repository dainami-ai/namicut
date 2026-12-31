import { resolveAssetFile } from "./linked-media";
import type { AssetRoot } from "./asset-roots";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { saveDocument, confined, projectRelative } from "./store";
import { uid, type Project } from "./index";
import { STORED_STAGES, WORK_STAGES, emptyDraft, stageChanges, type PublishDraft, type WorkStage } from "./home-types";
import { readDelivery } from "./delivery";
import { validatePage, emptyPage, applyPageOps, alignRowIds, type Page, type PageOp, type PageApp, type Author } from "./page";
import { validatePack, packFromDraft, applyPackOps, type Pack, type PackOp } from "./publish-pack";
import { validPost, readPost, storedPost, sentRows, sentFor, POST_STATUSES, type Post, type PostsFile, type RecordInput, type ReviewRef } from "./posts";
export { STAGES, emptyDraft, type PublishDraft } from "./home-types";
/**
 * A stage this build does not know (a newer build's) reads as Planning instead of failing the project.
 * A broken picked stage is dropped (Auto).
 */
function readableStages(v: any) {
  if (!STORED_STAGES.includes(v.stage)) v.stage = "Planning";
  if (v.stageOverride !== undefined && !WORK_STAGES.includes(v.stageOverride)) delete v.stageOverride;
  if (v.stageSetBy !== undefined && (!v.stageOverride || !["user", "agent"].includes(v.stageSetBy))) delete v.stageSetBy;
  return v;
}
export async function readDraft(dir: string): Promise<PublishDraft> {
  try {
    const v = JSON.parse(
      await fs.readFile(
        await confined(dir, path.join(dir, "publish.nami.json")),
        "utf8",
      ),
    );
    if (
      !Number.isSafeInteger(v.version) ||
      v.version < 0 ||
      typeof v.stage !== "string" ||
      [
        "title",
        "description",
        "caption",
        "tags",
        "brief",
        "copyFolder",
        "updatedAt",
      ].some((k) => typeof v[k] !== "string") ||
      !Array.isArray(v.checklist) ||
      v.checklist.some((s: unknown) => typeof s !== "string")
    )
      throw new Error("Invalid publishing draft");
    return readableStages(v);
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyDraft();
    throw e;
  }
}
export function saveDraft(
  dir: string,
  changes: Partial<PublishDraft>,
  version: number,
) {
  return serial(dir + "#publish", () => writeDraft(dir, changes, version));
}
async function writeDraft(
  dir: string,
  changes: Partial<PublishDraft>,
  version: number,
) {
  const before = await readDraft(dir);
  if (version !== before.version)
    throw new Error("Publishing draft changed. Refresh before saving.");
  const next = {
    ...before,
    ...changes,
    version: before.version + 1,
    updatedAt: new Date().toISOString(),
  };
  if (
    !STORED_STAGES.includes(next.stage) ||
    (next.stageOverride !== undefined && !WORK_STAGES.includes(next.stageOverride)) ||
    (next.stageSetBy !== undefined && !["user", "agent"].includes(next.stageSetBy)) ||
    [
      next.title,
      next.description,
      next.caption,
      next.tags,
      next.brief,
      next.copyFolder,
    ].some((v) => typeof v !== "string" || v.length > 100000) ||
    !Array.isArray(next.checklist) ||
    next.checklist.some((v) => typeof v !== "string")
  )
    throw new Error("Invalid publishing draft");
  await saveDocument(path.join(dir, "publish.nami.json"), next);
  return next;
}
export function renderIdentity(p: Project) {
  const {
    name,
    revision,
    updatedAt,
    createdAt,
    comments,
    scenes,
    takes,
    ...content
  } = p;
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
export async function projectFiles(dir: string, p: Project, roots:AssetRoot[]=[]) {
  const rows: {
    id: string;
    name: string;
    path: string;
    bytes: number;
    group: string;
    used: boolean;
    original?: string;
    missing?: boolean;
  }[] = [];
  for (const asset of p.assets) {
    try {
      const file = await resolveAssetFile(dir,asset,roots);
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: (await fs.stat(file)).size,
        group: asset.path.startsWith("recordings/")
          ? "Recordings"
          : "Imported media",
        used:
          p.clips.some((c) => c.assetId === asset.id) ||
          p.canvas.backgroundAssetId === asset.id ||
          Object.values(p.canvas.wallpaperSet?.assets || {}).includes(
            asset.id,
          ) ||
          !!p.layouts?.some((l) =>
            Object.values(l.wallpaperSet?.assets || {}).includes(asset.id),
          ) ||
          !!p.layouts?.some((l) => l.backgroundAssetId === asset.id),
        original: asset.originalPath,
      });
    } catch {
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: 0,
        group: "Missing media",
        used: p.clips.some((c) => c.assetId === asset.id),
        missing: true,
      });
    }
  }
  for (const group of ["motion", "exports"]) {
    async function walk(folder: string, depth = 0) {
      if (depth > 4) return;
      let entries;
      try {
        entries = await fs.readdir(await confined(dir, folder), {
          withFileTypes: true,
        });
      } catch (e: any) {
        if (e.code === "ENOENT") return;
        throw e;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const file = path.join(folder, e.name);
        if (e.isDirectory()) await walk(file, depth + 1);
        else if (e.isFile() && !e.name.includes(".partial"))
          rows.push({
            id: projectRelative(dir, file),
            name: e.name,
            path: projectRelative(dir, file),
            bytes: (await fs.stat(file)).size,
            group: group === "motion" ? "Motion" : "Exports",
            used: true,
          });
      }
    }
    await walk(path.join(dir, group));
  }
  return rows;
}
// One write at a time per project folder, so two saves can't both pass the version check.
const pageQueue = new Map<string, Promise<unknown>>();
function serial<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const work = (pageQueue.get(dir) ?? Promise.resolve()).then(fn);
  const tail = work.catch(() => {});
  pageQueue.set(dir, tail);
  void tail.then(() => { if (pageQueue.get(dir) === tail) pageQueue.delete(dir); });
  return work;
}
export async function readPage(dir: string): Promise<Page> {
  const file = path.join(dir, "page.nami.json");
  try {
    return validatePage(JSON.parse(await fs.readFile(await confined(dir, file), "utf8")));
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyPage();
    throw e;
  }
}
const STALE = "This page changed. Refresh before saving.";
/** Replaces the page (the app's autosave). Rejects a stale version. */
export function savePage(dir: string, next: { madeFor: unknown; blocks: unknown }, version: number): Promise<Page> {
  return serial(dir, async () => {
    const before = await readPage(dir);
    if (version !== before.version) throw new Error(STALE);
    const blocks = Array.isArray(next.blocks) ? next.blocks.map((b: any) => alignRowIds(before.blocks.find((o) => o.id === b?.id), b)) : next.blocks;
    const page = validatePage({ ...before, madeFor: next.madeFor, blocks, version: before.version + 1, updatedAt: new Date().toISOString() });
    await saveDocument(path.join(dir, "page.nami.json"), page);
    return page;
  });
}
/** Applies block edits (agents). Rejects a stale version. */
export function editPage(dir: string, ops: PageOp[], version: number, author: Author): Promise<Page> {
  return serial(dir, async () => {
    const before = await readPage(dir);
    if (version !== before.version) throw new Error(STALE + " Call editor_page_read for the current version.");
    const page = { ...applyPageOps(before, ops, author), version: before.version + 1, updatedAt: new Date().toISOString() };
    await saveDocument(path.join(dir, "page.nami.json"), page);
    return page;
  });
}
/**
 * The app swapped or merged files under the Page: every `asset:<from>` block and cell chip names `asset:<to>`.
 * Not anyone's edit (no author stamp). Writes only when something changed; returns the new page or null.
 */
export function repointPage(dir: string, map: Record<string, string>): Promise<Page | null> {
  return serial(dir, async () => {
    const before = await readPage(dir);
    const to = (p: string) => (p.startsWith("asset:") && map[p.slice(6)] ? `asset:${map[p.slice(6)]}` : p);
    let changed = false;
    const blocks = before.blocks.map((b) => {
      const path_ = b.path && to(b.path);
      const files = b.files?.map((f) => ({ ...f, paths: [...new Set(f.paths.map(to))] }));
      if (path_ === b.path && JSON.stringify(files) === JSON.stringify(b.files)) return b;
      changed = true;
      return { ...b, ...(b.path ? { path: path_ } : {}), ...(files ? { files } : {}) };
    });
    if (!changed) return null;
    const page = validatePage({ ...before, blocks, version: before.version + 1, updatedAt: new Date().toISOString() });
    await saveDocument(path.join(dir, "page.nami.json"), page);
    return page;
  });
}
/** Asset ids the Page points at (`asset:<id>` blocks and cell chips). */
export function pageAssetIds(page: Pick<Page, "blocks">): Set<string> {
  const ids = new Set<string>();
  for (const b of page.blocks) for (const p of [b.path ?? "", ...(b.files ?? []).flatMap((f) => f.paths)]) if (p.startsWith("asset:")) ids.add(p.slice(6));
  return ids;
}
/** Copies a file into page-files/ under a fresh name. The original is never moved or changed. */
export function addPageFile(dir: string, name: string, data: Uint8Array | { from: string }) {
  return addFile(dir, "page-files", name, data);
}
/** Copies a cover image into publish-files/ under a fresh name. */
export function addPublishFile(dir: string, name: string, data: Uint8Array | { from: string }) {
  return addFile(dir, "publish-files", name, data);
}
async function addFile(dir: string, sub: "page-files" | "publish-files", name: string, data: Uint8Array | { from: string }) {
  const clean = path.basename(String(name)).replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";
  const folder = path.join(dir, sub);
  await fs.mkdir(folder, { recursive: true });
  await confined(dir, folder);
  const ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let n = 0; n < 1000; n++) {
    const file = path.join(folder, n ? `${stem}-${n + 1}${ext}` : clean);
    try {
      if ("from" in data) await fs.copyFile(data.from, file, fs.constants.COPYFILE_EXCL);
      else await fs.writeFile(file, data, { flag: "wx" });
      return { path: sub + "/" + path.basename(file), name: clean };
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw new Error("Too many files with that name");
}
/** Resolves a page-files/ path for showing it, refusing anything outside the folder. */
export async function pageFile(dir: string, rel: string) {
  if (!/^page-files\/[^/\\]+$/.test(rel) || rel.includes("..")) throw new Error("Not a page file");
  return confined(path.join(dir, "page-files"), path.join(dir, rel));
}
/** Resolves a publish-files/ path (covers), refusing anything outside the folder. */
export async function publishFile(dir: string, rel: string) {
  if (!/^publish-files\/[^/\\]+$/.test(rel) || rel.includes("..")) throw new Error("Not a publishing file");
  return confined(path.join(dir, "publish-files"), path.join(dir, rel));
}
/** The pack, or (before its first save) the old draft shown as a pack. Old fields are never changed. */
export async function readPack(dir: string, madeFor: PageApp[]): Promise<{ pack: Pack; migrated: boolean }> {
  const draft = await readDraft(dir);
  if (draft.pack) return { pack: validatePack(draft.pack), migrated: false };
  return { pack: packFromDraft(draft, madeFor), migrated: true };
}
const PACK_STALE = "The publishing pack changed. Refresh before saving.";
/** Saves the whole pack (the app's autosave), checked against pack.version. */
export function savePack(dir: string, pack: unknown, version: number): Promise<Pack> {
  return serial(dir + "#publish", async () => {
    const draft = await readDraft(dir);
    const current = draft.pack ? validatePack(draft.pack).version : 0;
    if (version !== current) throw new Error(PACK_STALE);
    const next = validatePack({ ...(pack as object), version: current + 1, updatedAt: new Date().toISOString() });
    await saveDocument(path.join(dir, "publish.nami.json"), { ...draft, pack: next });
    return next;
  });
}
/** Applies pack edits (agents), checked against pack.version. */
export function editPack(dir: string, madeFor: PageApp[], ops: PackOp[], version: number, author: Author, exportIds: string[], prepare?: (p: Pack) => Promise<Pack>, stage?: WorkStage | "Auto"): Promise<Pack> {
  return serial(dir + "#publish", async () => {
    const draft = await readDraft(dir);
    const before = draft.pack ? validatePack(draft.pack) : packFromDraft(draft, madeFor);
    if (version !== before.version) throw new Error(PACK_STALE + " Call editor_publish_read for the current version.");
    let next = ops.length ? applyPackOps(before, ops, author, exportIds) : before;
    if (prepare) next = await prepare(next);
    next = validatePack({ ...next, version: before.version + 1, updatedAt: new Date().toISOString() });
    if (stage) await writeDraft(dir, { ...stageChanges(draft, stage, author.by), pack: next }, draft.version);
    else await saveDocument(path.join(dir, "publish.nami.json"), { ...draft, pack: next });
    return next;
  });
}

/* ---------- Post records (posts.nami.json) ---------- */
export async function readPosts(dir: string): Promise<PostsFile> {
  try {
    const v = JSON.parse(await fs.readFile(await confined(dir, path.join(dir, "posts.nami.json")), "utf8"));
    if (v?.schemaVersion !== 1 || !Array.isArray(v.posts)) throw new Error("Invalid posts file");
    return { schemaVersion: 1, posts: v.posts.map(readPost) };
  } catch (e: any) {
    if (e.code === "ENOENT") return { schemaVersion: 1, posts: [] };
    throw e;
  }
}
/**
 * Writes or updates the record for one app of an approved review.
 * One live post per app and video: a second send needs its own "Post again" review.
 */
export function recordPost(dir: string, review: ReviewRef, input: RecordInput, expected?: Post): Promise<Post> {
  return serial(dir + "#posts", async () => {
    if (!review.apps.some((r) => r.split("|")[0] === input.app)) throw new Error(`${input.app} isn't part of review ${review.id}`);
    if (input.account !== undefined && (typeof input.account !== "string" || !input.account || input.account.length > 300)) throw new Error("account must be a channel key");
    const approved = review.apps.filter((r) => r.split("|")[0] === input.app);
    if (!approved.includes(input.account ? `${input.app}|${input.account}` : input.app) && !approved.includes(input.app)) {
      throw new Error("Use the account that was approved for this post.");
    }
    if (!POST_STATUSES.includes(input.status)) throw new Error(`Status must be one of ${POST_STATUSES.join(", ")}`);
    const str = (v: unknown, max: number, what: string) => {
      if (v === undefined) return undefined;
      if (typeof v !== "string" || v.length > max) throw new Error(`${what} must be text up to ${max} characters`);
      return v;
    };
    const url = str(input.url, 2000, "url");
    if (url && !/^https?:\/\//.test(url)) throw new Error("url must start with http:// or https://");
    if (input.status === "failed" && !input.error?.trim()) throw new Error("Say why it failed (error)");
    if (input.scheduledAt !== undefined && !Number.isFinite(Date.parse(input.scheduledAt))) throw new Error("scheduledAt must be an ISO date");
    const file = await readPosts(dir);
    const now = new Date().toISOString();
    // One record per account of a send; a record from before accounts is that send's only one for the app.
    const existing = file.posts.find((p) => p.reviewId === review.id && p.app === input.app && (p.account ?? "") === (input.account ?? ""))
      ?? (input.account && approved.length === 1 ? file.posts.find((p) => p.reviewId === review.id && p.app === input.app && !p.account && !file.posts.some((q) => q !== p && q.reviewId === review.id && q.app === input.app)) : undefined);
    // A late status lookup must not resurrect a cancelled post or undo a newer move.
    if (expected && (!existing || existing.id !== expected.id || existing.status !== expected.status ||
      existing.scheduledAt !== expected.scheduledAt || existing.scheduleId !== expected.scheduleId || existing.externalId !== expected.externalId)) {
      throw new Error("The post changed during refresh. Check it again.");
    }
    if (!existing && !review.again) {
      const other = sentFor(sentRows(file.posts, review.exportId), { app: input.app, account: input.account });
      if (other && other.reviewId !== review.id) throw new Error(`${input.app} already has a post for this video. Use "Post again" for a second one.`);
    }
    const fields = {
      status: input.status,
      ...(input.scheduledAt ? { scheduledAt: input.scheduledAt } : {}),
      ...(input.confirmedTime ? { confirmedTime: true as const } : {}),
      ...(str(input.externalId, 200, "externalId") ? { externalId: input.externalId } : {}),
      ...(str(input.scheduleId, 200, "scheduleId") ? { scheduleId: input.scheduleId } : {}),
      ...(url ? { url } : {}),
      ...(input.error ? { error: str(input.error, 500, "error") } : {}),
    };
    let post: Post;
    if (existing) {
      post = { ...existing, ...(input.account ? { account: input.account } : {}), ...fields, updatedAt: now };
      if (input.status !== "failed" && input.status !== "cancelled") delete post.error;
      delete post.storedStatus;
      file.posts = file.posts.map((p) => (p === existing ? post : p));
    } else {
      post = validPost({
        id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), app: input.app, ...(input.account ? { account: input.account } : {}), reviewId: review.id, packVersion: review.packVersion, exportId: review.exportId,
        senderKind: review.senderKind, ...(review.senderName ? { senderName: review.senderName, senderId: review.senderId } : {}), by: review.by, ...(review.agent ? { agent: review.agent } : {}), ...(review.batch ? { batch: review.batch } : {}), ...fields, createdAt: now, updatedAt: now,
      });
      file.posts.push(post);
    }
    await saveDocument(path.join(dir, "posts.nami.json"), { schemaVersion: 1, posts: file.posts.map(storedPost) });
    return post;
  });
}
/**
 * Mark posted: the user posted this video by hand. One live post per app that hasn't gone out yet (the pack's
 * switched-on apps, else the apps the video is made for, else YouTube), in the same records agents and senders write.
 * A picked stage is cleared so the project moves to Posted.
 */
export async function recordPostedByHand(dir: string, madeFor: PageApp[]): Promise<Post[]> {
  const { pack } = await readPack(dir, madeFor);
  const delivery = await readDelivery(dir);
  const exportId = pack.videoExportId ?? delivery.finalExportId ?? delivery.exports.filter((r) => !r.kind || r.kind === "video").at(-1)?.id ?? "by-hand";
  const on = pack.apps.filter((a) => a.on).map((a) => ({ app: a.app, account: a.account }));
  const rows: { app: PageApp; account?: string }[] = on.length ? on : (madeFor.length ? madeFor : (["youtube"] as PageApp[])).map((app) => ({ app }));
  const sent = sentRows((await readPosts(dir)).posts, exportId);
  const todo = rows.filter((r) => !sentFor(sent, r));
  const ref: ReviewRef = { id: "hand-" + uid(), packVersion: pack.version, exportId, apps: todo.map((r) => (r.account ? `${r.app}|${r.account}` : r.app)), again: false, senderKind: "manual", by: "user" };
  const posts: Post[] = [];
  for (const r of todo) posts.push(await recordPost(dir, ref, { app: r.app, ...(r.account ? { account: r.account } : {}), status: "live" }));
  await setStage(dir, "Auto", "user");
  return posts;
}
/** Picks a stage (or "Auto") without the draft's version: stage picks never clash with other draft edits. */
export function setStage(dir: string, pick: WorkStage | "Auto", by: "user" | "agent") {
  return serial(dir + "#publish", async () => {
    const draft = await readDraft(dir);
    if (pick === "Auto" && !draft.stageOverride) return draft;
    return writeDraft(dir, stageChanges(draft, pick, by), draft.version);
  });
}
