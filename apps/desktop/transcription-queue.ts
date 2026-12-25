import { operationScope } from "../../packages/project-core/operation-scope";
import { ticks, uid, type Project, type Take } from "../../packages/project-core/index";
import { alignExistingWords, type AlignedWord } from "../../packages/project-core/word-alignment";
import { noSpeech, speechFailure } from "../../packages/project-core/speech-policy";
import { audioLineage, transcriptBindings, type SpeechAnalysis } from "../../packages/project-core/speech";
import type { ProjectStore } from "../../packages/project-core/store";

export type TranscribedWord = AlignedWord;

export type TranscriptionJobState = {
  projectId: string;
  assetId: string;
  name: string;
  message: string;
  percent: number;
};

export type TranscriptionQueueSnapshot = {
  active: TranscriptionJobState | null;
  queued: { projectId: string; assetId: string; name: string }[];
  errors: Record<string, string>;
  /** One app-wide line when the speech tools themselves fail. */
  problem?: string;
};

export type QueueDeps = {
  speechState?: (projectId: string) => Promise<{ excluded: string[] }>;
  viewFor: (projectId: string) => Promise<ProjectStore>;
  toolsReady?: () => Promise<boolean>;
  resolveModel: (preferred: string | undefined, strict: boolean) => Promise<string | null>;
  transcribe: (
    file: string,
    modelId: string,
    cacheDir: string,
    notify: (message: string) => void,
    options: { signal: AbortSignal; force: boolean; language?: string },
  ) => Promise<{ words: TranscribedWord[]; analysis?: SpeechAnalysis }>;
  blocked?: () => boolean;
  deferCommit?: (projectId:string) => boolean;
  cancelCurrent?: () => void;
  emit: (event: unknown) => void;
  /** Called after a commit succeeds so open windows refresh immediately. */
  onCommit?: (projectId: string) => void;
};

type Subscriber = { owner: string | null; check?: () => void };
type QueueItem = {
  subscribers: Subscriber[];
  projectId: string;
  assetId: string;
  name: string;
  modelId?: string;
  strict: boolean;
  language?: string;
  force: boolean;
  source: string;
  originalWords: string;
  repair: boolean;
};

// The queue shares decoding, but each subscriber keeps its own live approval.
function assertSubscriber(item: QueueItem) {
  item.subscribers = item.subscribers.filter(({ check }) => {
    try { check?.(); return true; } catch { return false; }
  });
  if (!item.subscribers.length) throw Error("Transcription cancelled");
}

function sourceKey(p: Project, assetId: string) {
  const a = p.assets.find(v=>v.id===assetId);
  return JSON.stringify([a?.path,a?.linked,a?.duration,a?.hasAudio]);
}
function wordKey(p: Project, assetId: string) {
  return JSON.stringify(p.transcript.filter(w=>w.assetId===assetId));
}

const percentOf = (message: string) => {
  const m = /(\d+)%/.exec(message);
  return m ? Math.max(0, Math.min(100, Number(m[1]))) : undefined;
};

/** Pick the speech-bearing asset(s) to auto-transcribe for a recorded take: mic first, then camera, then screen. */
export function takeSpeechAssets(project: Pick<Project, "assets">, take: Take | undefined): string[] {
  if (!take) return [];
  const hasAudio = (id: string | undefined) =>
    !!id && project.assets.some((a) => a.id === id && a.hasAudio);
  const byRole = (role: string) =>
    take.capture?.sources.find((s) => s.role === role && hasAudio(s.assetId))?.assetId;
  const pick =
    byRole("microphone") ||
    byRole("camera") ||
    byRole("screen") ||
    take.assetIds.find((id) => hasAudio(id));
  return pick ? [pick] : [];
}

/** Pick newly imported camera-track speech clips eligible for auto-transcription (never music/SFX or B-roll overlays). */
export function cameraImportSpeechAssets(
  project: Pick<Project, "assets" | "clips" | "transcript">,
  newAssetIds: readonly string[],
): string[] {
  const added = new Set(newAssetIds);
  const transcribed = new Set(project.transcript.map((w) => w.assetId));
  return project.assets
    .filter(
      (a) =>
        added.has(a.id) &&
        a.kind === "video" &&
        a.hasAudio &&
        !transcribed.has(a.id) &&
        project.clips.some((c) => c.assetId === a.id && c.trackId === "camera"),
    )
    .map((a) => a.id);
}

