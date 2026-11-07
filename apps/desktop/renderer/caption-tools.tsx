import React, { useState } from "react";
import type { Command, Project } from "../../../packages/project-core/index";

export function CaptionTools({ project, assetIds, busy, edit }: {
  project: Project; assetIds: string[]; busy: boolean; edit: (c: Command) => Promise<any>;
}) {
  const [size, setSize] = useState(1);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const request = JSON.stringify([project.id, project.revision, assetIds, size]);
  const protectedText = project.captions?.some(c => !c.wordIds);
  const confirming = confirmation === request;
  async function rebuild() {
    if (protectedText && !confirming) { setConfirmation(request); return; }
    await edit({ type: "captions", assetIds, wordsPerCaption: size });
    setConfirmation(null);
  }
  return <div className="caption-tools">
    <select aria-label="Words per caption" value={size} disabled={busy} onChange={e => setSize(Number(e.target.value))}>
      <option value={1}>One word at a time</option>
      <option value={3}>Up to 3 words</option>
      <option value={5}>Up to 5 words</option>
    </select>
    <button disabled={busy || !project.transcript.some(w => assetIds.includes(w.assetId))} onClick={() => void rebuild()}>
      {confirming ? "Replace and rebuild captions" : project.captions?.length ? "Rebuild captions" : "Add captions"}
    </button>
    {confirming && <>
      <span role="status">This replaces all existing captions, including manual edits and older captions, with words from the selected transcript sources. You can undo it.</span>
      <button onClick={() => setConfirmation(null)}>Cancel</button>
    </>}
  </div>;
}
