import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { moveFile } from "../../packages/project-core/files";
import { checkShelfFile, checkShelfPack, readShelf, shelfFile, shelfFiles, shelfLimits, type ShelfItem } from "../../packages/motion/shelf";

export const SHELF = "https://assets.namicut.tech/library/v1/";
const offline = () => new Error("Cannot reach the community. Check your internet, then try again.");

/** The online Library: one small list, and files that are checked before anything uses them. */
export class CommunityShelf {
  private items: ShelfItem[] = [];
  private allowed = new Set<string>();
  private read = 0;
  private reading?: Promise<{ items: ShelfItem[]; offline: boolean }>;
  private transfers = new Map<string, Promise<string>>();
  private good = new Set<string>();
  constructor(readonly origin: string, readonly cache: string, private app: string, private request: typeof fetch = fetch, private room = 400 * 1024 ** 2) {}

  private use(items: ShelfItem[]) { this.items = items; this.allowed = shelfFiles(items); return items; }

  /** Show the last verified list immediately, without postponing a refresh. */
  async cached() {
    if (this.items.length || this.read) return { items:this.items, offline:false };
    try {
      const data = await fs.readFile(path.join(this.cache, "catalogue.json"), "utf8");
      // A newer network response can arrive while the file is being read.
      if (!this.read && !this.items.length) this.use(readShelf(JSON.parse(data), this.app));
      return { items:this.items, offline:false };
    } catch { return null; }
  }

  list(fresh = false) {
    if (!fresh && this.read > Date.now() - 60_000) return Promise.resolve({ items: this.items, offline: false });
    return this.reading ??= this.readList().finally(() => { this.reading = undefined; });
  }
  private async readList() {
    const saved = path.join(this.cache, "catalogue.json");
    try {
      const bytes = await this.fetch("catalogue.json", 8 * 1024 ** 2, AbortSignal.timeout(15_000));
      const items = this.use(readShelf(JSON.parse(bytes.toString("utf8")), this.app));
      this.read = Date.now();
      await this.save(saved, bytes).catch(() => {});
      return { items, offline: false };
    } catch {
      const previous = await this.cached();
      if (!previous) throw offline();
      return { items:previous.items, offline:true };
    }
  }

  /** A cover, film or sound for looking and listening. It never enters a project. */
  async file(name: string) {
    if (!this.allowed.has(name)) throw new Error("Not in the community");
    const file = path.join(this.cache, name);
    if (this.good.has(name) && await fs.access(file).then(() => true, () => false)) return file;
    let job = this.transfers.get(name);
    if (!job) {
      job = (async () => {
        const kept = await fs.readFile(file).catch(() => null);
        try { if (kept) { checkShelfFile(name, kept); this.good.add(name); await fs.utimes(file, new Date(), new Date()); return file; } } catch { /* Fetch a clean copy. */ }
        const bytes = await this.fetch("files/" + name, shelfLimits[shelfFile.exec(name)![2]], AbortSignal.timeout(120_000));
        checkShelfFile(name, bytes);
        await this.save(file, bytes);
        this.good.add(name);
        await this.tidy();
        return file;
      })().finally(() => this.transfers.delete(name));
      this.transfers.set(name, job);
    }
    return job;
  }

  /** `shown`: the pack the person was looking at. The list may have moved on since. */
  async pack(id: string, signal: AbortSignal, progress: (done: number) => void, shown?: string) {
    const item = this.items.find(i => i.id === id) ?? (await this.list()).items.find(i => i.id === id);
    if (!item) throw new Error("This is no longer in the community.");
    if (shown !== undefined && item.pack !== shown) throw new Error("This was just updated. Look at the new version, then try again.");
    const bytes = await this.fetch("files/" + item.pack, shelfLimits.namicutpack, signal, progress);
    checkShelfPack(item, bytes);
    return { item, bytes };
  }

  private async fetch(name: string, limit: number, signal: AbortSignal, progress?: (done: number) => void) {
    let response: Response;
    // Nothing about the person or their work is sent.
    try { response = await this.request(this.origin + name, { signal, redirect: "error", credentials: "omit", cache: "no-store" }); }
    catch (e) { if (signal.aborted) throw signal.reason; throw offline(); }
    if (!response.ok || !response.body) { await response.body?.cancel(); throw offline(); }
    const total = Number(response.headers.get("content-length")) || 0, chunks: Uint8Array[] = [];
    let size = 0;
    if (total > limit) { await response.body.cancel(); throw new Error("The download is too large."); }
    try {
      for await (const chunk of response.body as any) {
        size += chunk.length;
        if (size > limit) throw new Error("The download is too large.");
        chunks.push(chunk);
        if (total) progress?.(Math.min(1, size / total));
      }
    } catch (e) { if (signal.aborted) throw signal.reason; if (e instanceof TypeError) throw offline(); throw e; }
    return Buffer.concat(chunks);
  }
  private async save(file: string, bytes: Buffer) {
    await fs.mkdir(this.cache, { recursive: true });
    const part = file + "." + randomUUID() + ".part";
    try { await fs.writeFile(part, bytes, { flag: "wx" }); await moveFile(part, file); }
    finally { await fs.rm(part, { force: true }); }
  }
  /** Previews can always be fetched again, so the oldest go first. */
  private async tidy() {
    const files = await Promise.all((await fs.readdir(this.cache)).filter(n => shelfFile.test(n)).map(async n => ({ n, s: await fs.stat(path.join(this.cache, n)).catch(() => null) })));
    let size = files.reduce((sum, f) => sum + (f.s?.size ?? 0), 0);
    for (const f of files.sort((a, b) => (a.s?.mtimeMs ?? 0) - (b.s?.mtimeMs ?? 0))) {
      if (size <= this.room) return;
      size -= f.s?.size ?? 0; this.good.delete(f.n);
      await fs.rm(path.join(this.cache, f.n), { force: true }).catch(() => {});
    }
  }
}