/**
 * Sequential non-blocking background transcription queue.
 * Runs one asset at a time without setting `view.busy`, committing finished words against
 * the latest project revision so the user can keep cutting and scrubbing uninterrupted.
 */
export class TranscriptionQueue {
  private queue: QueueItem[] = [];
  private active: (QueueItem & { message: string; percent: number; aborted: boolean }) | null = null;
  private errors = new Map<string, { text: string; owners: Set<string | null> }>();
  private recordError(item: QueueItem, text: string) {
    this.errors.set(this.errKey(item.projectId, item.assetId), { text, owners: new Set(item.subscribers.map(s => s.owner)) });
  }
  /** Set while the speech tools are broken; jobs stopped by it are kept in `held`. */
  private problem?: string;
  private held = new Set<string>();
  private pumping = false;
  private controller?: AbortController;
  restoreErrors(projectId: string, errors: Record<string,string>) {
    for (const [id, message] of Object.entries(errors)) {
      if (typeof message !== "string") continue;
      const failure = speechFailure(new Error(message));
      if (!failure.app) this.errors.set(this.errKey(projectId,id), { text: failure.text, owners: new Set([null]) });
    }
  }

  constructor(private readonly deps: QueueDeps) {}

  private errKey(projectId: string, assetId: string) {
    return `${projectId}:${assetId}`;
  }

  // The desktop sees all jobs. Only desktop requests (null) can resume after a restart.
  status(projectId?: string, owner?: string | null): TranscriptionQueueSnapshot {
    const visible = (item: QueueItem) => (!projectId || item.projectId === projectId) &&
      (owner === undefined || item.subscribers.some(s => s.owner === owner));
    const errors: Record<string, string> = {};
    for (const [k, v] of this.errors.entries()) {
      const idx = k.indexOf(":");
      const pid = k.slice(0, idx);
      const aid = k.slice(idx + 1);
      if ((!projectId || pid === projectId) && (owner === undefined || v.owners.has(owner))) errors[aid] = v.text;
    }
    const active =
      this.active && visible(this.active)
        ? {
            projectId: this.active.projectId,
            assetId: this.active.assetId,
            name: this.active.name,
            message: this.active.message,
            percent: this.active.percent,
          }
        : null;
    const queued = this.queue
      .filter(visible)
      .map(({ projectId: pid, assetId, name }) => ({ projectId: pid, assetId, name }));
    return { active, queued, errors, ...(this.problem ? { problem: this.problem } : {}) };
  }

  private listeners = new Set<() => void>();

  /** The film card joins the editor job, including a simultaneous first placement. */
  async waitFor(projectId: string, assetId: string, notify: (message: string) => void) {
    return new Promise<void>((resolve,reject)=>{
      const check = () => {
        const {active,queued,errors} = this.status(projectId);
        if (active?.assetId === assetId) return notify(active.message);
        if (queued.some(item => item.assetId === assetId)) return;
        this.listeners.delete(check);
        if (errors[assetId]) reject(Error(errors[assetId]));
        else if (this.problem && this.held.has(this.errKey(projectId, assetId))) reject(Error(this.problem));
        else resolve();
      };
      this.listeners.add(check);
      check();
    });
  }

  private broadcast(projectId?: string) {
    for (const check of this.listeners) check();
    this.deps.emit({
      type: "transcriptionQueue",
      projectId,
      queue: this.status(projectId),
    });
  }

