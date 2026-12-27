import { moveFile } from "../../packages/project-core/files";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";

export type ModelFile = {
  id: string; name: string; bytes: number; sha: string; url: string;
  file: string; shared?: string;
};
type Download = {
  controller: AbortController;
  percent: number;
  done: Promise<void>;
  callers: Map<symbol, () => void>;
};
export type ModelInfo = {
  id: string; name: string; bytes: number; ownedBytes?: number; ready: boolean;
  shared: boolean; blocked?: boolean; damaged: boolean; busy: boolean; percent?: number; failed: boolean;
};

// The catalog supplies all paths. A renderer can only select a known id.
export class LocalModels {
  private checked = new Map<string, { key: string; valid: Promise<boolean> }>();
  private downloads = new Map<string, Download>();
  private failures = new Set<string>();
  private users = new Map<string, number>();
  private removing = new Set<string>();
  constructor(private root: string, private files: ModelFile[]) {}

  private entry(id: string) {
    const m = this.files.find(f => f.id === id);
    if (!m) throw Error("Unknown local model");
    return m;
  }

  private async owned(m: ModelFile, create = false) {
    const relative = path.relative(this.root, m.file);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw Error("Invalid model location");
    let dir = this.root;
    for (const part of relative.split(path.sep).slice(0, -1)) {
      dir = path.join(dir, part);
      if (create) await fs.mkdir(dir).catch(e => { if (e.code !== "EEXIST") throw e; });
      const stat = await inspect(dir);
      if (!stat) return undefined;
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error("Check the model folder in app storage");
    }
    const stat = await inspect(m.file);
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error("Check the linked file in app storage");
    return stat;
  }

  private async valid(m: ModelFile, file: string, stat: Awaited<ReturnType<typeof inspect>>) {
    if (!stat?.isFile() || stat.size !== m.bytes) return false;
    const key = [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join("/");
    const hit = this.checked.get(file);
    if (hit?.key === key) return hit.valid;
    const valid = (async () => {
      const h = createHash("sha256");
      for await (const data of createReadStream(file)) h.update(data);
      return h.digest("hex") === m.sha;
    })();
    this.checked.set(file, { key, valid });
    try { return await valid; }
    catch (e) { this.checked.delete(file); throw e; }
  }

  async info(id: string): Promise<ModelInfo> {
    const m = this.entry(id);
    const stat = await this.owned(m);
    const local = await this.valid(m, m.file, stat);
    const shared = !!(!local && m.shared && await this.valid(m, m.shared, await inspect(m.shared)));
    return { id, name: m.name, bytes: m.bytes, ownedBytes: stat?.size, ready: local || shared,
      shared, damaged: !!stat && !local, busy: this.users.has(id) || this.removing.has(id),
      percent: this.downloads.get(id)?.percent, failed: this.failures.has(id) };
  }

  // A single unreadable or redirected cache entry must not disable other models.
  async describe(id: string): Promise<ModelInfo> {
    const {name, bytes} = this.entry(id);
    try { return await this.info(id); }
    catch {
      return { id, name, bytes, blocked: true, ready: false, shared: false,
        damaged: false, busy: false, failed: false };
    }
  }

  async location(id: string) {
    const info = await this.info(id), m = this.entry(id);
    return info.shared ? m.shared : info.ready ? m.file : undefined;
  }

  async use<T>(id: string, work: () => Promise<T>) {
    if (this.removing.has(id)) throw Error("Model removal in progress");
    this.users.set(id, (this.users.get(id) ?? 0) + 1);
    try { return await work(); }
    finally {
      const count = this.users.get(id)! - 1;
      if (count) this.users.set(id, count);
      else this.users.delete(id);
    }
  }

  async remove(id: string, beforeRemove?: (file: string) => void) {
    const m = this.entry(id);
    if (this.removing.has(id) || this.users.has(id) || this.downloads.has(id)) throw Error("Model in use");
    this.removing.add(id);
    try {
      if (!await this.owned(m)) throw Error("No app download to remove");
      beforeRemove?.(m.file);
      await fs.unlink(m.file);
      this.checked.delete(m.file);
      this.failures.delete(id);
    } finally { this.removing.delete(id); }
  }

  cancel(id: string) {
    this.entry(id);
    this.downloads.get(id)?.controller.abort();
  }

  async download(id: string, progress?: (percent: number) => void, check = () => {}) {
    const m = this.entry(id);
    check();
    if (this.removing.has(id)) throw Error("Model removal in progress");
    const caller = Symbol();
    let job = this.downloads.get(id);
    if (!job) {
      const next: Download = { controller: new AbortController(), callers: new Map(), percent: 0, done: Promise.resolve() };
      this.downloads.set(id, next);
      this.failures.delete(id);
      next.done = this.install(m, next, progress).catch(e => {
        if (!next.controller.signal.aborted) this.failures.add(id);
        throw e;
      }).finally(() => this.downloads.delete(id));
      job = next;
    }
    job.callers.set(caller, check);
    await job.done;
    check();
  }

  private async install(m: ModelFile, job: Download, progress?: (percent: number) => void) {
    const { signal } = job.controller;
    const check = () => {
      signal.throwIfAborted();
      for (const [key, verify] of job.callers) {
        try { verify(); } catch { job.callers.delete(key); }
      }
      if (!job.callers.size) throw Error("Model request cancelled");
    };
    if (await this.location(m.id)) return;
    await this.owned(m, true);
    check();
    const res = await fetch(m.url, { signal });
    if (!res.ok || !res.body) throw Error("Model download failed (" + res.status + ")");
    const part = m.file + "." + randomUUID() + ".part";
    const handle = await fs.open(part, "wx", 0o600);
    try {
      try {
        let bytes = 0;
        for await (const data of res.body as any) {
          check();
          bytes += data.length;
          if (bytes > m.bytes) throw Error("Unexpected model size");
          await handle.writeFile(data);
          const percent = Math.min(99, Math.floor(100 * bytes / m.bytes));
          if (percent !== job.percent) { job.percent = percent; progress?.(percent); }
        }
        await handle.sync();
      } finally { await handle.close(); }
      if (!await this.valid(m, part, await inspect(part))) throw Error("Model verification failed");
      await this.owned(m);
      check();
      await moveFile(part, m.file);
      this.checked.delete(m.file);
    } finally {
      this.checked.delete(part);
      await fs.rm(part, { force: true });
    }
  }
}

async function inspect(file: string) {
  try { return await fs.lstat(file); }
  catch (e: any) { if (e.code !== "ENOENT") throw e; }
}
