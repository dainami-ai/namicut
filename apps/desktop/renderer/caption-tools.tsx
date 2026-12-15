import React, { useState } from "react";
import type { Command, Project } from "../../../packages/project-core/index";

export function CaptionTools({
  project,
  assetIds,
  busy,
  edit,
  scope,
  wordCount,
  onClose,
}: {
  project: Project;
  assetIds: string[];
  busy: boolean;
  edit: (c: Command) => Promise<any>;
  scope: string;
  wordCount: number;
  onClose: () => void;
}) {
  const [size, setSize] = useState(1),
    [replaceManual, setReplaceManual] = useState(false);
  const inScope = project.captions?.filter((c) => !c.assetId || assetIds.includes(c.assetId));
  const label = inScope?.length ? "Update captions" : "Create captions";
  return (
    <div className="reader-captions">
      <strong>{label}</strong>
      <small>
        {scope} · {wordCount} words
      </small>
      <label>
        Words per caption
        <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
          <option value={1}>One</option>
          <option value={3}>Up to 3</option>
          <option value={5}>Up to 5</option>
        </select>
      </label>
      {inScope?.some((c) => !c.wordIds) && (
        <label>
          <input
            type="checkbox"
            checked={replaceManual}
            onChange={(e) => setReplaceManual(e.target.checked)}
          />
          Replace manual and older captions
        </label>
      )}
      <button
        className="primary"
        disabled={busy || !wordCount}
        onClick={async () => {
          const result = await edit({
            type: "captions",
            assetIds,
            wordsPerCaption: size,
            preserveManual: !replaceManual,
          });
          if (result !== null) onClose();
        }}
      >
        {label}
      </button>
    </div>
  );
}