  async enqueue(
    projectId: string,
    assetIds: readonly string[],
    opts: { owner?: string; modelId?: string; onlyMissing?: boolean; auto?: boolean; language?: string; repair?: boolean } = {},
  ): Promise<{ queued: number; skipped?: "no-model"; snapshot: TranscriptionQueueSnapshot }> {
    const view = await this.deps.viewFor(projectId);
    const project = view.project;
    if (!project) throw new Error("Open a project first");

    const subscriber = { owner: opts.owner ?? null, check: operationScope.getStore()?.check };
    subscriber.check?.();
    const state = await this.deps.speechState?.(projectId);
    const ambiguous = new Set<string>();
    const bindings = transcriptBindings(project, ambiguous);
    const transcribed = new Set(project.transcript.map(w => w.assetId));
    const excluded = (id: string) => audioLineage(project,id,true).some(parent => state?.excluded.includes(parent));
    const allowed = () => {
      const ids = new Set<string>();
      for (const id of assetIds) {
        if (!id) continue;
        const source = bindings.get(id) ?? id;
        if (excluded(id) || excluded(source)) {
          if (opts.auto) continue;
          throw Error("This source is excluded from transcription in the editor");
        }
        if (ambiguous.has(id)) {
          if (opts.auto) continue;
          throw Error("Multiple cleaned copies have different transcripts. Choose a specific voice.");
        }
        ids.add(source);
      }
      return ids;
    };
    const unique = [...allowed()];
    const eligible = unique
      .map((id) => project.assets.find((a) => a.id === id))
      .filter((a): a is NonNullable<typeof a> => !!a && !!a.hasAudio)
      .filter((a) => (!opts.onlyMissing || (!transcribed.has(a.id) && !noSpeech(a))));

    if (!eligible.length || (opts.auto && this.problem)) {
      return { queued: 0, snapshot: this.status(projectId, opts.owner) };
    }

    const strict = !!opts.modelId && opts.modelId !== "auto";
    const model = await this.deps.resolveModel(opts.modelId, strict);
    if (!model) {
      if (opts.auto) {
        return { queued: 0, skipped: "no-model", snapshot: this.status(projectId, opts.owner) };
      }
      throw new Error("Download a local transcription model first");
    }

    if (this.deps.toolsReady && !(await this.deps.toolsReady())) {
      if (opts.auto) return { queued: 0, snapshot: this.status(projectId, opts.owner) };
      throw new Error("Local speech tools missing. Repair the installation or import timed text.");
    }
    subscriber.check?.();
    // The user can skip a source while the model is being resolved.
    const stillAllowed = allowed();
    let added = 0;
    if (this.problem) {
      this.problem = undefined;
      this.held.clear();
      this.broadcast(projectId);
    }
    for (const asset of eligible) {
      if (!stillAllowed.has(asset.id)) continue;
      this.errors.delete(this.errKey(projectId, asset.id));
      const existing = this.active?.projectId === projectId && this.active.assetId === asset.id
        ? this.active : this.queue.find(q => q.projectId === projectId && q.assetId === asset.id);
      if (existing && !("aborted" in existing && existing.aborted)) {
        existing.subscribers.push(subscriber);
        continue;
      }
      const item: QueueItem = {
        subscribers: [subscriber],
        projectId,
        assetId: asset.id,
        name: asset.name,
        modelId: model,
        strict,
        force: !opts.onlyMissing,
        language: opts.language,
        source: sourceKey(project,asset.id),
        originalWords: wordKey(project,asset.id),
        repair: !!opts.repair,
      };
      if (opts.auto) this.queue.push(item);
      else this.queue.splice(added,0,item);
      added++;
    }

    // Do not run later jobs under the first caller's AsyncLocalStorage context.
    this.broadcast(projectId);
    if (added > 0) operationScope.exit(() => void this.pump());
    return { queued: added, snapshot: this.status(projectId, opts.owner) };
  }

  detach(owner: string, projectId?: string) {
    const affected = new Set<string>();
    const keep = (item: QueueItem) => {
      if (projectId && item.projectId !== projectId) return true;
      if (!item.subscribers.some(s => s.owner === owner)) return true;
      affected.add(item.projectId);
      item.subscribers = item.subscribers.filter(s => s.owner !== owner);
      return item.subscribers.length > 0;
    };
    this.queue = this.queue.filter(keep);
    if (this.active && !keep(this.active)) {
      this.active.aborted = true;
      this.controller?.abort();
      this.deps.cancelCurrent?.();
    }
    for (const [key, error] of this.errors) {
      if ((!projectId || key.startsWith(projectId + ":")) && error.owners.delete(owner) && !error.owners.size) this.errors.delete(key);
    }
    for (const id of affected) this.broadcast(id);
  }

