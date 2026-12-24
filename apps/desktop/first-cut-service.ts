import path from "node:path";
import { transcriptBindings } from "../../packages/project-core/speech";
import { noSpeech, speechSources } from "../../packages/project-core/speech-policy";
import type { TranscriptionQueue } from "./transcription-queue";
import {
  duration,
  type Asset,
  type BatchableCommand,
  type Project,
} from "../../packages/project-core/index";
import { readMaterials } from "../../packages/project-core/materials";
import { type Block, type PageOp } from "../../packages/project-core/page";
import { readPage, editPage } from "../../packages/project-core/project-home";
import {
  FIRST_CUT_REPORT_HEADING,
  formatClock,
  formatFirstCutReportBlocks,
  planFirstCut,
  type FirstCutOptions,
  type FirstCutPlan,
} from "../../packages/project-core/first-cut";
import type { ChangeMeta, ProjectStore } from "../../packages/project-core/store";
import { loadOrBuildAudioEnvelope } from "./first-cut-audio";

export type FirstCutArgs = {
  action?: "prepare" | "status" | "plan" | "apply";
  assetId?: string;
  options?: FirstCutOptions;
  writeReport?: boolean;
};

type Deps = {
  /** Offline comparison only. Never inferred from Library selection. */
  compareLibraryPolicy?: boolean;
  ffmpeg: string;
  speech?: {
    queue: Pick<TranscriptionQueue, "status" | "enqueue">;
    preferences: () => Promise<{ model: string; language: string }>;
  };
  emit: (event: unknown) => void;
};

/** Resolve which audio-bearing asset the first cut targets (explicit, Page film, or primary timeline audio). */
async function resolveTargetAsset(store: ProjectStore, explicitId?: string, compareLibraryPolicy = false): Promise<Asset> {
  const p = store.project!;
  if (explicitId) {
    const found = p.assets.find((a) => a.id === explicitId);
    if (!found) throw new Error("That file isn't in this project. Use an assetId from editor_state.");
    return found;
  }
  const m = await readMaterials(store.directory);
  if (m.film) {
    const filmAsset = p.assets.find((a) => a.id === m.film!.assetId);
    if (filmAsset) {
      if (!compareLibraryPolicy && filmAsset.hasAudio) return filmAsset;
      const take = p.takes.find((t) => t.assetIds.includes(filmAsset.id));
      if (!compareLibraryPolicy) {
        const linked = take?.assetIds.map(id => p.assets.find(a => a.id === id))
          .find(a => a?.hasAudio && (a.kind === "audio" || p.clips.some(c => c.assetId === a.id && c.trackId === "microphone")));
        return linked ?? filmAsset;
      }
      const micId = take?.capture?.sources.find(s => s.role === "microphone")?.assetId;
      const mic = p.assets.find(a => a.hasAudio && (a.id === micId ||
        (take?.assetIds.includes(a.id) && p.clips.some(c => c.assetId === a.id && c.trackId === "microphone"))));
      if (mic) return mic;
      if (filmAsset.hasAudio) return filmAsset;
      return p.assets.find(a => take?.assetIds.includes(a.id) && a.kind === "audio" && a.hasAudio) ?? filmAsset;
    }
  }
  if (!compareLibraryPolicy) {
    const placed = new Set(p.clips.map(c => c.assetId));
    const audio = p.assets.filter(a => a.hasAudio && placed.has(a.id));
    const source = audio.find(a => p.transcript.some(w => w.assetId === a.id)) ?? audio[0];
    if (source) return source;
    throw new Error("Add a filmed video with speech or select its voice track for First Cut.");
  }
  const candidates = speechSources(p);
  const target = candidates.find(id => p.transcript.some(w => w.assetId === id)) ?? candidates[0];
  const asset = p.assets.find(a => a.id === target);
  if (asset) return asset;
  throw new Error("Add a filmed video with speech or select its voice track for First Cut.");
}

// Match the transcription queue. The voice clip still supplies the measured audio and timeline ranges.
function transcriptSource(project: Project, id: string) {
  const ambiguous = new Set<string>();
  const source = transcriptBindings(project, ambiguous).get(id) ?? id;
  if (ambiguous.has(id)) throw Error("Multiple cleaned copies have different transcripts. Choose a specific voice.");
  return source;
}

