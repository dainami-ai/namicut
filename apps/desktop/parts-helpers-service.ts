import type { GuidancePin } from "../../packages/project-core/library-context";
import { checkGraphic } from "../../packages/motion/library-items";
import path from "node:path";
import {
  uid,
  ticks,
  type Asset,
  type Command,
  type LayoutSegment,
  type Motion,
  type PlaceClipInput,
  type Project,
} from "../../packages/project-core/index";
import type { LayoutKind, LayoutOptions } from "../../packages/project-core/layout-kinds";
import { screenLookCommand, type ScreenLookSource, type ScreenLookValue } from "../../packages/project-core/screen-look";
import type { ProjectStore } from "../../packages/project-core/store";
import { MIN_ZOOM, ZOOM_LEVEL_RANGE, type Zoom, type ZoomFocus } from "../../packages/project-core/zooms";
import { template } from "../../packages/motion/index";
import { editParts, readParts, summarizeParts, updateParts, type CropRect, type Part, type PartPick, type PartsFile, type PartsSummary } from "../../packages/project-core/parts";
import {
  applyPartsOps,
  computePickClipTiming,
  cropToRect,
  routeReviewsToParts,
  sourceRangeToTimeline,
  startEditInstruction,
  summarizePartsProgress,
  type MappedRange,
  type PartWriteOp,
  type PartsProgress,
  type RoutedReview,
} from "../../packages/project-core/parts-helpers";

const STOPPED = "Stopped by the user in NamiCut. Ask the user before continuing.";

export type EnrichedPick = PartPick & {
  assetName?: string;
  assetKind?: Asset["kind"];
};

export type EnrichedGraphic = {
  id: string;
  name: string;
  duration?: number;
};

export type EnrichedPart = Omit<Part, "picks" | "graphics"> & {
  timeline: MappedRange | null;
  reviews: RoutedReview[];
  picks: EnrichedPick[];
  graphics: string[];
  graphicInfo: EnrichedGraphic[];
};

export type PartsReadView = {
  projectId: string;
  version: number;
  film: string | null;
  matchedAt?: string;
  stopped: boolean;
  styleName: string | null;
  summary: PartsSummary;
  progress: PartsProgress;
  activeHelpers: string[];
  parts: EnrichedPart[];
  extraLines: { start: number; end: number; text: string }[];
};

export type PlacePickInput = PartPick & {
  start?: number;
  duration?: number;
  trackId?: string;
  muted?: boolean;
  volume?: number;
  name?: string;
  zoomFocus?: ZoomFocus | { x: number; y: number };
  zoomRange?: { start: number; end: number };
  zoomAnimation?: "smooth" | "instant";
};

export type PlaceGraphicInput = {
  libraryId?: string;
  digest?: string;
  version?: string;
  fitToCanvas?: boolean;
  templateId?: string;
  source?: string;
  name?: string;
  parameters?: Record<string, string | number | boolean>;
  start?: number;
  offset?: number;
  duration?: number;
  trackId?: string;
};

export type PlaceSoundInput = {
  styleSound?: string;
  assetId?: string;
  at?: number;
  offset?: number;
  gain?: number;
  volume?: number;
};

export type PlaceLayoutInput = {
  name?: string;
  kind: LayoutKind;
  start?: number;
  duration?: number;
  transitionIn?: "glide" | "cut";
} & LayoutOptions;

export type PlacePartArgs = {
  partId: string;
  start?: number;
  duration?: number;
  picks?: PlacePickInput[];
  graphics?: PlaceGraphicInput[];
  sounds?: PlaceSoundInput[];
  screenLook?: boolean | ScreenLookValue;
  layout?: PlaceLayoutInput;
  markPlaced?: boolean;
  note?: string;
};

export type PartsHelpersDeps = {
  emit: (event: unknown) => void;
  stopProjectSessions: (projectId: string) => string[];
  activeProjectHelpers: (projectId: string) => string[];
  loadLibraryGraphic: (workspace: string, id: string, destination: string, style?: GuidancePin) => Promise<{ motion: Motion; item: { name: string; width?: number; height?: number }; digest?: string }>;
  resolveLibraryGraphicId?: (workspace: string, idOrSlug: string, styleId?: string, collectionId?: string) => Promise<string>;
  readProjectContext: (project: Project, directory: string) => Promise<any>;
  prepareMotion: (motion: Motion, parameters: Record<string, any> | undefined, store: ProjectStore) => Promise<Motion>;
};

