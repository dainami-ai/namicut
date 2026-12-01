import type { Project } from "../../packages/project-core/index";
import { readMaterials } from "../../packages/project-core/materials";
import { readPage } from "../../packages/project-core/project-home";
import {
  extractPartsFromPage,
  mapSourceRangeToTimeline,
  matchPageToTranscript,
  readParts,
  summarizeParts,
  updateParts,
  type AddedLine,
  type Part,
  type PartsFile,
  type PartsSummary,
} from "../../packages/project-core/parts";
import type { ProjectStore } from "../../packages/project-core/store";

export type PartWithTimeline = Part & {
  /** Mapped timeline range in integer microseconds (survives cuts/speed), or null if unmatched or cut out. */
  timeline: { start: number; end: number } | null;
};

export type PartsView = {
  schemaVersion: 1;
  version: number;
  updatedAt: string;
  film: string | null;
  matchedAt?: string;
  summary: PartsSummary;
  parts: PartWithTimeline[];
  extraLines: AddedLine[];
};

type Deps = {
  viewFor: (projectId: string) => Promise<ProjectStore>;
  emit: (event: unknown) => void;
};

/** Main-process service for matching Page parts to the filmed video and serving read-only snapshots. */
export class PartsService {
  constructor(private readonly d: Deps) {}

  private format(project: Project, file: PartsFile): PartsView {
    const film = file.film;
    const parts: PartWithTimeline[] = file.parts.map((part) => ({
      ...part,
      timeline: film && part.source ? mapSourceRangeToTimeline(project, film, part.source) : null,
    }));
    return {
      schemaVersion: 1,
      version: file.version,
      updatedAt: file.updatedAt,
      film,
      ...(file.matchedAt ? { matchedAt: file.matchedAt } : {}),
      summary: summarizeParts(file),
      parts,
      extraLines: file.extraLines ?? [],
    };
  }

  /** Reads parts without creating `parts.nami.json` on old or unmatched projects. */
  async view(projectId: string): Promise<PartsView> {
    const view = await this.d.viewFor(projectId);
    const file = await readParts(view.directory);
    return this.format(view.project!, file);
  }

  /** Read-only agent snapshot (`editor_parts_read`); never takes the edit lock or writes disk. */
  async readForAgent(store: ProjectStore) {
    const file = await readParts(store.directory);
    return { projectId: store.project!.id, ...this.format(store.project!, file) };
  }

  /** Deterministically aligns the Page's parts against the filmed video's transcript and saves `parts.nami.json`. */
  async match(projectId: string): Promise<PartsView> {
    const view = await this.d.viewFor(projectId);
    const project = view.project!;
    const materials = await readMaterials(view.directory);
    const filmId = materials.film?.assetId ?? null;
    if (!filmId) throw new Error("Add the filmed video first");
    const words = project.transcript
      .filter((w) => w.assetId === filmId)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    if (!words.length) throw new Error("Transcribe the filmed video first");
    const page = await readPage(view.directory);
    const drafts = extractPartsFromPage(page);
    if (!drafts.length)
      throw new Error("Add a script table (Script, Spoken, VO or Line column) or headings with text on the Page first");
    const matchedAt = new Date().toISOString();
    const saved = await updateParts(view.directory, (cur) => {
      const { parts, extraLines } = matchPageToTranscript(drafts, words, { existing: cur.parts });
      return {
        film: filmId,
        matchedAt,
        parts,
        ...(extraLines.length ? { extraLines } : {}),
      };
    });
    this.d.emit({ type: "parts", projectId, version: saved.version });
    return this.format(project, saved);
  }
}