/** Collect intentional demo-playback ranges (system-audio track or other active non-target audio clips) in target source microseconds. */
function collectProtectedRanges(project: Project, targetAssetId: string): { startUs: number; endUs: number }[] {
  const targetClips = project.clips
    .filter((c) => c.assetId === targetAssetId)
    .sort((a, b) => a.start - b.start);
  if (!targetClips.length) return [];
  const mutedTracks = new Set(project.tracks.filter((t) => t.muted).map((t) => t.id));
  const systemRangesTimeline: { start: number; end: number }[] = [];

  for (const clip of project.clips) {
    if (!clip.assetId || clip.assetId === targetAssetId) continue;
    if (clip.muted || clip.volume === 0 || mutedTracks.has(clip.trackId)) continue;
    const asset = project.assets.find((a) => a.id === clip.assetId);
    if (!asset?.hasAudio) continue;
    const isSystemTrack = clip.trackId === "system-audio" || /system/i.test(project.tracks.find((t) => t.id === clip.trackId)?.name || "");
    if (!isSystemTrack && !asset.speech?.activity?.length) continue;
    const rate = clip.speed ?? 1;
    if (asset.speech?.activity?.length) {
      for (const act of asset.speech.activity) {
        const s = clip.start + Math.round((Math.max(clip.in, act.start) - clip.in) / rate);
        const e = clip.start + Math.round((Math.min(clip.in + clip.duration * rate, act.end) - clip.in) / rate);
        if (e > s) systemRangesTimeline.push({ start: s, end: e });
      }
    } else {
      systemRangesTimeline.push({ start: clip.start, end: clip.start + clip.duration });
    }
  }

  // Map timeline protected ranges into target asset source microseconds.
  const out: { startUs: number; endUs: number }[] = [];
  for (const r of systemRangesTimeline) {
    for (const tc of targetClips) {
      const a = Math.max(tc.start, r.start);
      const b = Math.min(tc.start + tc.duration, r.end);
      if (b <= a) continue;
      const rate = tc.speed ?? 1;
      out.push({
        startUs: tc.in + Math.round((a - tc.start) * rate),
        endUs: tc.in + Math.round((b - tc.start) * rate),
      });
    }
  }
  return out;
}

/** Map a source-time range [startUs, endUs] of targetAssetId onto current live timeline ranges. */
function mapSourceRangeToTimeline(
  project: Project,
  targetAssetId: string,
  startUs: number,
  endUs: number,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const c of project.clips) {
    if (c.assetId !== targetAssetId) continue;
    const rate = c.speed ?? 1;
    const cSrcStart = c.in;
    const cSrcEnd = c.in + Math.round(c.duration * rate);
    const a = Math.max(cSrcStart, startUs);
    const b = Math.min(cSrcEnd, endUs);
    if (b <= a) continue;
    const tlStart = c.start + Math.round((a - cSrcStart) / rate);
    const tlEnd = c.start + Math.round((b - cSrcStart) / rate);
    if (tlEnd > tlStart) out.push({ start: tlStart, end: tlEnd });
  }
  return out;
}

/** Find existing First cut report block IDs on the Page so re-running replaces only the report, never user script. */
function existingReportBlockIds(blocks: Block[]): string[] {
  const start = blocks.findIndex(
    (b) => b.type === "heading" && (b.text || "").trim() === FIRST_CUT_REPORT_HEADING,
  );
  if (start < 0) return [];
  const ids = [blocks[start].id];
  for (let i = start + 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.type === "heading" && (b.level ?? 2) <= 2) break;
    ids.push(b.id);
  }
  return ids;
}

/** First-cut planning and reversible section-by-section application service. */
export class FirstCutService {
  constructor(private readonly d: Deps) {}