function normalizeFocus(f?: ZoomFocus | { x: number; y: number }): ZoomFocus {
  if (!f) return { kind: "point", x: 0.5, y: 0.5 };
  if ("kind" in f) return f;
  return { kind: "point", x: f.x, y: f.y };
}

function stripPickExtra(p: PlacePickInput): PartPick {
  const out: PartPick = { assetId: p.assetId, in: p.in, out: p.out };
  if (p.crop) out.crop = { ...p.crop };
  if (p.speed !== undefined) out.speed = p.speed;
  if (p.zoom !== undefined) out.zoom = p.zoom;
  if (p.note !== undefined) out.note = p.note;
  return out;
}

/**
 * Coordinates Edit-from-Page parallel helpers, Stop/Resume, and single-undo lead placement.
 * Helpers call `read` and `write` in parallel; the lead calls `place` to put a part on the timeline.
 */
export class PartsHelpersService {
  private stopped = new Set<string>();
  constructor(private readonly d: PartsHelpersDeps) {}

  isStopped(projectId: string) {
    return this.stopped.has(projectId);
  }

  /** Halts helper writes and new lead placements for this project, and stops all sessions pinned to it. */
  stop(projectId: string) {
    this.stopped.add(projectId);
    const stoppedSessions = this.d.stopProjectSessions(projectId);
    this.d.emit({ type: "parts", projectId, stopped: true });
    return { projectId, stopped: true, stoppedSessions };
  }

  /** Clears the project stop flag so new sessions can resume working. */
  resume(projectId: string) {
    this.stopped.delete(projectId);
    this.d.emit({ type: "parts", projectId, stopped: false });
    return { projectId, stopped: false };
  }

  /** Reads parts enriched with live timeline ranges, routed Review notes, asset/graphic names, and progress. */
  async read(store: ProjectStore): Promise<PartsReadView> {
    const project = store.project;
    if (!project) throw new Error("Open a project first");
    const file = await readParts(store.directory);
    const routed = routeReviewsToParts(project, file);
    const assetsById = new Map(project.assets.map((a) => [a.id, a]));
    const motionsById = new Map(project.motions.map((m) => [m.id, m]));
    const progress = summarizePartsProgress(file);
    const liveHelpers = this.d.activeProjectHelpers(project.id);
    const activeHelpers = [...new Set([...progress.helpers, ...liveHelpers])];

    const parts: EnrichedPart[] = file.parts.map((part) => {
      const timeline = part.source && file.film ? sourceRangeToTimeline(project, file.film, part.source) : null;
      const picks: EnrichedPick[] = part.picks.map((k) => {
        const a = assetsById.get(k.assetId);
        return { ...k, ...(a ? { assetName: a.name, assetKind: a.kind } : {}) };
      });
      const graphicInfo: EnrichedGraphic[] = part.graphics.map((id) => {
        const m = motionsById.get(id);
        return { id, name: m?.name || id, ...(m ? { duration: m.duration } : {}) };
      });
      return {
        ...part,
        timeline,
        reviews: routed[part.id] ?? [],
        picks,
        graphicInfo,
      };
    });

    return {
      projectId: project.id,
      version: file.version,
      film: file.film,
      ...(file.matchedAt ? { matchedAt: file.matchedAt } : {}),
      stopped: this.stopped.has(project.id),
      styleName: project.library?.style?.name ?? null,
      summary: summarizeParts(file),
      progress,
      activeHelpers,
      parts,
      extraLines: file.extraLines ?? [],
    };
  }

  /** Builds the copyable Start-edit instruction for this project's current state. */
  async instruction(store: ProjectStore) {
    const view = await this.read(store);
    const project = store.project!;
    return startEditInstruction({
      projectId: project.id,
      projectName: project.name,
      styleName: view.styleName,
      total: view.progress.total,
      waiting: view.progress.waiting,
      needsUser: view.progress.needsUser,
    });
  }