  cancel(projectId?: string, assetId?: string) {
    const matches = (item: { projectId: string; assetId: string }) =>
      (!projectId || item.projectId === projectId) &&
      (!assetId || item.assetId === assetId);
    const cancelled = [...this.queue, ...(this.active ? [this.active] : [])].filter(matches);
    for (const item of cancelled) this.recordError(item, "Cancelled");
    this.queue = this.queue.filter((item) => !matches(item));
    if (this.active && matches(this.active)) {
      this.active.aborted = true;
      this.controller?.abort();
      this.deps.cancelCurrent?.();
    }
    this.broadcast(projectId);
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length > 0) {
        const next = this.queue.shift()!;
        const current = { ...next, message: "Preparing audio…", percent: 0, aborted: false };
        this.active = current;
        const controller = this.controller = new AbortController();
        this.broadcast(current.projectId);
        try {
          while (!current.aborted && this.deps.blocked?.()) {
            current.message = "Waiting for recording, playback or download";
            this.broadcast(current.projectId);
            await new Promise(r=>setTimeout(r,500));
          }
          if (current.aborted) continue;
          const check = () => {
            if (current.aborted) throw Error("Transcription cancelled");
            assertSubscriber(current);
          };
          check();
          const view = await this.deps.viewFor(current.projectId);
          if (!view.project || view.project.id !== current.projectId) {
            throw new Error("Project is no longer open");
          }
          const model = current.modelId;
          if (sourceKey(view.project,current.assetId) !== current.source ||
              wordKey(view.project,current.assetId) !== current.originalWords)
            throw Error("The audio or transcript changed. Your edits were kept.");
          if (!model) throw new Error("Download a local transcription model first");
          const file = await view.assetPath(current.assetId);
          let lastEmit = 0;
          const entries = await this.deps.transcribe(
            file,
            model,
            `${view.directory}/.cache`,
            (message) => {
              if (current.aborted) return;
              current.message = message;
              const pct = percentOf(message);
              if (pct !== undefined) current.percent = pct;
              const now = Date.now();
              if (now - lastEmit > 180 || pct === 100) {
                lastEmit = now;
                this.broadcast(current.projectId);
              }
            },
            { signal:controller.signal, force:current.force, language:current.language },
          );
          if (current.aborted) continue;
          // A transcript landing mid-take would invalidate the revision held
          // for importing the saved recording. Yield until that import finishes.
          while (!current.aborted && this.deps.deferCommit?.(current.projectId)) {
            current.message = "Waiting for recording to finish";
            this.broadcast(current.projectId);
            await new Promise(r=>setTimeout(r,300));
          }
          if (current.aborted) continue;
          if (!entries.words.length && current.originalWords !== "[]")
            throw Error("No words recognized. Your previous transcript was kept.");
          const existing = view.project.transcript.filter(w=>w.assetId===current.assetId);
          if (current.repair && (!entries.analysis || !existing.length))
            throw Error("No words to align. Your previous transcript was kept.");
          const words = current.repair
            ? alignExistingWords(existing,entries.words.map(w=>({...w,start:ticks(w.start),end:ticks(w.end)})),entries.analysis!)
            : entries.words.map((w) => ({
            id: uid(),
            assetId: current.assetId,
            text: w.text,
            start: ticks(w.start),
            end: ticks(w.end),
            timingUncertain: w.timingUncertain,
          }));
          // Commit against the latest project revision so edits made while transcribing are preserved.
          for (let attempt = 0; ; attempt++) {
            if (current.aborted) break;
            if (!view.project || view.project.id !== current.projectId) break;
            if (sourceKey(view.project,current.assetId) !== current.source ||
                wordKey(view.project,current.assetId) !== current.originalWords)
              throw Error("The audio or transcript changed. Your edits were kept.");
            try {
              check();
              const revision = view.project.revision;
              await operationScope.run({ check }, () => view.commit(
                {
                  type: "transcript",
                  assetId: current.assetId,
                  analysis: entries.analysis,
                  words,
                },
                revision,
              ));
              this.deps.onCommit?.(current.projectId);
              break;
            } catch (err) {
              if (attempt >= 5 || !/Project changed/.test(String(err))) throw err;
            }
          }
          if (!current.aborted) this.errors.delete(this.errKey(current.projectId, current.assetId));
        } catch (err) {
          if (!current.aborted && !/cancelled/i.test(String(err))) {
            console.warn("Transcription failed:", current.name, err);
            const failure = speechFailure(err);
            if (failure.app) {
              // Every other job would fail the same way: stop them and say it once.
              this.problem = failure.text;
              for (const item of [current, ...this.queue]) this.held.add(this.errKey(item.projectId, item.assetId));
              const stopped = new Set(this.queue.map((item) => item.projectId));
              this.queue = [];
              for (const id of stopped) if (id !== current.projectId) this.broadcast(id);
            } else this.recordError(current, failure.text);
          }
        } finally {
          const finishedProjectId = current.projectId;
          this.controller = undefined;
          this.active = null;
          this.broadcast(finishedProjectId);
        }
      }
    } finally {
      this.pumping = false;
    }
  }
}
