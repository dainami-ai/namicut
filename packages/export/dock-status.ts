import { isExportTerminal, type ExportJob } from "./types";

/**
 * What NamiCut's own Dock icon shows while exports run: one progress bar across every
 * running job and a badge with how many are running. Workers never show icons of their own.
 */
const STAGE_SPAN: Record<string, [number, number]> = {
  queued: [0, 0],
  preparing: [0, 0.05],
  animations: [0.05, 0.55],
  assembling: [0.55, 0.97],
  saving: [0.97, 1],
  cancelling: [1, 1],
};

/** One overall fraction per job, shared by the Dock and the export popup; it never restarts. */
export function exportFraction(
  job: Pick<ExportJob, "stage" | "completed" | "total" | "unit"> & { settings?: { kind: string } },
): number {
  let [from, to] = STAGE_SPAN[job.stage] ?? [1, 1];
  // A video export mixes its audio (seconds) before composing frames within one stage.
  if (job.stage === "assembling" && job.settings?.kind === "video") {
    const mixed = from + (to - from) * 0.1;
    if (job.unit === "seconds") to = mixed;
    else if (job.unit === "frames") from = mixed;
  }
  const within =
    job.total && job.total > 0 && Number.isFinite(job.completed)
      ? Math.max(0, Math.min(1, (job.completed ?? 0) / job.total))
      : 0;
  return from + (to - from) * within;
}

export function exportDockStatus(jobs: ExportJob[]): { running: number; fraction: number } {
  const active = jobs.filter((j) => !isExportTerminal(j.stage));
  if (!active.length) return { running: 0, fraction: -1 };
  const fraction = active.reduce((sum, j) => sum + exportFraction(j), 0) / active.length;
  return { running: active.length, fraction: Math.max(0, Math.min(1, fraction)) };
}

export type ExportNotice = { id: string; kind: "completed" | "failed"; title: string; body: string; file?: string };

/** Notices for jobs that just finished or failed since the previous snapshot of stages. */
export function exportNotices(previous: Map<string, string>, jobs: ExportJob[]): ExportNotice[] {
  const notices: ExportNotice[] = [];
  for (const j of jobs) {
    const before = previous.get(j.id);
    if (before === undefined || before === j.stage) continue;
    if (j.stage === "completed" && j.result)
      notices.push({ id: j.id, kind: "completed", title: "Export finished", body: j.projectName, file: j.result.file });
    else if (j.stage === "failed")
      notices.push({ id: j.id, kind: "failed", title: "Export failed", body: `${j.projectName}: ${j.error || "see the export queue"}` });
  }
  return notices;
}