  /** Lock-free, version-checked write of part statuses, notes, picks, and graphics (safe for parallel helpers). */
  async write(store: ProjectStore, args: { version: number; ops: PartWriteOp[] }, helperLabel?: string, check?: () => void) {
    const project = store.project;
    if (!project) throw new Error("Open a project first");
    if (this.stopped.has(project.id)) throw new Error(STOPPED);
    if (!Number.isSafeInteger(args?.version) || args.version < 0)
      throw new Error("Provide the current parts version from editor_parts_read");
    if (!Array.isArray(args?.ops) || !args.ops.length)
      throw new Error("Provide at least one edit in ops");

    const updatedIds: string[] = [];
    const saved = await editParts(
      store.directory,
      (cur) => {
        const body = applyPartsOps(cur, args.ops, helperLabel);
        for (const op of args.ops) {
          if (op.op === "update") updatedIds.push(op.id);
          else if (op.op === "propose") {
            const added = body.parts.at(-1);
            if (added) updatedIds.push(op.id || added.id);
          }
        }
        return body;
      },
      args.version,
      () => {
        if (this.stopped.has(project.id)) throw new Error(STOPPED);
        check?.();
      },
    );
    this.d.emit({ type: "parts", projectId: project.id, version: saved.version });
    return {
      projectId: project.id,
      version: saved.version,
      updated: [...new Set(updatedIds)],
      progress: summarizePartsProgress(saved),
    };
  }

