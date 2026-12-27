import { words } from "../../../packages/project-core/platform-words";
import React, { useEffect, useRef, useState } from "react";
import type {
  Project,
  LayoutSegment,
} from "../../../packages/project-core/index";
import { backdropColors } from "../../../packages/project-core/visuals";
import {
  backgroundFields,
  gradientStyle,
  starterBackgroundLibrary,
  wallpaperFormat,
  type Gradient,
  type BackgroundLibrary,
  type BackgroundPreset,
  type PresetOperation,
} from "../../../packages/project-core/backgrounds";
import {
  premiumWallpapers,
  wallpaperFamilies,
} from "../../../packages/project-core/wallpaper-library";
import { onApp } from "./app-events";
export type WallpaperDraft = { url?: string; cancel: () => void };
export type BackgroundValue = Pick<
  LayoutSegment,
  (typeof backgroundFields)[number]
>;
const defaultGradient = starterBackgroundLibrary().presets[0].gradient!;
function ColorField({
  value,
  change,
  label,
}: {
  value: string;
  change: (v: string) => void;
  label: string;
}) {
  return (
    <span className="background-color-field">
      <input
        type="color"
        aria-label={label + " picker"}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <input
        aria-label={label + " hex"}
        key={value}
        defaultValue={value.toUpperCase()}
        maxLength={7}
        spellCheck={false}
        onBlur={(e) => {
          const v = e.target.value.startsWith("#")
            ? e.target.value
            : "#" + e.target.value;
          if (/^#[\da-f]{6}$/i.test(v)) change(v);
          else e.target.value = value.toUpperCase();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </span>
  );
}
export function BackgroundPicker({
  canvas,
  change,
  send,
  covered = false,
  projectId,
  revision,
  scopeKey,
  onWallpaperDraft,
  recording = false,
}: {
  canvas: Project["canvas"];
  change: (v: BackgroundValue) => unknown;
  send: (m: string, a?: any) => Promise<any>;
  covered?: boolean;
  projectId: string;
  revision: number;
  scopeKey: string;
  onWallpaperDraft: (draft: WallpaperDraft | null) => void;
  recording?: boolean;
}) {
  const alive = useRef(true),
    scope = useRef(scopeKey);
  scope.current = scopeKey;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [tab, setTab] = useState(
    canvas.wallpaperSet || canvas.wallpaperId
      ? "wallpaper"
      : canvas.backgroundAssetId
        ? "image"
        : canvas.gradient || (canvas.backdrop && canvas.backdrop !== "solid")
          ? "gradient"
          : "color",
  );
  const [family, setFamily] = useState("All"),
    [expanded, setExpanded] = useState(false),
    [loading, setLoading] = useState(""),
    [error, setError] = useState("");
  const [installed, setInstalled] = useState<{ id: string; name: string }[]>(
      [],
    ),
    [failed, setFailed] = useState<Record<string, boolean>>({});
  const [library, setLibrary] = useState<BackgroundLibrary>(
      starterBackgroundLibrary,
    ),
    [presetId, setPresetId] = useState(""),
    [name, setName] = useState("My gradient"),
    [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void send("wallpapers").then((v) => {
      if (active) setInstalled(v || []);
    });
    void send("backgroundPresets")
      .then((v) => {
        if (active && v) setLibrary(v);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  const apply = (v: BackgroundValue) =>
    change({
      backgroundAssetId: null,
      wallpaperId: null,
      gradient: null,
      wallpaperSet: null,
      backdrop: "solid",
      ...v,
    });
  const legacy =
    canvas.backdrop && canvas.backdrop !== "solid"
      ? backdropColors[canvas.backdrop]
      : null;
  const gradient: Gradient =
    canvas.gradient ||
    (legacy
      ? {
          type: "linear",
          angle: 90,
          stops: legacy.map((color, i) => ({ color, position: i })),
        }
      : defaultGradient);
  const format = wallpaperFormat(canvas.width, canvas.height);
  const designs = premiumWallpapers.filter(
    (w) => family === "All" || w.family === family,
  );
  const [available, setAvailable] = useState<string[]>([]);
  const active = useRef<string | null>(null);
  const committing = useRef<string | null>(null);
  function cancelWallpaper() {
    if (!active.current) return;
    void window.nami.call("cancelWallpaper", { token: active.current });
    active.current = committing.current = null;
    onWallpaperDraft(null);
    setLoading("");
  }
  useEffect(() => {
    let live = true;
    const refresh = () => window.nami.call("wallpaperAvailability", {}).then(ids => {
      if (live) setAvailable(ids);
    }).catch(() => { if (live) setAvailable([]); });
    void refresh();
    const off = onApp(event => { if (event?.type === "wallpaperStorage") void refresh(); });
    return () => { live = false; off(); };
  }, [scopeKey, revision, format]);
  useEffect(() => () => cancelWallpaper(), [scopeKey, format]);
  useEffect(() => {
    if (active.current && !committing.current) cancelWallpaper();
  }, [revision]);

  async function chooseWallpaper(id: string) {
    cancelWallpaper();
    setError("");
    if (id === canvas.wallpaperSet?.id) return;
    const token = crypto.randomUUID();
    active.current = token;
    setLoading(id);
    const current = () => alive.current && active.current === token;
    const draft = { cancel: () => { if (current()) cancelWallpaper(); } };
    onWallpaperDraft(draft);
    const args = { projectId, revision, format, token, designId: id };
    let full = false;
    const display = async (url: string, original: boolean) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (original) full = true;
      if (current() && (original || !full)) onWallpaperDraft({ ...draft, url: image.src });
    };
    if (!available.includes(id)) {
      void display("nami-media://wallpaper-preview/" + id + "/" + format, false).catch(() => {});
    }
    try {
      const original = await window.nami.call("prepareWallpaper", args);
      if (!current() || !original) return;
      await display(original, true);
      if (!current()) return;
      committing.current = token;
      const result = await send("importBackground", { ...args, canvas: !recording });
      if (current() && result?.wallpaperSet) {
        // Keep the decoded original on screen while the newly committed project
        // URL loads. Switching URLs on the revision event can expose a black frame.
        const projectUrl = "nami-media://asset/" + encodeURIComponent(result.wallpaperSet.assets[format]);
        if (projectUrl !== original) await display(projectUrl, true);
        if (!current()) return;
        if (recording) await apply({ wallpaperSet: result.wallpaperSet });
        setAvailable(ids => ids.includes(id) ? ids : [...ids, id]);
      }
    } catch (e) {
      if (current()) {
        const message = String(e);
        setError(message.includes("Project changed") ? "Project changed. Select the wallpaper again."
          : /ENOSPC|disk full/i.test(message) ? "Free up disk space and select the wallpaper again."
          : /verification|damaged/i.test(message) ? "Wallpaper is damaged. Select it again to retry."
          : "Couldn’t load this wallpaper. Check your connection and select it again.");
      }
    } finally {
      if (current()) cancelWallpaper();
    }
  }
  const presets = library.presets.filter(
    (p) => p.kind === (tab === "color" ? "color" : "gradient"),
  );
  const chosen = presets.find((p) => p.id === presetId);
  async function importImage(
    options: { wallpaperId?: string } = {},
  ) {
    const current = scope.current;
    setLoading(options.wallpaperId || "image");
    setError("");
    try {
      const v = await send("importBackground", {
        ...options,
        projectId,
        revision,
      });
      if (!alive.current || scope.current !== current) return;
      if (v?.wallpaperSet) await apply({ wallpaperSet: v.wallpaperSet });
      else if (v?.assetId) await apply({ backgroundAssetId: v.assetId });
    } catch (e) {
      if (alive.current) setError(String(e).replace(/^Error:.*?Error: /, ""));
    } finally {
      if (alive.current) setLoading("");
    }
  }
  async function mutate(operation: PresetOperation) {
    setSaving(true);
    setError("");
    try {
      const v = await send("backgroundPresets", {
        revision: library.revision,
        operation,
      });
      if (v && alive.current) setLibrary(v);
      return !!v;
    } catch (e) {
      setError(String(e));
      const v = await send("backgroundPresets").catch(() => null);
      if (v && alive.current) setLibrary(v);
      return false;
    } finally {
      if (alive.current) setSaving(false);
    }
  }
  function valuePreset(id: string, presetName = name): BackgroundPreset {
    return {
      id,
      name: presetName.trim() || "Untitled",
      kind: tab === "color" ? "color" : "gradient",
      ...(tab === "color"
        ? { color: canvas.background }
        : { gradient: structuredClone(gradient) }),
    };
  }
  async function save(copy = false) {
    const id = copy || !chosen ? crypto.randomUUID() : chosen.id;
    const saved = await mutate({
      type: "save",
      preset: valuePreset(id, copy ? name + " copy" : name),
    });
    if (saved && alive.current) setPresetId(id);
  }
  function move(id: string, toId: string) {
    const to = library.presets.findIndex((p) => p.id === toId);
    if (to >= 0) void mutate({ type: "move", id, to });
  }
  function updateGradient(value: Partial<Gradient>) {
    void apply({ gradient: { ...structuredClone(gradient), ...value } });
  }
  function stop(index: number, value: Partial<Gradient["stops"][number]>) {
    const stops = gradient.stops
      .map((s, i) => (i === index ? { ...s, ...value } : s))
      .sort((a, b) => a.position - b.position);
    updateGradient({ stops });
  }
  return (
    <div className="background-picker">
      <div className="choice-tabs" aria-label="Background type">
        {["wallpaper", "gradient", "color", "image"].map((v) => (
          <button
            key={v}
            aria-pressed={tab === v}
            onClick={() => {
              cancelWallpaper();
              setTab(v);
              setPresetId("");
              setName(v === "color" ? "My colour" : "My gradient");
            }}
          >
            {v[0].toUpperCase() + v.slice(1)}
          </button>
        ))}
      </div>
      {tab === "wallpaper" && (
        <>
          <label className="control-row">
            Collection
            <select
              aria-label="Wallpaper collection"
              value={family}
              onChange={(e) => {
                setFamily(e.target.value);
                setExpanded(false);
              }}
            >
              {["All", ...wallpaperFamilies].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <div className="background-swatches premium-wallpapers">
            {(expanded ? designs : designs.slice(0, 35)).map((w) => (
              <button
                key={w.id}
                disabled={!!loading && !active.current}
                aria-label={w.family + " / " + w.name}
                title={w.family + " / " + w.name + (available.includes(w.id) ? "" : " · Download originals")}
                aria-pressed={(loading || canvas.wallpaperSet?.id) === w.id}
                onClick={() => void chooseWallpaper(w.id)}
              >
                <img
                  alt=""
                  loading="lazy"
                  src={`nami-media://premium-wallpaper/${w.id}/${format}`}
                />
                {loading === w.id ? <span className="swatch-progress">…</span>
                  : !available.includes(w.id) && <span className="swatch-download" aria-hidden="true">↓</span>}
              </button>
            ))}
          </div>
          {active.current && <button className="link-button" onClick={cancelWallpaper}>Cancel selection</button>}
          {designs.length > 35 && (
            <button
              className="background-show-more"
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show less" : `Show all ${designs.length}`}
            </button>
          )}
          {!!installed.length && (
            <details className="layout-disclosure">
              <summary>
                On this {words.computer} <span>{installed.length}</span>
              </summary>
              <p className="control-note">
                Local still images, copied into your project.
              </p>
              <div className="background-swatches">
                {installed.map((w) => (
                  <button
                    key={w.id}
                    disabled={!!loading}
                    title={w.name}
                    aria-label={words.computer + " wallpaper " + w.name}
                    onClick={() => importImage({ wallpaperId: w.id })}
                  >
                    {!failed[w.id] ? (
                      <img
                        alt=""
                        loading="lazy"
                        src={`nami-media://wallpaper/${w.id}`}
                        onError={() =>
                          setFailed((v) => ({ ...v, [w.id]: true }))
                        }
                      />
                    ) : (
                      <span aria-hidden="true">↻</span>
                    )}
                  </button>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      {tab === "gradient" && (
        <div className="gradient-editor">
          <div
            className="gradient-preview"
            style={{
              background: `${gradientStyle(gradient, 280, 100)} center / 100% 100% no-repeat`,
            }}
          />
          <label className="control-row">
            Type
            <select
              aria-label="Gradient type"
              value={gradient.type}
              onChange={(e) =>
                updateGradient({ type: e.target.value as Gradient["type"] })
              }
            >
              <option value="linear">Linear</option>
              <option value="radial">Radial</option>
            </select>
          </label>
          {gradient.type === "linear" ? (
            <label className="control-row">
              Angle
              <input
                aria-label="Gradient angle"
                type="number"
                min={0}
                max={360}
                value={gradient.angle}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (n >= 0 && n <= 360) updateGradient({ angle: n });
                }}
              />
              °
            </label>
          ) : (
            <div className="gradient-center">
              {(["x", "y"] as const).map((axis) => (
                <label key={axis}>
                  Center {axis}
                  <input
                    aria-label={"Gradient center " + axis}
                    type="range"
                    min={0}
                    max={100}
                    value={(gradient.center?.[axis] ?? 0.5) * 100}
                    onChange={(e) =>
                      updateGradient({
                        center: {
                          x: gradient.center?.x ?? 0.5,
                          y: gradient.center?.y ?? 0.5,
                          [axis]: Number(e.target.value) / 100,
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          )}
          <div className="gradient-stops">
            {gradient.stops.map((s, i) => (
              <div className="gradient-stop" key={i}>
                <ColorField
                  label={"Stop " + (i + 1)}
                  value={s.color}
                  change={(color) => stop(i, { color })}
                />
                <input
                  aria-label={"Stop " + (i + 1) + " position"}
                  title="Position (%)"
                  type="number"
                  min={0}
                  max={100}
                  value={Math.round(s.position * 100)}
                  onChange={(e) => {
                    const p = Number(e.target.value) / 100;
                    if (p >= 0 && p <= 1) stop(i, { position: p });
                  }}
                />
                <span>%</span>
                <button
                  aria-label={"Remove stop " + (i + 1)}
                  disabled={gradient.stops.length <= 2}
                  onClick={() =>
                    updateGradient({
                      stops: gradient.stops.filter((_, n) => n !== i),
                    })
                  }
                >
                  ×
                </button>
              </div>
            ))}
          </div>
          <div className="preset-actions">
            <button
              disabled={gradient.stops.length >= 16}
              onClick={() =>
                updateGradient({
                  stops: [
                    ...gradient.stops,
                    { color: "#FFFFFF", position: 0.5 },
                  ].sort((a, b) => a.position - b.position),
                })
              }
            >
              Add stop
            </button>
            <button
              onClick={() =>
                updateGradient({
                  stops: gradient.stops
                    .map((s) => ({ ...s, position: 1 - s.position }))
                    .reverse(),
                })
              }
            >
              Reverse
            </button>
          </div>
        </div>
      )}
      {tab === "color" && (
        <div className="solid-editor">
          <ColorField
            value={canvas.background}
            label="Background colour"
            change={(background) => void apply({ background })}
          />
        </div>
      )}
      {(tab === "gradient" || tab === "color") && (
        <>
          <p className="control-note">
            Saved {tab === "color" ? "colours" : "gradients"}
          </p>
          <div className="background-swatches saved-background-presets">
            {presets.map((p) => (
              <button
                key={p.id}
                disabled={saving}
                draggable={!saving}
                title={p.name}
                aria-label={p.name}
                aria-pressed={p.id === presetId}
                style={{
                  background:
                    p.kind === "color"
                      ? p.color
                      : `${gradientStyle(p.gradient!, 80, 80)} center / 100% 100% no-repeat`,
                }}
                onDragStart={(e) => e.dataTransfer.setData("text/plain", p.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData("text/plain");
                  if (presets.some((v) => v.id === id)) move(id, p.id);
                }}
                onClick={() => {
                  setPresetId(p.id);
                  setName(p.name);
                  void apply(
                    p.kind === "color"
                      ? { background: p.color }
                      : { gradient: structuredClone(p.gradient!) },
                  );
                }}
              />
            ))}
          </div>
          <label className="preset-name">
            Preset name
            <input
              aria-label="Background preset name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="preset-actions">
            <button
              disabled={saving || !name.trim()}
              onClick={() => {
                setPresetId("");
                const id = crypto.randomUUID();
                void mutate({ type: "save", preset: valuePreset(id) }).then(
                  (saved) => {
                    if (saved && alive.current) setPresetId(id);
                  },
                );
              }}
            >
              Save new
            </button>
            {chosen && (
              <>
                <button
                  disabled={saving || !name.trim()}
                  onClick={() => save()}
                >
                  Update
                </button>
                <button disabled={saving} onClick={() => save(true)}>
                  Duplicate
                </button>
                <button
                  disabled={saving}
                  onClick={() => {
                    void mutate({ type: "delete", id: chosen.id });
                    setPresetId("");
                  }}
                >
                  Delete
                </button>
                <button
                  aria-label="Move preset earlier"
                  disabled={saving || presets[0]?.id === chosen.id}
                  onClick={() =>
                    move(
                      chosen.id,
                      presets[presets.findIndex((p) => p.id === chosen.id) - 1]
                        .id,
                    )
                  }
                >
                  ←
                </button>
                <button
                  aria-label="Move preset later"
                  disabled={saving || presets.at(-1)?.id === chosen.id}
                  onClick={() =>
                    move(
                      chosen.id,
                      presets[presets.findIndex((p) => p.id === chosen.id) + 1]
                        .id,
                    )
                  }
                >
                  →
                </button>
              </>
            )}
          </div>
        </>
      )}
      {tab === "image" && (
        <>
          {canvas.backgroundAssetId && (
            <img
              className="current-background"
              src={
                "nami-media://asset/" +
                encodeURIComponent(canvas.backgroundAssetId)
              }
              alt="Current background"
            />
          )}
          <button
            className="background-import"
            disabled={!!loading}
            onClick={() => importImage()}
          >
            {loading ? "Preparing image…" : "Choose background image…"}
          </button>
        </>
      )}
      {loading && (
        <p className="control-note" role="status">
          Preparing background…
        </p>
      )}
      {error && (
        <p className="control-error" role="alert">
          {error}
        </p>
      )}
      {covered && (
        <p className="control-note">
          Background is covered by the current fullscreen layout. Choose Inset
          to reveal it.
        </p>
      )}
    </div>
  );
}
