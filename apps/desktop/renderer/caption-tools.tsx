import React from "react";
import { captionGaps, captionSize, type Command, type Project } from "../../../packages/project-core/index";

/** CC Captions: on or off, and how many words at a time. Turning on makes captions when there are none. */
export function CaptionTools({ project, assetIds, busy, edit, wordCount }: {
  project: Project; assetIds: string[]; busy: boolean; edit: (c: Command) => Promise<any>; wordCount: number;
}) {
  const caps = project.captions ?? [], on = !!caps.length && project.captionsEnabled !== false;
  const size = captionSize(project);
  const empty = on ? captionGaps(project, assetIds).length : 0;
  const make = (wordsPerCaption: number, mode?: "regroup" | "fill") =>
    edit({ type: "captions", assetIds, wordsPerCaption, preserveManual: true, mode });
  return <div className="cc">
    <div className="cc-row"><b>Captions</b>
      <button type="button" role="switch" aria-checked={on} aria-label="Captions" className={"cc-sw" + (on ? " on" : "")} disabled={busy || !(caps.length || wordCount)}
        onClick={() => void (caps.length ? edit({ type: "captionsEnabled", enabled: !on }) : make(size))} /></div>
    {on && <div className="cc-row"><span>Words</span>
      <div className="cc-seg" role="radiogroup" aria-label="Words at a time">{[1, 3, 5].map((n) =>
        <button type="button" key={n} role="radio" aria-checked={n === size} disabled={busy} onClick={() => void (n !== size && make(n, "regroup"))}>{n}</button>)}</div></div>}
    {!!empty && <div className="cc-row"><span>Empty parts<em>{empty}</em></span><button type="button" className="cc-fill" disabled={busy} onClick={() => void make(size, "fill")}>Fill</button></div>}
  </div>;
}
