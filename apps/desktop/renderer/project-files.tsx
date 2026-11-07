import React, { useState } from "react";
const bytes = (n: number) =>
  n > 1e9
    ? `${(n / 1e9).toFixed(1)} GB`
    : n > 1e6
      ? `${(n / 1e6).toFixed(1)} MB`
      : `${Math.ceil(n / 1000)} KB`;
export function ProjectFiles({
  info,
  busy,
  act,
  refresh,
}: {
  info: any;
  busy: boolean;
  act: (fn: () => Promise<any>) => Promise<any>;
  refresh: () => Promise<void>;
}) {
  const [group, setGroup] = useState("All files"),
    [fileSearch, setFileSearch] = useState("");
  const files = (info?.files || []).filter(
    (f: any) =>
      (group === "All files" || f.group === group) &&
      `${f.name} ${f.path}`.toLowerCase().includes(fileSearch.toLowerCase()),
  );
  return (
    <section className="project-files-page">
      <div className="home-section-heading">
        <div>
          <h2>Project files</h2>
          <p className="home-muted">
            Recorded sources and managed copies · originals are preserved
          </p>
        </div>
        <div className="home-actions">
          <input
            aria-label="Search project files"
            placeholder="Find a file…"
            value={fileSearch}
            onChange={(e) => setFileSearch(e.target.value)}
          />
          <select
            aria-label="File category"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            {[
              "All files",
              "Recordings",
              "Imported media",
              "Motion",
              "Exports",
              "Missing media",
            ].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="project-files-table">
        {files.map((f: any) => (
          <div className="project-file-row" key={f.id}>
            <span className="project-file-symbol">
              {f.group === "Recordings"
                ? "◉"
                : f.group === "Motion"
                  ? "✧"
                  : "▤"}
            </span>
            <div>
              <strong>{f.name}</strong>
              <span className="file-path" title={f.path}>
                {f.path}
              </span>
              <small>
                {f.group} ·{" "}
                {f.missing
                  ? "Missing file"
                  : f.group === "Exports"
                    ? "Completed output"
                    : f.group === "Imported media"
                      ? `Managed copy · ${f.used ? "Used in edit" : "Not in edit"}`
                      : f.used
                        ? "Used in project"
                        : "Not in the edit"}
                {f.original && ` · Original: ${f.original}`}
              </small>
            </div>
            <span>{f.missing ? "Missing" : bytes(f.bytes)}</span>
            {f.missing && (
              <button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    if (await window.nami.call("restoreAsset", { id: f.id }))
                      await refresh();
                  })
                }
              >
                Locate original…
              </button>
            )}
            <button
              disabled={f.missing}
              onClick={() =>
                void act(() => window.nami.call("fileAction", { path: f.path }))
              }
            >
              Reveal
            </button>
            <button
              onClick={() =>
                void act(() =>
                  window.nami.call("fileAction", {
                    path: f.path,
                    action: "copy",
                  }),
                )
              }
            >
              Copy path
            </button>
          </div>
        ))}
      </div>
      {!files.length && (
        <p className="home-muted">
          {info
            ? "No matching files. Record or import media to get started."
            : "Loading files…"}
        </p>
      )}
    </section>
  );
}
