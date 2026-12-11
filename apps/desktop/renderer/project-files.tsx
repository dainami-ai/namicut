import React from "react";
import type { projectFiles } from "../../../packages/project-core/project-home";
export type PoolFile = Awaited<ReturnType<typeof projectFiles>>[number];

export function FileActions({
  file,
  asset,
  busy,
  act,
  refresh,
}: {
  file: PoolFile;
  asset: boolean;
  busy: boolean;
  act: (action: () => Promise<unknown>) => void;
  refresh: () => void;
}) {
  const target = asset ? { assetId: file.id } : { path: file.path };
  return (
    <div className="pool-file-actions">
      {file.missing && (
        <button
          disabled={busy}
          onClick={() =>
            act(async () => {
              if (await window.nami.call("restoreAsset", { id: file.id })) {
                window.dispatchEvent(
                  new CustomEvent("media-restored", { detail: file.id }),
                );
                refresh();
              }
            })
          }
        >
          Locate original…
        </button>
      )}
      <button
        disabled={busy || file.missing}
        onClick={() => act(() => window.nami.call("fileAction", target))}
      >
        Reveal
      </button>
      <button
        disabled={busy}
        onClick={() =>
          act(() =>
            window.nami.call("fileAction", { ...target, action: "copy" }),
          )
        }
      >
        Copy path
      </button>
    </div>
  );
}
