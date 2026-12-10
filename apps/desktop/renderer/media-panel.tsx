import React, { useEffect, useRef, useState } from "react";
import type { Command, Project } from "../../../packages/project-core/index";
import { sceneSpans } from "../../../packages/project-core/scenes";
import { clock, takeLength, TakeThumb } from "./scenes-ui";
import { Panel } from "./panel-controls";
import { FileActions, type PoolFile } from "./project-files";
import { CopyRow, useMaterials } from "./page-materials";

type Tab = "Recordings" | "Files & Materials";
interface Card {
  id: string;
  name: string;
  path: string;
  category: string;
  preview: React.ReactNode;
  duration?: number;
  start?: number;
}
export function MediaPanel({
  project,
  busy,
  send,
  edit,
  onRecord,
  onSeek,
  onSelectClip,
  now,
  previewStatus,
}: {
  project: Project;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
  edit: (command: Command) => Promise<any>;
  onRecord: (target?: string) => void;
  onSeek: (time: number) => void;
  onSelectClip: (id: string) => void;
  now: () => number;
  previewStatus: (id: string) => React.ReactNode;
}) {
  const [files, setFiles] = useState<PoolFile[] | null>(null),
    [reload, refresh] = useState(0),
    [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("Recordings"),
    [detail, setDetail] = useState(""),
    [selected, setSelected] = useState("");
  const [queries, setQueries] = useState({
      Recordings: "",
      "Files & Materials": "",
    }),
    [filter, setFilter] = useState("All types");
  const [alphabetic, setAlphabetic] = useState(false),
    [list, setList] = useState(false),
    [adding, setAdding] = useState(false);
  const pool = useRef<HTMLDivElement>(null),
    returnFocus = useRef<HTMLElement | null>(null);
  const materials = useMaterials(project.id, project.revision);
  useEffect(() => {
    let live = true;
    window.nami.call("homeInfo").then(
      (v) => {
        if (live) {
          setFiles(v.files);
          setError("");
        }
      },
      (e) => {
        if (live) setError(String(e));
      },
    );
    return () => {
      live = false;
    };
  }, [project.id, project.revision, reload, materials.view?.items.length]);
  function act(fn: () => Promise<unknown>) {
    setError("");
    void fn().catch((e) => setError(String(e)));
  }
  function closeDetail() {
    setDetail("");
    requestAnimationFrame(() => returnFocus.current?.focus());
  }
  function inspect(id: string) {
    returnFocus.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setSelected(id);
    setDetail(id);
    setAdding(false);
    requestAnimationFrame(() =>
      pool.current?.querySelector<HTMLButtonElement>(".pool-back")?.focus(),
    );
  }
  const rec = tab === "Recordings",
    query = queries[tab];
  const assetById = new Map(project.assets.map((a) => [a.id, a]));
  const fileById = new Map(files?.map((f) => [f.id, f])),
    materialById = new Map(materials.view?.items.map((i) => [i.assetId, i]));
  const wallpapers = new Set(
    [project.canvas, ...(project.layouts || [])].flatMap((l) =>
      Object.values(l.wallpaperSet?.assets || {}),
    ),
  );
  const spans = sceneSpans(project);
  const records: Card[] = (project.scenes || [])
    .filter((s) => project.takes.some((t) => t.sceneId === s.id))
    .map((s) => {
      const take =
        project.takes.find((t) => t.id === s.selectedTakeId) ??
        project.takes.find((t) => t.sceneId === s.id)!;
      const span = spans.find((r) => r.scene.id === s.id);
      return {
        id: s.id,
        name: s.name,
        category: "Recording",
        path: take.assetIds.map((id) => fileById.get(id)?.path || "").join(" "),
        start: span?.start,
        duration: span ? span.end - span.start : takeLength(project, take),
        preview: <TakeThumb project={project} take={take} />,
      };
    })
    .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const fileCards: Card[] = (files || [])
    .filter((f) => {
      const a = assetById.get(f.id);
      return (
        f.missing ||
        (!a?.takeId &&
          (!wallpapers.has(f.id) ||
            project.clips.some((c) => c.assetId === f.id)))
      );
    })
    .map((f) => {
      const a = assetById.get(f.id),
        src = "nami-media://asset/" + encodeURIComponent(f.id);
      return {
        id: f.id,
        name: f.name,
        path: f.path,
        category: f.missing
          ? "Missing"
          : materialById.has(f.id)
            ? "Materials"
            : f.group,
        duration: a?.kind === "image" ? undefined : a?.duration,
        preview: f.missing ? (
          <span className="pool-offline">Media offline</span>
        ) : a?.kind === "image" ? (
          <img src={src} alt="" />
        ) : a?.kind === "video" ? (
          <video src={src + "#t=0.1"} muted preload="metadata" />
        ) : (
          <span className="pool-kind">
            {a?.kind === "audio" ? "Audio" : f.group}
          </span>
        ),
      };
    });
  const all = rec ? records : fileCards,
    card = all.find((c) => c.id === detail),
    file = fileById.get(detail),
    asset = assetById.get(detail);
  const missing = fileCards.filter((c) => c.category === "Missing").length;
  const shown = all.filter(
    (c) =>
      (rec || filter === "All types" || filter === c.category) &&
      (c.name + " " + c.path).toLowerCase().includes(query.toLowerCase()),
  );
  if (alphabetic) shown.sort((a, b) => a.name.localeCompare(b.name));
  const scene = project.scenes?.find((s) => s.id === detail),
    takes = project.takes.filter((t) => t.sceneId === detail);
  const active = takes.find(
    (t) =>
      t.id === scene?.selectedTakeId &&
      spans.some((r) => r.scene.id === detail),
  );
  const actions = (f: PoolFile) => (
    <FileActions
      file={f}
      asset={assetById.has(f.id)}
      busy={busy}
      act={act}
      refresh={() => refresh((n) => n + 1)}
    />
  );
  const insert = () => {
    if (asset && !file?.missing)
      act(() =>
        edit({
          type: "insert",
          assetId: asset.id,
          start: now(),
          asOverlay:
            asset.kind !== "audio" &&
            project.clips.some(
              (c) => c.trackId === "video" || c.trackId === "camera",
            ),
        }),
      );
  };
  function occurrences(ids: string[]) {
    const instances = new Map<string, number>();
    for (const c of project.clips.filter((c) =>
      ids.includes(c.assetId || ""),
    )) {
      const id = c.instanceId || c.id;
      instances.set(id, Math.min(instances.get(id) ?? Infinity, c.start));
    }
    return [...instances.values()]
      .sort((a, b) => a - b)
      .map((t, i) => (
        <button key={i} onClick={() => onSeek(t)}>
          Find on timeline · {clock(t)}
        </button>
      ));
  }
  const scope = active || takes[0];
  return (
    <Panel title="Media">
      <div
        ref={pool}
        className="pc-block media-pool"
        onKeyDown={(e) => {
          if (e.key === "Escape" && (detail || adding)) {
            e.stopPropagation();
            setAdding(false);
            closeDetail();
          }
        }}
      >
        <div className="pool-tabs">
          {(["Recordings", "Files & Materials"] as Tab[]).map((t) => (
            <button
              key={t}
              aria-pressed={t === tab}
              onClick={() => {
                setTab(t);
                setDetail("");
                setAdding(false);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <div hidden={!!card}>
          <div className="pool-tools">
            <input
              aria-label="Search media"
              placeholder="Search…"
              value={query}
              onChange={(e) =>
                setQueries({ ...queries, [tab]: e.target.value })
              }
            />
            <button
              aria-label="Add media"
              title="Add media"
              aria-expanded={adding}
              onClick={() => setAdding(!adding)}
            >
              ＋
            </button>
            <button
              aria-label="List view"
              title="List view"
              aria-pressed={list}
              onClick={() => setList(!list)}
            >
              {list ? "▦" : "☷"}
            </button>
            <button
              aria-label="Sort by name"
              title="Sort by name"
              aria-pressed={alphabetic}
              onClick={() => setAlphabetic(!alphabetic)}
            >
              ↕
            </button>
          </div>
          {adding && (
            <div className="pool-file-actions">
              <button
                disabled={busy}
                onClick={() => {
                  setAdding(false);
                  onRecord();
                }}
              >
                Record…
              </button>
              {["copy", "linked"].map((mode) => (
                <button
                  key={mode}
                  disabled={busy}
                  onClick={() => {
                    setAdding(false);
                    act(() =>
                      send("import", {
                        revision: project.revision,
                        ...(mode === "linked" ? { mode } : {}),
                      }),
                    );
                  }}
                >
                  {mode === "copy" ? "Import a copy…" : "Link original file…"}
                </button>
              ))}
            </div>
          )}
          {!rec && (
            <select
              aria-label="File category"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              {[
                "All types",
                "Materials",
                "Imported media",
                "Motion",
                "Exports",
                "Missing",
              ].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          )}
          {!rec && missing > 0 && (
            <button
              className="pool-warning"
              onClick={() => setFilter("Missing")}
            >
              {missing} missing {missing === 1 ? "file" : "files"} · Locate
              original…
            </button>
          )}
          {!rec && !!materials.view?.copying.length && (
            <ul className="pool-copying">
              {materials.view.copying.map((copy) => (
                <CopyRow
                  key={copy.id}
                  copy={copy}
                  run={async (method, args) => {
                    try {
                      return await send(method, {
                        projectId: project.id,
                        ...args,
                      });
                    } catch (e) {
                      setError(String(e));
                    }
                  }}
                />
              ))}
            </ul>
          )}
          <div className={"pool-grid" + (list ? " as-list" : "")}>
            {shown.map((c) => (
              <div className="pool-card" key={c.id}>
                <button
                  className="pool-thumb"
                  aria-label={c.name}
                  aria-pressed={selected === c.id}
                  title={
                    rec
                      ? c.name
                      : assetById.has(c.id) && !fileById.get(c.id)?.missing
                        ? c.name + " · Double-click to append"
                        : c.name
                  }
                  onClick={() => {
                    setSelected(c.id);
                    if (rec && c.start !== undefined) onSeek(c.start);
                    if (!rec) {
                      const used = project.clips.find(
                        (clip) => clip.assetId === c.id,
                      );
                      if (used) {
                        onSelectClip(used.id);
                        onSeek(used.start);
                      }
                    }
                  }}
                  onDoubleClick={() => {
                    if (
                      !rec &&
                      assetById.has(c.id) &&
                      !fileById.get(c.id)?.missing &&
                      !busy
                    )
                      act(() => edit({ type: "insert", assetId: c.id }));
                    else inspect(c.id);
                  }}
                >
                  {c.preview}
                  {!!c.duration && <small>{clock(c.duration)}</small>}
                </button>
                <div className="pool-caption">
                  <button
                    title={c.name}
                    onClick={(e) => {
                      e.currentTarget.focus();
                      inspect(c.id);
                    }}
                  >
                    {c.name}
                  </button>
                  <button
                    data-actions={c.id}
                    aria-label={"Actions for " + c.name}
                    onClick={(e) => {
                      e.currentTarget.focus();
                      inspect(c.id);
                    }}
                  >
                    ···
                  </button>
                </div>
              </div>
            ))}
          </div>
          {!shown.length && (
            <p>
              {!rec && !files
                ? "Loading files…"
                : query || (!rec && filter !== "All types")
                  ? "No matches."
                  : rec
                    ? "No recordings yet."
                    : "No files or materials yet."}
            </p>
          )}
        </div>
        {card && (
          <section className="pool-details">
            <button className="pool-back" onClick={closeDetail}>
              ‹ Back
            </button>
            <h3>{card.name}</h3>
            {rec && scope && (
              <>
                {active && (
                  <button disabled={busy} onClick={() => onRecord(detail)}>
                    Redo recording…
                  </button>
                )}
                {occurrences(scope.assetIds)}
                <details>
                  <summary>Sources ({scope.assetIds.length})</summary>
                  {scope.assetIds.map((id) => {
                    const f = fileById.get(id);
                    return (
                      f && (
                        <div key={id}>
                          <strong>{f.name}</strong>
                          <small>
                            {scope.capture?.sources.find(
                              (s) => s.assetId === id,
                            )?.role || assetById.get(id)?.kind}{" "}
                            · {clock(assetById.get(id)?.duration || 0)}
                          </small>
                          <small>{f.path}</small>
                          {actions(f)}
                        </div>
                      )
                    );
                  })}
                </details>
                {takes.some((t) => t.id !== active?.id) && (
                  <details>
                    <summary>Previous takes</summary>
                    {takes
                      .filter((t) => t.id !== active?.id)
                      .map((t) => (
                        <div key={t.id}>
                          <strong>
                            {t.name} ·{" "}
                            {clock(t.edit?.length ?? takeLength(project, t))}
                          </strong>
                          <button
                            disabled={busy}
                            onClick={() =>
                              act(() =>
                                edit({
                                  type: "restoreChunkTake",
                                  takeId: t.id,
                                }),
                              )
                            }
                          >
                            Restore
                          </button>
                        </div>
                      ))}
                  </details>
                )}
              </>
            )}
            {!rec && file && (
              <>
                <small>
                  {card.category} · {Math.ceil(file.bytes / 1024)} KB
                </small>
                <small>{file.path}</small>
                {file.original && <small>Original · {file.original}</small>}
                {asset && (
                  <small>
                    {asset.linked ? "Linked original" : "Managed copy"} ·{" "}
                    {file.used ? "Used in project" : "Available in pool"}
                    {asset.width && asset.height
                      ? ` · ${asset.width} × ${asset.height}`
                      : ""}
                  </small>
                )}
                {asset && !file.missing && (
                  <button disabled={busy} onClick={insert}>
                    Add to timeline
                  </button>
                )}
                {occurrences([file.id])}
                {actions(file)}
                {asset?.kind === "video" && previewStatus(asset.id)}
                {materialById.has(file.id) && (
                  <small>
                    Material ·{" "}
                    {materialById.get(file.id)?.index?.state || "Ready"}
                  </small>
                )}
                {materialById.get(file.id)?.index?.state === "failed" && (
                  <button
                    onClick={() =>
                      act(() =>
                        send("materialsRetry", {
                          projectId: project.id,
                          assetId: file.id,
                        }),
                      )
                    }
                  >
                    Retry indexing
                  </button>
                )}
              </>
            )}
          </section>
        )}
        {(error || materials.error) && (
          <p role="alert">{error || materials.error}</p>
        )}
      </div>
    </Panel>
  );
}