  /**
   * Lead-only single-undo placement of one part's proposal onto the timeline:
   * picks (with crop, speed-to-fit, zoom), style graphics, style sounds, layout and screen look.
   */
  async place(store: ProjectStore, args: PlacePartArgs, revision: number, verified?: { version: number; check: () => void }) {
    const project = store.project;
    if (!project) throw new Error("Open a project first");
    const projectId = project.id, directory = store.directory;
    if (this.stopped.has(projectId)) throw new Error(STOPPED);
    // An out-of-date read still places when nothing since clashes (the commit below checks each change).
    if (!store.session?.canRebase(revision))
      throw new Error("Project changed. Read state before placing a part.");
    if (!args?.partId || typeof args.partId !== "string")
      throw new Error("Provide partId to place");

    const partsFile = await readParts(directory);
    if (verified && verified.version !== partsFile.version) throw new Error("Parts changed. Refresh and try again.");
    const part = partsFile.parts.find((p) => p.id === args.partId);
    if (!part) throw new Error(`Part not found: ${args.partId}`);

    const timeline = part.source && partsFile.film ? sourceRangeToTimeline(project, partsFile.film, part.source) : null;
    const targetStart = args.start ?? timeline?.start ?? 0;
    const targetDuration = args.duration ?? (timeline ? timeline.end - timeline.start : undefined);

    const picksToPlace: PlacePickInput[] = args.picks !== undefined ? args.picks : part.picks;
    const newAssets: Asset[] = [];
    const clips: PlaceClipInput[] = [];
    const zooms: (Omit<Zoom, "id" | "origin" | "why"> & { id?: string })[] = [];
    const motions: { motion: Motion; start: number; duration?: number; trackId?: string }[] = [];
    const layouts: (Omit<LayoutSegment, "id"> & { id?: string })[] = [];
    let moveFilmToCamera: string | undefined;
    let screenLook: { value: ScreenLookValue; source?: ScreenLookSource } | undefined;

    const clipIds: string[] = [];
    const fitted: string[] = [];
    const soundClipIds: string[] = [];
    const zoomIds: string[] = [];
    const motionIds: string[] = [];
    const layoutIds: string[] = [];

    // 1. Picks (source ranges from Materials or project assets).
    const filmOnVideo =
      !!partsFile.film && project.clips.some((c) => c.assetId === partsFile.film && c.trackId === "video");
    const videoPickSpans: { start: number; duration: number }[] = [];

    for (const pick of picksToPlace) {
      const asset = project.assets.find((a) => a.id === pick.assetId);
      if (!asset) throw new Error(`Asset not found in project: ${pick.assetId}`);
      if (asset.kind !== "image" && pick.out > asset.duration + 1000)
        throw new Error(`Pick out (${pick.out}) exceeds "${asset.name}" length (${asset.duration})`);
      const pStart = pick.start ?? targetStart;
      const pDur = pick.duration ?? targetDuration ?? Math.max(1, pick.out - pick.in);
      const timing = computePickClipTiming(pick, { start: pStart, duration: pDur });
      const trackId = pick.trackId ?? (asset.kind === "audio" ? "audio" : "video");
      if (trackId === "video" && filmOnVideo) moveFilmToCamera = partsFile.film!;

      const cid = uid();
      clipIds.push(cid);
      clips.push({
        id: cid,
        assetId: asset.id,
        trackId,
        name: pick.note ? `${asset.name} · ${pick.note}` : asset.name,
        start: timing.start,
        in: timing.in,
        duration: timing.duration,
        speed: timing.speed,
        ...(pick.crop ? { crop: cropToRect(pick.crop as CropRect) } : {}),
        muted: pick.muted ?? (asset.kind === "video" ? true : false),
        volume: pick.volume ?? 1,
      });
      if (trackId === "video") videoPickSpans.push({ start: timing.start, duration: timing.duration });

      if (pick.zoom !== undefined && pick.zoom >= ZOOM_LEVEL_RANGE[0]) {
        if (asset.kind !== "video") throw new Error("Zoom only works on video picks");
        const zStart = pick.zoomRange?.start ?? pick.in;
        const zEnd = pick.zoomRange?.end ?? pick.out;
        if (zEnd - zStart < MIN_ZOOM)
          throw new Error(`Zoom range must be at least ${MIN_ZOOM / 1e6} s of source video`);
        const zid = uid();
        zoomIds.push(zid);
        zooms.push({
          id: zid,
          assetId: asset.id,
          start: zStart,
          end: zEnd,
          level: Math.min(ZOOM_LEVEL_RANGE[1], Math.max(ZOOM_LEVEL_RANGE[0], pick.zoom)),
          focus: normalizeFocus(pick.zoomFocus),
          animation: pick.zoomAnimation ?? "smooth",
        });
      }
    }

    // 2. Context (loaded once if needed for screenLook or styleSounds).
    let ctxCache: any = null;
    const getCtx = async () => (ctxCache ??= await this.d.readProjectContext(project, directory));

    // 3. Graphics (from style pack / connected library, built-in template, or custom HyperFrames source).
    for (const g of args.graphics || []) {
      let motion: Motion;
      if (g.libraryId) {
        const selected = project.library?.style, requested = g.libraryId;
        const matches = selected?.pack?.members.filter(m => m.kind === "graphic" &&
          (m.id === requested || (!requested.includes(":") && (m.id.endsWith(":" + requested) || m.name === requested)))) ?? [];
        if (matches.length > 1) throw new Error("Choose a full graphic ID from the selected pack.");
        const resolvedId = matches[0]?.id ?? (this.d.resolveLibraryGraphicId
          ? await this.d.resolveLibraryGraphicId(store.root, requested, selected?.ref.itemId, selected?.ref.collectionId)
          : g.libraryId);
        const loaded = await this.d.loadLibraryGraphic(store.root, resolvedId, directory, selected);
        motion = checkGraphic(loaded, g, project.canvas, project.library?.style);
        if (g.name) motion = { ...motion, name: g.name };
        motion = await this.d.prepareMotion(motion, undefined, store);
      } else if (g.source) {
        motion = {
          id: uid(),
          name: g.name || "Custom graphic",
          engine: "hyperframes/1",
          revision: 1,
          source: g.source,
          duration: g.duration || ticks(5),
          parameters: g.parameters || {},
        };
        motion = await this.d.prepareMotion(motion, g.parameters, store);
      } else {
        motion = template(g.templateId || "clear-title");
        if (g.name) motion = { ...motion, name: g.name };
        motion = await this.d.prepareMotion(motion, g.parameters, store);
      }
      // Each placed graphic is its own instance: never reuse a library or template id already in the project.
      if (project.motions.some((m) => m.id === motion.id) || motions.some((m) => m.motion.id === motion.id)) motion = { ...motion, id: uid() };
      const gStart = Math.max(0, Math.round(g.start ?? (targetStart + (g.offset ?? 0))));
      motionIds.push(motion.id);
      // A longer graphic holds its last picture. One with its own video or sound cannot; fit it and say so instead of failing the part.
      let gDuration = g.duration;
      if (gDuration && motion.media?.length && gDuration > motion.duration) {
        fitted.push(`${motion.name}: ${(gDuration / 1e6).toFixed(1)} s asked, ${(motion.duration / 1e6).toFixed(1)} s used (its full length)`);
        gDuration = motion.duration;
      }
      motions.push({
        motion,
        start: gStart,
        ...(gDuration ? { duration: gDuration } : {}),
        ...(g.trackId ? { trackId: g.trackId } : {}),
      });
    }

    // 4. Sounds (from pinned style sounds or existing audio assets).
    for (const snd of args.sounds || []) {
      let asset: Asset | undefined;
      if (snd.styleSound) {
        const ctx = await getCtx();
        const styleSounds: { id: string; path: string }[] = ctx?.style?.sounds || [];
        const match = styleSounds.find((s) => s.id === snd.styleSound);
        if (!match) {
          const names = styleSounds.slice(0, 12).map((s) => s.id).join(", ");
          throw new Error(
            styleSounds.length
              ? `Style sound "${snd.styleSound}" not found. Available: ${names}${styleSounds.length > 12 ? "…" : ""}`
              : `No style sounds pinned on this project (requested "${snd.styleSound}")`,
          );
        }
        const fullPath = path.join(directory, match.path);
        // Pinned sounds live inside the project, so their asset has a project-relative path and no originalPath.
        // Match either, or every placement would add another asset for the same file.
        const relative = path.relative(directory, fullPath);
        const same = (a: Asset) => a.kind === "audio" && (a.path === relative || a.originalPath === fullPath);
        asset = project.assets.find(same) || newAssets.find(same);
        if (!asset) {
          asset = await store.readMedia(fullPath, { trusted: true, mode: "copy" });
          newAssets.push(asset);
        }
      } else if (snd.assetId) {
        asset = project.assets.find((a) => a.id === snd.assetId);
        if (!asset) throw new Error(`Sound asset not found: ${snd.assetId}`);
      } else {
        throw new Error("Each sound needs styleSound or assetId");
      }
      const at = Math.max(0, Math.round(snd.at ?? (targetStart + (snd.offset ?? 0))));
      const scid = uid();
      soundClipIds.push(scid);
      clips.push({
        id: scid,
        assetId: asset.id,
        trackId: "audio",
        name: asset.name,
        start: at,
        in: 0,
        duration: asset.duration,
        volume: snd.gain ?? snd.volume ?? 1,
        muted: false,
      });
    }

    // 5. Screen look (from pinned style pack or explicit ScreenLookValue).
    if (args.screenLook === true) {
      const ctx = await getCtx();
      const look = ctx?.style?.parts?.screenLook;
      if (!look) throw new Error("This project's pinned style has no screen look to apply");
      const ref = ctx.style?.pin?.ref;
      const cmd = screenLookCommand(look, ref ? { styleId: ref.itemId, version: ref.version } : undefined);
      screenLook = { value: cmd.value, ...(cmd.source ? { source: cmd.source } : {}) };
    } else if (args.screenLook && typeof args.screenLook === "object") {
      screenLook = { value: args.screenLook };
    }

    // 6. Layout segment: explicit, or auto-screen segment if placing B-roll on "video" without auto-layout active.
    if (args.layout) {
      const lid = uid();
      layoutIds.push(lid);
      const lStart = args.layout.start ?? targetStart;
      const lDur = args.layout.duration ?? targetDuration;
      if (!lDur || lDur <= 0) throw new Error("Layout needs a positive duration or matched part range");
      layouts.push({
        id: lid,
        name: args.layout.name || part.name || part.section || "Part",
        kind: args.layout.kind,
        start: lStart,
        duration: lDur,
        transitionIn: args.layout.transitionIn ?? "cut",
        ...(args.layout.position ? { position: args.layout.position } : {}),
        ...(args.layout.cameraFirst !== undefined ? { cameraFirst: args.layout.cameraFirst } : {}),
        ...(args.layout.split !== undefined ? { split: args.layout.split } : {}),
      });
    } else if (videoPickSpans.length && moveFilmToCamera && !screenLook && !project.layoutStyle?.auto) {
      for (const span of videoPickSpans) {
        const lid = uid();
        layoutIds.push(lid);
        layouts.push({
          id: lid,
          name: part.name || part.section || "Screen pick",
          kind: "screen",
          start: span.start,
          duration: span.duration,
          transitionIn: "cut",
        });
      }
    }

    if (!clips.length && !zooms.length && !motions.length && !layouts.length && !screenLook)
      throw new Error("Nothing to place: propose picks on the part or pass picks, graphics, sounds, layout or screenLook");

    // Re-check Stop right before the atomic commit so nothing half-applies after Stop is pressed.
    if (this.stopped.has(projectId)) throw new Error(STOPPED);

    // Placing a part again (for example after a Review note) replaces what it placed last time, in the same undo step.
    const prev = part.placed;
    const has = <T extends { id: string }>(list: T[] | undefined, id: string) => !!list?.some((x) => x.id === id);
    const replace = prev
      ? {
          clipIds: prev.clipIds.filter((id) => has(project.clips, id)),
          zoomIds: prev.zoomIds.filter((id) => has(project.zooms, id)),
          motionIds: prev.motionIds.filter((id) => has(project.motions, id)),
          layoutIds: prev.layoutIds.filter((id) => has(project.layouts, id)),
        }
      : undefined;
    const replacing = !!replace && Object.values(replace).some((l) => l.length);

    const command: Extract<Command, { type: "placePart" }> = {
      type: "placePart",
      ...(newAssets.length ? { assets: newAssets } : {}),
      ...(moveFilmToCamera ? { moveFilmToCamera } : {}),
      ...(clips.length ? { clips } : {}),
      ...(zooms.length ? { zooms } : {}),
      ...(motions.length ? { motions } : {}),
      ...(layouts.length ? { layouts } : {}),
      ...(screenLook ? { screenLook } : {}),
      ...(replacing ? { replace } : {}),
    };

    const commit = (placement?: PartsFile) => store.session!.commit(command, revision, { projectId, directory, placement }, store.meta, () => {
      if (this.stopped.has(projectId)) throw new Error(STOPPED);
      verified?.check();
    });

    // Record placed status, graphic IDs, picks, and optional note back in parts.nami.json.
    const record = (cur: Parameters<typeof applyPartsOps>[0]) => {
      const target = cur.parts.find((p) => p.id === part.id);
      if (!target) return cur;
      // Graphics this part placed before were removed above; keep only graphics placed elsewhere plus the new ones.
      const removed = new Set(replace?.motionIds ?? []);
      const mergedGraphics = [...new Set([...target.graphics.filter((g) => !removed.has(g)), ...motionIds])];
      const op: PartWriteOp = {
        op: "update",
        id: part.id,
        ...(args.markPlaced !== false ? { status: "placed" } : {}),
        ...(args.picks !== undefined ? { picks: args.picks.map(stripPickExtra) } : {}),
        ...(JSON.stringify(mergedGraphics) !== JSON.stringify(target.graphics) ? { graphics: mergedGraphics } : {}),
        // Remember everything this part has ever placed (not just the latest), so placing again after an undo
        // still finds and replaces whichever earlier placement is on the timeline now.
        placed: {
          clipIds: [...new Set([...(target.placed?.clipIds ?? []), ...clipIds, ...soundClipIds])].slice(-500),
          zoomIds: [...new Set([...(target.placed?.zoomIds ?? []), ...zoomIds])].slice(-500),
          motionIds: [...new Set([...(target.placed?.motionIds ?? []), ...motionIds])].slice(-500),
          layoutIds: [...new Set([...(target.placed?.layoutIds ?? []), ...layoutIds])].slice(-500),
        },
        ...(args.note ? { addNotes: [args.note] } : {}),
      };
      return applyPartsOps(cur, [op]);
    };
    let appliedRevision: number;
    const apply = async (parts?: PartsFile) => { appliedRevision = (await commit(parts)).revision; };
    if (!verified) await apply();
    const updatedParts = verified
      ? await editParts(directory, record, verified.version, { commitPlacement: apply })
      : await updateParts(directory, record);
    this.d.emit({ type: "parts", projectId, version: updatedParts.version });

    return {
      projectId,
      revision: appliedRevision!,
      partId: part.id,
      timeline: timeline ? { start: timeline.start, end: timeline.end } : null,
      placed: {
        clipIds,
        motionIds,
        zoomIds,
        soundClipIds,
        layoutIds,
        screenLookApplied: !!screenLook,
      },
      ...(fitted.length ? { fitted } : {}),
      partsVersion: updatedParts.version,
    };
  }
}