  /** Keep transcription separate from read-only planning. Never hold a project lock while the queue commits. */
  async prepare(store: ProjectStore, args: FirstCutArgs, owner?: string) {
    const project = store.project;
    if (!project) throw new Error("Open a project first");
    const asset = await resolveTargetAsset(store, args.assetId, this.d.compareLibraryPolicy);
    const speech = this.d.speech;
    const info = { assetId: asset.id, assetName: asset.name, projectId: project.id };
    if (!asset.hasAudio) throw new Error("This film has no audio. Choose the recording with speech.");
    const check = () => {
      if (store.project?.id !== project.id) throw new Error("Project changed. Restart First Cut.");
      const source = transcriptSource(store.project, asset.id);
      const status = speech?.queue.status(project.id, owner);
      const active = status?.active?.assetId === source ? status.active : null;
      if (active || status?.queued.some(j => j.assetId === source))
        return { ...info, status: "transcribing", percent: active?.percent ?? 0, message: active?.message ?? "Queued" };
      if (store.project.transcript.some(w => w.assetId === source))
        return { ...info, status: "ready", revision: store.project.revision };
      if (noSpeech(store.project.assets.find(a => a.id === source) ?? asset)) throw new Error("No speech detected. Choose another source or check the Transcript panel.");
      if (args.action === "status")
        throw new Error(status?.errors[source] || status?.problem || "No transcript produced. Check the Transcript panel before retrying.");
    };
    const current = check();
    if (current) return current;
    if (!speech) throw new Error("Local transcription unavailable. Open the Transcript panel.");
    const prefs = await speech.preferences();
    await speech.queue.enqueue(project.id, [asset.id], {
      owner, onlyMissing: true, modelId: prefs.model, language: prefs.language,
    });
    return check() ?? { ...info, status: "transcribing", percent: 0, message: "Checking transcript" };
  }

  private async buildPlan(store: ProjectStore, args: FirstCutArgs): Promise<{ asset: Asset; plan: FirstCutPlan }> {
    const p = store.project!;
    const asset = await resolveTargetAsset(store, args.assetId, this.d.compareLibraryPolicy);
    const source = transcriptSource(p, asset.id);
    const words = p.transcript.filter((w) => w.assetId === source);
    if (!words.length) {
      throw new Error(`No transcript for ${asset.name}. Run editor_first_cut with action "prepare" before planning.`);
    }
    const assetFile = await store.assetPath(asset.id);
    const cacheDir = path.join(store.directory, ".cache", "first-cut");
    const envelope = await loadOrBuildAudioEnvelope(this.d.ffmpeg, assetFile, cacheDir, asset.id);
    const protectedRanges = collectProtectedRanges(p, asset.id);
    const page = await readPage(store.directory);
    const plan = planFirstCut({
      words,
      durationUs: asset.duration,
      envelope,
      protectedRanges,
      pageBlocks: page.blocks,
      options: args.options,
      compareLibraryPolicy: this.d.compareLibraryPolicy,
    });
    if (store.project?.id !== p.id || store.project.revision !== p.revision)
      throw new Error("Project changed while measuring audio. Plan First Cut again.");
    return { asset, plan };
  }

  async plan(store: ProjectStore, args: FirstCutArgs = {}) {
    const { asset, plan } = await this.buildPlan(store, args);
    return {
      action: "plan" as const,
      assetId: asset.id,
      assetName: asset.name,
      revision: store.project!.revision,
      beforeClock: formatClock(plan.beforeDurationUs),
      afterClock: formatClock(plan.afterDurationUs),
      removedClock: formatClock(plan.removedDurationUs),
      ...plan,
      reviewNote:
        plan.gluedCount > 0
          ? `${plan.gluedCount} glued boundary(s) found — adjust keeps or overrides before applying.`
          : "Ready to apply. Review softBoundaries and judgementCalls, then call editor_first_cut with action:\"apply\".",
    };
  }

