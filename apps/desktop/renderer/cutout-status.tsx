import React, { useEffect, useState } from "react";
import type { CutoutJob } from "../../../packages/project-core/cutout";
import { onApp } from "./app-events";

/** Status bar label while a cut-out is being made: "Making cut-out 42%". A failed job shows "Cut-out failed" briefly. */
export function CutoutStatus({ projectId, initial }: { projectId?: string; initial?: CutoutJob[] }) {
  const [jobs, setJobs] = useState<CutoutJob[]>(initial ?? []);
  const [failed, setFailed] = useState<CutoutJob | null>(null);
  useEffect(() => setJobs(initial ?? []), [projectId]);
  useEffect(() => onApp((e: any) => {
    if (e?.type !== "cutouts") return;
    const mine = (e.jobs as CutoutJob[]).filter((j) => j.projectId === projectId);
    setJobs((old) => {
      const fresh = mine.find((j) => j.state === "failed" && old.some((o) => o.assetId === j.assetId && o.state !== "failed"));
      if (fresh) setFailed(fresh);
      return mine;
    });
  }), [projectId]);
  useEffect(() => {
    if (!failed) return;
    const t = setTimeout(() => setFailed(null), 10_000);
    return () => clearTimeout(t);
  }, [failed]);
  const busy = jobs.filter((j) => j.state === "running" || j.state === "queued");
  if (busy.length) {
    const now = busy.find((j) => j.state === "running") ?? busy[0];
    return <span className="status-preview-copies">{`Making cut-out ${Math.floor(now.progress * 100)}%`}{busy.length > 1 ? ` · ${busy.length - 1} waiting` : ""}</span>;
  }
  return failed ? <span className="status-preview-copies" title={failed.error}>Cut-out failed</span> : null;
}
