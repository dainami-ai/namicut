import { ticks, uid, type Project, type Take } from "../../packages/project-core/index";
import type { SpeechAnalysis } from "../../packages/project-core/speech";
import type { ProjectStore } from "../../packages/project-core/store";

export type TranscribedWord = {
  text: string;
  start: number;
  end: number;
  timingUncertain?: boolean;
};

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
};

export type QueueDeps = {
  viewFor: (projectId: string) => Promise<ProjectStore>;
  resolveModel: (preferred: string | undefined, strict: boolean) => Promise<string | null>;
  transcribe: (
    file: string,
    modelId: string,
    cacheDir: string,
    notify: (message: string) => void,
  ) => Promise<{ words: TranscribedWord[]; analysis?: SpeechAnalysis }>;
  cancelCurrent: () => void;
  emit: (event: unknown) => void;
  /** Called after a commit succeeds so open windows refresh immediately. */
  onCommit?: (projectId: string) => void;
};

type QueueItem = {
  projectId: string;
  assetId: string;
  name: string;
  modelId?: string;
  strict: boolean;
};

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
  private errors = new Map<string, string>();
  private pumping = false;

  constructor(private readonly deps: QueueDeps) {}

  private errKey(projectId: string, assetId: string) {
    return `${projectId}:${assetId}`;
  }

  status(projectId?: string): TranscriptionQueueSnapshot {
    const errors: Record<string, string> = {};
    for (const [k, v] of this.errors.entries()) {
      const idx = k.indexOf(":");
      const pid = k.slice(0, idx);
      const aid = k.slice(idx + 1);
      if (!projectId || pid === projectId) errors[aid] = v;
    }
    const active =
      this.active && (!projectId || this.active.projectId === projectId)
        ? {
            projectId: this.active.projectId,
            assetId: this.active.assetId,
            name: this.active.name,
            message: this.active.message,
            percent: this.active.percent,
          }
        : null;
    const queued = this.queue
      .filter((item) => !projectId || item.projectId === projectId)
      .map(({ projectId: pid, assetId, name }) => ({ projectId: pid, assetId, name }));
    return { active, queued, errors };
  }

  private broadcast(projectId?: string) {
    this.deps.emit({
      type: "transcriptionQueue",
      projectId,
      queue: this.status(projectId),
    });
  }

  async enqueue(
    projectId: string,
    assetIds: readonly string[],
    opts: { modelId?: string; onlyMissing?: boolean; auto?: boolean } = {},
  ): Promise<{ queued: number; skipped?: "no-model"; snapshot: TranscriptionQueueSnapshot }> {
    const view = await this.deps.viewFor(projectId);
    const project = view.project;
    if (!project) throw new Error("Open a project first");

    const unique = [...new Set(assetIds.filter(Boolean))];
    const transcribed = new Set(project.transcript.map((w) => w.assetId));
    const eligible = unique
      .map((id) => project.assets.find((a) => a.id === id))
      .filter((a): a is NonNullable<typeof a> => !!a && !!a.hasAudio)
      .filter((a) => (!opts.onlyMissing ? true : !transcribed.has(a.id)));

    if (!eligible.length) {
      return { queued: 0, snapshot: this.status(projectId) };
    }

    const strict = !opts.auto && !!opts.modelId;
    const model = await this.deps.resolveModel(opts.modelId, strict);
    if (!model) {
      if (opts.auto) {
        return { queued: 0, skipped: "no-model", snapshot: this.status(projectId) };
      }
      throw new Error("Download a local transcription model first");
    }

    let added = 0;
    for (const asset of eligible) {
      this.errors.delete(this.errKey(projectId, asset.id));
      const alreadyActive =
        this.active?.projectId === projectId && this.active?.assetId === asset.id;
      const alreadyQueued = this.queue.some(
        (q) => q.projectId === projectId && q.assetId === asset.id,
      );
      if (alreadyActive || alreadyQueued) continue;
      this.queue.push({
        projectId,
        assetId: asset.id,
        name: asset.name,
        modelId: model,
        strict,
      });
      added++;
    }

    if (added > 0) {
      this.broadcast(projectId);
      void this.pump();
    }
    return { queued: added, snapshot: this.status(projectId) };
  }

  cancel(projectId?: string, assetId?: string) {
    const matches = (item: { projectId: string; assetId: string }) =>
      (!projectId || item.projectId === projectId) &&
      (!assetId || item.assetId === assetId);
    this.queue = this.queue.filter((item) => !matches(item));
    if (this.active && matches(this.active)) {
      this.active.aborted = true;
      this.deps.cancelCurrent();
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
        this.broadcast(current.projectId);
        try {
          const view = await this.deps.viewFor(current.projectId);
          if (!view.project || view.project.id !== current.projectId) {
            throw new Error("Project is no longer open");
          }
          const model =
            (await this.deps.resolveModel(current.modelId, current.strict)) ||
            (await this.deps.resolveModel(undefined, false));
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
          );
          if (current.aborted) continue;
          const words = entries.words.map((w) => ({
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
            if (!view.project.assets.some((a) => a.id === current.assetId)) break;
            try {
              await view.commit(
                {
                  type: "transcript",
                  assetId: current.assetId,
                  analysis: entries.analysis,
                  words,
                },
                view.project.revision,
              );
              this.deps.onCommit?.(current.projectId);
              break;
            } catch (err) {
              if (attempt >= 5 || !/Project changed/.test(String(err))) throw err;
            }
          }
          this.errors.delete(this.errKey(current.projectId, current.assetId));
        } catch (err) {
          if (!current.aborted && !/cancelled/i.test(String(err))) {
            const msg = (err instanceof Error ? err.message : String(err)).replace(/^Error:\s*/, "");
            this.errors.set(this.errKey(current.projectId, current.assetId), msg);
          }
        } finally {
          const finishedProjectId = current.projectId;
          this.active = null;
          this.broadcast(finishedProjectId);
        }
      }
    } finally {
      this.pumping = false;
    }
  }
}
