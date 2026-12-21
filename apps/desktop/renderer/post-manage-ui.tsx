import React, { useState } from "react";
import type { PageApp } from "../../../packages/project-core/page";
import { APP_RULES } from "../../../packages/project-core/publish-pack";
import { Dialog } from "./layer";
import { whenText } from "./publish-review";

/* Scheduled posts a service can still change: the confirm dialogs, and the hand-off from Posts to the Post tab. */

const names = (apps: PageApp[]) => apps.map((a) => APP_RULES[a].label).join(", ");

/** Posts → Edit on a scheduled post: the Post tab opens in scheduled mode for that send. */
let asked: { projectId: string; reviewId: string } | null = null;
export function editScheduled(projectId: string, reviewId: string) {
  asked = { projectId, reviewId };
  window.dispatchEvent(new Event("namicut:scheduled"));
}
export function takeScheduled(projectId: string): string | null {
  if (asked?.projectId !== projectId) return null;
  const id = asked.reviewId;
  asked = null;
  return id;
}

/** Unschedule: confirm, naming the service and the apps. */
export function UnscheduleDialog({ service, apps, onClose, onConfirm }: { service: string; apps: PageApp[]; onClose: () => void; onConfirm: () => Promise<void> }) {
  const [working, setWorking] = useState(false);
  return (
    <Dialog label="Unschedule" className="post-confirm" onClose={onClose}>
      <h2>Unschedule this post?</h2>
      <p>{service} removes it for {names(apps)}. You can post it again afterwards.</p>
      <footer>
        <button className="post-button" onClick={onClose}>Cancel</button>
        <button className="post-button home-primary" disabled={working} onClick={() => void (async () => {
          setWorking(true);
          try { await onConfirm(); } finally { setWorking(false); }
        })()}>{working ? "Unscheduling…" : "Unschedule"}</button>
      </footer>
    </Dialog>
  );
}

/** A change the service can't make in place (another video, or other apps): unschedule, then schedule again. */
export function RescheduleDialog({ service, from, to, when, video, onClose, onConfirm }: {
  service: string; from: PageApp[]; to: PageApp[]; when: string | null; video: boolean; onClose: () => void; onConfirm: () => Promise<void>;
}) {
  const [working, setWorking] = useState(false);
  return (
    <Dialog label="Unschedule and schedule again" className="post-confirm" onClose={onClose}>
      <h2>Unschedule and schedule again?</h2>
      <p>{service} can't change the {video ? "video" : "apps"} of a scheduled post. NamiCut unschedules it for {names(from)}, then schedules {names(to)}{video ? " with the new video" : ""}{when ? ` for ${whenText(when)}` : ""}.</p>
      <footer>
        <button className="post-button" onClick={onClose}>Cancel</button>
        <button className="post-button home-primary" disabled={working || !to.length} onClick={() => void (async () => {
          setWorking(true);
          try { await onConfirm(); } finally { setWorking(false); }
        })()}>{working ? "Working…" : "Unschedule and schedule again"}</button>
      </footer>
    </Dialog>
  );
}