  async apply(store: ProjectStore, args: FirstCutArgs, expectedRevision: number, meta: ChangeMeta) {
    if (!store.project) throw new Error("Open a project first");
    if (store.project.revision !== expectedRevision) {
      throw new Error(
        `Project changed: expected revision ${expectedRevision}, current ${store.project.revision}. Read it again before editing.`,
      );
    }

    const beforeTimelineUs = duration(store.project);
    const { asset, plan } = await this.buildPlan(store, args);
    if (plan.gluedCount > 0) {
      throw new Error(
        `Cannot apply first cut: ${plan.gluedCount} cut boundary(s) hit glued audio. Adjust keeps or add hand-pinned overrides with a stated reason first.`,
      );
    }

    const projectId = store.project.id;
    const directory = store.directory;
    let undoSteps = 0;
    let nameFixesApplied = 0;
    let cutsApplied = 0;
    let sectionsApplied = 0;

    // 1. Apply transcript name fixes (wordText preserves exact timestamps) as one undo step.
    if (plan.nameFixes.length) {
      const cmds: BatchableCommand[] = plan.nameFixes.map((f) => ({
        type: "wordText",
        id: f.wordId,
        text: f.to,
      }));
      // Chunk if > 200 fixes (rare).
      for (let i = 0; i < cmds.length; i += 200) {
        const chunk = cmds.slice(i, i + 200);
        await store
          .view(projectId, { ...meta, summary: `First cut: fixed ${chunk.length} transcript name(s)` })
          .commit({ type: "batch", commands: chunk }, store.project!.revision, { projectId, directory });
        undoSteps++;
      }
      nameFixesApplied = plan.nameFixes.length;
    }

    // 2. Apply each section's cuts as ONE undo step via batch of cutRange (descending timeline order).
    for (const sec of plan.sections) {
      const tlRanges: { start: number; end: number }[] = [];
      for (const c of sec.cuts) {
        tlRanges.push(...mapSourceRangeToTimeline(store.project!, asset.id, c.startUs, c.endUs));
      }
      // Sort descending and merge any overlapping timeline ranges.
      tlRanges.sort((a, b) => b.start - a.start);
      const mergedDesc: { start: number; end: number }[] = [];
      for (const r of tlRanges) {
        const last = mergedDesc[mergedDesc.length - 1];
        if (last && r.end >= last.start) {
          last.start = Math.min(last.start, r.start);
        } else if (r.end > r.start) {
          mergedDesc.push({ ...r });
        }
      }
      if (!mergedDesc.length) continue;

      const cmds: BatchableCommand[] = mergedDesc.map((r) => ({
        type: "cutRange",
        start: r.start,
        end: r.end,
        ripple: true,
      }));
      await store
        .view(projectId, { ...meta, summary: `First cut: ${sec.label} (${cmds.length} ${cmds.length === 1 ? "cut" : "cuts"})` })
        .commit({ type: "batch", commands: cmds }, store.project!.revision, { projectId, directory });
      undoSteps++;
      sectionsApplied++;
      cutsApplied += cmds.length;
    }

    const afterTimelineUs = duration(store.project!);

    // 3. Write / update the First cut report on the Page (schemaVersion-1 safe, preserves all user blocks).
    let reportWritten = false;
    if (args.writeReport !== false) {
      const page = await readPage(directory);
      const oldIds = existingReportBlockIds(page.blocks);
      const reportBlocks = formatFirstCutReportBlocks(
        {
          ...plan,
          beforeDurationUs: beforeTimelineUs || plan.beforeDurationUs,
          afterDurationUs: afterTimelineUs,
          removedDurationUs: Math.max(0, (beforeTimelineUs || plan.beforeDurationUs) - afterTimelineUs),
        },
        { applied: true, sectionsApplied },
      );
      const ops: PageOp[] = [
        ...oldIds.map((id) => ({ op: "remove" as const, id })),
        ...reportBlocks.map((block) => ({ op: "add" as const, block })),
      ];
      const saved = await editPage(directory, ops, page.version, {
        by: "agent",
        agent: meta.author.client || "Agent",
      });
      this.d.emit({ type: "page", projectId, version: saved.version });
      reportWritten = true;
    }

    return {
      action: "apply" as const,
      applied: true,
      assetId: asset.id,
      assetName: asset.name,
      revision: store.project!.revision,
      beforeDurationUs: beforeTimelineUs,
      afterDurationUs: afterTimelineUs,
      removedDurationUs: Math.max(0, beforeTimelineUs - afterTimelineUs),
      beforeClock: formatClock(beforeTimelineUs),
      afterClock: formatClock(afterTimelineUs),
      removedClock: formatClock(Math.max(0, beforeTimelineUs - afterTimelineUs)),
      cutsApplied,
      nameFixesApplied,
      sectionsApplied,
      undoSteps,
      softBoundaries: plan.softBoundaries,
      judgementCalls: plan.judgementCalls,
      layoutCues: plan.layoutCues,
      reportWritten,
      reviewStop: "No effects were added. Review the joins before continuing.",
    };
  }
}
