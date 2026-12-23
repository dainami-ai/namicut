import type { Project } from "../project-core";
import type { ResolvedOutput } from "../project-core/output";
export type ExportRange = { start: number; end: number };
export type ExportStage =
  | "queued"
  | "preparing"
  | "animations"
  | "assembling"
  | "saving"
  | "completed"
  | "cancelling"
  | "cancelled"
  | "failed"
  | "interrupted";
export type ExportProgress = {
  stage: ExportStage;
  message: string;
  completed?: number;
  total?: number;
  unit?: "files" | "frames" | "seconds";
  scene?: string;
  cached?: boolean;
};
export type ExportJob = ExportProgress & {
  id: string;
  projectId: string;
  projectName: string;
  revision: number;
  workspace: string;
  projectDirectory: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  dismissed?: boolean;
  settings: ResolvedOutput;
  range: ExportRange;
  approvalId?: string;
  initiator: "user" | "agent";
  fingerprint: string;
  idempotencyKey?: string;
  retryOf?: string;
  error?: string;
  result?: {
    file: string;
    exportId?: string;
    bytes: number;
    delivery: unknown;
    copyError?: string;
  };
};
export type SnapshotFile = {
  source: string;
  target: string;
  size: number;
  mtimeMs: number;
  hash?: string;
  /** Pointed to in place (a big file on another drive, such as a cloud folder) instead of copied. */
  linked?: boolean;
};
export type ExportRequest = {
  job: ExportJob;
  project: Project;
  files: SnapshotFile[];
  directory: string;
  filename: string;
  copyFolder?: string;
  sourceCache: string;
  cacheRoot: string;
  sourceIdentity?: string;
};
export const isExportTerminal = (stage: ExportStage) =>
  ["completed", "cancelled", "failed", "interrupted"].includes(stage);
export function exportRange(
  project: Project,
  range?: ExportRange,
): ExportRange {
  const end = Math.max(0, ...project.clips.map((c) => c.start + c.duration));
  const result = range ?? { start: 0, end };
  if (
    !Number.isSafeInteger(result.start) ||
    !Number.isSafeInteger(result.end) ||
    result.start < 0 ||
    result.end <= result.start ||
    result.end > end
  )
    throw new Error(
      "Export range must have valid start/end microseconds inside the timeline",
    );
  return { ...result };
}
