import { linkedReference, resolveAssetFile } from "./linked-media";
import { compositionAudio } from "./composition-media";
import { approvedFile, assetRoots } from "./asset-roots";
import { readDelivery } from "./delivery";
import { discoverLocations, registerLocation } from "./project-locations";
import { readDraft } from "./project-home";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  Asset,
  Command,
  Project,
  apply,
  createProject,
  ticks,
  uid,
  validate,
  upgradeProject,
} from "./index";
export async function atomic(file: string, data: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + uid() + ".tmp";
  const h = await fs.open(tmp, "wx", 0o600);
  try {
    await h.writeFile(JSON.stringify(data, null, 2));
    await h.sync();
  } finally {
    await h.close();
  }
  await fs.rename(tmp, file);
}
export async function confined(root: string, file: string) {
  const [r, f] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
  if (f !== r && !f.startsWith(r + path.sep))
    throw new Error("Path is outside the selected workspace");
  return f;
}
export function run(
  executable: string,
  args: string[],
  options: {
    maxBytes?: number;
    signal?: AbortSignal;
    onProgress?: (seconds: number) => void;
  } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error("Export canceled"));
      return;
    }
    const child = spawn(executable, args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "",
      err = "",
      done = false;
    let progressBuffer = "", lastProgress=-1;
    let escalation: ReturnType<typeof setTimeout>|undefined;
    const abort = () => {
      child.kill("SIGTERM");
      escalation ??= setTimeout(()=>{if(child.exitCode===null)child.kill("SIGKILL");},2000);
      escalation.unref();
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => {
      abort();
      reject(new Error("Media operation stalled for ten minutes"));
    }, 600_000);
    child.stdout.on("data", (d) => {
      progressBuffer += String(d);
      const lines = progressBuffer.split("\n");
      progressBuffer = lines.pop() || "";
      for (const line of lines)
        if (line.startsWith("out_time_us=")) {
          const value=Number(line.slice(12));
          if(Number.isFinite(value)&&value>=0){if(value>lastProgress){timer.refresh();lastProgress=value;}options.onProgress?.(value / 1e6);}
        }
      out += d;
      if (out.length > (options.maxBytes ?? 10_000_000)) {
        child.kill();
        reject(new Error("Process output limit reached"));
      }
    });
    child.stderr.on("data", (d) => (err = (err + d).slice(-6000)));
    child.on("error", (e) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      reject(e);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      clearTimeout(escalation);
      options.signal?.removeEventListener("abort", abort);
      if (done) return;
      done = true;
      if (options.signal?.aborted) {
        reject(new Error("Export canceled"));
        return;
      }
      code === 0
        ? resolve(out)
        : reject(new Error(err || `${executable} exited ${code}`));
    });
  });
}
export function binary(name: string) {
  return (
    process.env[`NAMI_${name.toUpperCase()}`] ||
    (["darwin"].includes(process.platform) ? `/opt/homebrew/bin/${name}` : name)
  );
}
export class ProjectStore {
  root = "";
  directory = "";
  project: Project | null = null;
  past: Project[] = [];
  future: Project[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  onChange = () => {};
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const work = this.tail.then(fn);
    this.tail = work.catch(() => {});
    return work;
  }
  snapshot() {
    return this.project ? structuredClone(this.project) : null;
  }
  async setWorkspace(root: string) {
    return this.exclusive(async () => {
      this.root = await fs.realpath(root);
      this.directory = "";
      this.project = null;
      this.past = [];
      this.future = [];
      await fs.mkdir(path.join(root, ".nami-editor"), { recursive: true });
      await confined(this.root, path.join(root, ".nami-editor"));
      const config = path.join(root, ".nami-editor", "workspace.json");
      try {
        await fs.access(config);
      } catch {
        await atomic(config, {
          schemaVersion: 1,
          libraryFolders: [],
          projectsFolder: "NamiCut Projects",
        });
      }
      this.onChange();
      return this.list();
    });
  }
  async list() {
    if (!this.root) return [];
    const rows = [];
    for (const [id, relative] of Object.entries(
      await discoverLocations(this.root),
    )) {
      try {
        const dir = await confined(this.root, path.join(this.root, relative));
        const p = JSON.parse(
          await fs.readFile(
            await confined(dir, path.join(dir, "project.nami.json")),
            "utf8",
          ),
        );
        validate(p);
        if (p.id !== id)
          throw new Error("Project identity differs from its registry");
        const draft = await readDraft(dir);
        const delivery = await readDelivery(dir);
        const hasPreview =
          delivery.exports.some((r) => !r.kind || r.kind === "video") ||
          p.assets.some((a: Asset) => a.kind === "video" || a.kind === "image");
        rows.push({
          hasPreview,
          exportCount: delivery.exports.length,
          hasFinal: !!delivery.finalExportId,
          id,
          name: p.name,
          updatedAt: p.updatedAt,
          directory: dir,
          relative,
          scenes: p.scenes?.length || 0,
          takes: p.takes.length,
          sources: p.assets.length,
          stage: draft.stage,
        });
      } catch (e) {
        rows.push({
          id,
          name: path.basename(relative),
          updatedAt: "",
          directory: path.join(this.root, relative),
          relative,
          unavailable: String(e),
          stage: "Planning",
        });
      }
    }
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async directoryFor(id: string) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid project ID");
    const locations = await discoverLocations(this.root);
    if (!locations[id]) throw new Error("Project not found");
    return confined(this.root, path.join(this.root, locations[id]));
  }
  async create(name: string, parent?: string) {
    return this.exclusive(async () => {
      if (!this.root) throw new Error("Choose a workspace folder first");
      await fs.mkdir(path.join(this.root, "NamiCut Projects"), {
        recursive: true,
      });
      await confined(this.root, path.join(this.root, "NamiCut Projects"));
      if (parent) {
        const selected = await confined(this.root, parent);
        if (
          selected === path.join(this.root, ".nami-editor") ||
          selected.startsWith(
            path.join(this.root, ".nami-editor") + path.sep,
          ) ||
          (await this.list()).some(
            (p) =>
              selected === p.directory ||
              selected.startsWith(p.directory + path.sep),
          )
        )
          throw new Error(
            "Choose a content folder outside existing NamiCut projects and workspace metadata",
          );
      }
      const p = createProject(name);
      const slug =
        name
          .normalize("NFKD")
          .replace(/[^a-zA-Z0-9_-]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 60) || "video";
      const base = parent
        ? await confined(this.root, parent)
        : path.join(this.root, "NamiCut Projects");
      const d = path.join(
        base,
        parent ? "NamiCut Project" : `${slug}--${p.id.slice(0, 8)}`,
      );
      await fs.mkdir(d); // Never merge into an existing folder.
      await confined(this.root, d);
      await fs.mkdir(path.join(d, "media"), { recursive: true });
      await fs.mkdir(path.join(d, "motion"), { recursive: true });
      await fs.mkdir(path.join(d, "exports"), { recursive: true });
      await atomic(path.join(d, "project.nami.json"), p);
      await registerLocation(this.root, p.id, d);
      this.directory = d;
      this.project = p;
      this.past = [];
      this.future = [];
      this.onChange();
      return this.snapshot();
    });
  }
  async open(id: string) {
    return this.exclusive(async () => {
      if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid project ID");
      const d = await this.directoryFor(id);
      const p = JSON.parse(
        await fs.readFile(
          await confined(this.root, path.join(d, "project.nami.json")),
          "utf8",
        ),
      );
      const upgraded = upgradeProject(p);
      validate(upgraded);
      if (upgraded.id !== id)
        throw new Error("Project identity differs from its registry");
      for (const a of p.assets) {
        if(a.linked)continue;
        try {
          await confined(d, path.resolve(d, a.path));
        } catch (e: any) {
          if (e.code !== "ENOENT") throw e;
          const candidate = path.resolve(d, a.path);
          if (!candidate.startsWith(d + path.sep))
            throw new Error("Asset path is outside the project");
          // A missing file remains visible in Files; a symlinked parent must still be confined.
          let parent = path.dirname(candidate);
          while (parent !== d) {
            try {
              await confined(d, parent);
              break;
            } catch (err: any) {
              if (err.code !== "ENOENT") throw err;
              parent = path.dirname(parent);
            }
          }
        }
      }
      this.directory = d;
      this.project = upgraded;
      this.past = [];
      this.future = [];
      this.onChange();
      return this.snapshot();
    });
  }
  async commit(command: Command, revision: number, context?: { projectId: string; directory: string }) {
    return this.exclusive(async () => {
      if (!this.project) throw new Error("Open a project first");
      if (context && (this.project.id !== context.projectId || this.directory !== context.directory))
        throw new Error("Project changed during the operation. Reopen the intended project and retry.");
      const before = this.project;
      const next = apply(before, command, revision);
      await this.persist(next);
      this.past.push(before);
      if (this.past.length > 100) this.past.shift();
      this.future = [];
      this.project = next;
      this.onChange();
      return this.snapshot();
    });
  }
  async history(direction: "undo" | "redo", revision: number) {
    return this.exclusive(async () => {
      if (!this.project || this.project.revision !== revision)
        throw new Error("Project changed. Refresh before undoing.");
      const from = direction === "undo" ? this.past : this.future,
        to = direction === "undo" ? this.future : this.past;
      const old = from.at(-1);
      if (!old) return this.snapshot();
      const p = structuredClone(old);
      p.revision = this.project.revision + 1;
      p.updatedAt = new Date().toISOString();
      validate(p);
      await this.persist(p);
      from.pop();
      to.push(this.project);
      this.project = p;
      this.onChange();
      return this.snapshot();
    });
  }
  async persist(p: Project) {
    for (const m of p.motions) {
      const hash = createHash("sha256")
        .update(m.source + JSON.stringify(m.parameters))
        .digest("hex")
        .slice(0, 12);
      const dir = path.join(
        this.directory,
        "motion",
        m.id,
        `r${m.revision}-${hash}`,
      );
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "index.html"), m.source);
      await atomic(path.join(dir, "template.json"), {
        name: m.name,
        engine: m.engine,
        version: m.templateVersion || String(m.revision),
        durationSeconds: m.duration / 1000000,
        parameters: m.parameters,
        entry: "index.html",
      });
    }
    await atomic(path.join(this.directory, "project.nami.json"), p);
  }
  async importFiles(
    files: string[],
    revision: number,
    options: {
      takeId?: string;
      insert?: boolean;
      sceneId?: string;
      offsets?: Record<string, number>;
      durations?: Record<string, number>;
      trusted?: boolean;
      mode?: "copy" | "linked";
    } = {},
  ) {
    const d = this.directory,
      id = this.project?.id;
    if (!id) throw new Error("Open a project first");
    if(this.project?.revision!==revision)throw new Error("Project changed. Read state before importing");
    const assets: Asset[] = [];
    for (let file of files) {
      if (!options.trusted) file = await approvedFile(await assetRoots(this.root), file);
      const stat = await fs.stat(file);
      if (!stat.isFile()) throw new Error("Choose a media file");
      const probe = JSON.parse(
        await run(binary("ffprobe"), [
          "-v",
          "error",
          "-show_format",
          "-show_streams",
          "-of",
          "json",
          file,
        ]),
      );
      const video = probe.streams.find((s: any) => s.codec_type === "video");
      const audio = probe.streams.some((s: any) => s.codec_type === "audio");
      const image = /\.(png|jpe?g|webp)$/i.test(file);
      if (!video && !audio) throw new Error("No video or audio stream found");
      const assetId = uid();
      const name = path.basename(file);
      const real = await fs.realpath(file);
      const link=options.mode==="linked" ? await linkedReference(real,await assetRoots(this.root)) : undefined;
      const relative = link ? path.join("linked",assetId+path.extname(file)) : real.startsWith(d + path.sep)
        ? path.relative(d, real)
        : path.join("media", assetId + path.extname(file).toLowerCase());
      if (!link && !real.startsWith(d + path.sep))
        await fs.copyFile(file, path.join(d, relative));
      assets.push({
        id: assetId,
        ...(link ? {linked:link} : {}),
        name,
        path: relative,
        ...(real.startsWith(d + path.sep) ? {} : { originalPath: real }),
        kind: image ? "image" : video ? "video" : "audio",
        duration: image
          ? ticks(5)
          : (options.durations?.[name] ??
            ticks(Number(probe.format.duration || video?.duration || 0))),
        width: video?.width,
        height: video?.height,
        hasAudio: audio,
        takeId: options.takeId,
        offset: options.offsets?.[name] || 0,
      });
    }
    if (this.project?.id !== id)
      throw new Error(
        "Project changed during import. Copied files were retained.",
      );
    return this.commit(
      {
        type: "import",
        insert: options.insert,
        assets,
        takeId: options.takeId,
        sceneId: options.sceneId,
      },
      revision,
      {projectId:id,directory:d},
    );
  }
  async assetPath(id: string) {
    const a = this.project?.assets.find((a) => a.id === id) || (this.project ? compositionAudio(this.project).assets.find(a=>a.id===id) : undefined);
    if (!a) throw new Error("Asset not found");
    return resolveAssetFile(this.directory,a,await assetRoots(this.root));
  }
}
