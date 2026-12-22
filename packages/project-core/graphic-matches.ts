import type { Clip, Motion, Project } from "./index";

export type GraphicStyle = {
  type: "graphicStyle";
  projectId: string;
  reviewedRevision: number;
  exclude?: string[];
  clipId: string;
  clipIds: string[];
  parameters: Motion["parameters"];
};

// Only pack-authored presentation switches. Never infer intent from a title, a path or a number.
function controls(m: Motion) {
  return m.package!.variables.filter(d =>
    (d.id.startsWith("style_") && ["enum", "boolean", "color"].includes(d.type)) ||
    (d.id === "accent" && d.type === "color") ||
    (d.type === "number" && (d.id === "style_size" ||
      (d.id === "size" && m.templateId?.startsWith("private:") && /:(heading|result)$/.test(m.templateId)))));
}

export function graphicSettings(m: Motion) {
  return Object.fromEntries(controls(m).map(d => [d.id, m.parameters[d.id] ?? d.default])
    .filter(([, value]) => value !== undefined)) as Motion["parameters"];
}

export function graphicFingerprint(m: Motion) {
  const pkg = m.package!;
  return JSON.stringify([m.templateId, m.templateVersion, pkg.targetId, pkg.entry, pkg.scripts,
    pkg.files.map(f => [f.path, f.libraryHash ?? f.hash]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0), controls(m)]);
}

function placement(c: Clip) {
  return JSON.stringify([c.rect, c.fit, c.crop, c.appearance]);
}

export function validateGraphicStyle(m: Motion, parameters: Motion["parameters"]) {
  const switches = controls(m);
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters) || !Object.keys(parameters).length)
    throw new Error("Provide the new graphic style settings");
  for (const [key, value] of Object.entries(parameters)) {
    const d = switches.find(v => v.id === key);
    if (!d || !(d.type === "number" ? typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 1080 :
      d.type === "boolean" ? typeof value === "boolean" :
      d.type === "enum" ? typeof value === "string" && d.options?.some(o => o.value === value) :
      typeof value === "string" && /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)))
      throw new Error("Invalid or unsupported graphic style control: " + key);
  }
}

export function graphicMatches(p: Project, clipId: string, parameters: Motion["parameters"], exclude: string[] = []) {
  const ids = new Set(p.clips.map(c => c.id));
  if (!Array.isArray(exclude) || exclude.some(id => !ids.has(id)))
    throw new Error("Check the excluded clip IDs.");
  const excluded = new Set(exclude);
  const motions = new Map(p.motions.map(m => [m.id, m]));
  const anchor = p.clips.find(c => c.id === clipId);
  const source = anchor?.motionId && motions.get(anchor.motionId);
  if (!anchor || !source || !source.templateId || !source.templateVersion || !source.package?.sourceId || !source.package.files.length || source.media?.length)
    throw new Error("Choose a pinned graphic without embedded media");
  const switches = controls(source);
  validateGraphicStyle(source, parameters);
  const current = graphicSettings(source);
  // When pointing at a corrected example, only propagate to instances still at the previous defaults.
  const previous = { ...current };
  for (const [key, value] of Object.entries(parameters))
    if (current[key] === value && source.graphicBase && Object.hasOwn(source.graphicBase, key))
      previous[key] = source.graphicBase[key];
  const signature = graphicFingerprint(source);
  const hidden = new Set(p.tracks.filter(t => t.hidden).map(t => t.id));
  const candidates = [];
  for (const c of p.clips) {
    const m = c.motionId && motions.get(c.motionId);
    if (!m || (m.templateId !== source.templateId && m.package?.sourceId !== source.package.sourceId)) continue;
    const blocked = m.package?.sourceId !== source.package.sourceId ? "Different or unavailable source"
      : graphicFingerprint(m) !== signature ? "Different version or dependencies"
      : hidden.has(c.trackId) ? "Hidden track"
      : c.needsSync?.length ? "Needs sync"
      : m.media?.length || c.bindings?.length ? "Embedded media or bindings"
      : placement(c) !== placement(anchor) ? "Different placement" : undefined;
    if (c.id === clipId && blocked) throw new Error(blocked);
    const settings = blocked ? {} : graphicSettings(m);
    const reason = blocked ?? (excluded.has(c.id) ? "Excluded"
      : Object.entries(parameters).every(([k, value]) => settings[k] === value) ? "Already applied"
      : c.id !== clipId && switches.some(d => settings[d.id] !== previous[d.id]) ? "Different style settings"
      : undefined);
    candidates.push({ clipId: c.id, start: c.start, duration: c.duration, reason, settings });
  }
  const clipIds = candidates.filter(c => !c.reason).map(c => c.clipId);
  const command: GraphicStyle = { type: "graphicStyle", projectId: p.id, reviewedRevision: p.revision, clipId, clipIds, parameters, exclude };
  return { revision: p.revision, current, previous, controls: switches, candidates, command };
}

/** Operates only on the reducer's private copy. Recheck every target before changing any. */
export function applyGraphicStyle(p: Project, cmd: GraphicStyle, newId: () => string) {
  if (cmd.projectId !== p.id || cmd.reviewedRevision !== p.revision) throw new Error("Project changed. Check graphic matches again.");
  const allowed = new Set(graphicMatches(p, cmd.clipId, cmd.parameters, cmd.exclude).command.clipIds);
  if (!Array.isArray(cmd.clipIds) || !cmd.clipIds.length || new Set(cmd.clipIds).size !== cmd.clipIds.length ||
    cmd.clipIds.some(id => !allowed.has(id))) throw new Error("Invalid graphic matches. Check the selection again.");
  const selected = new Set(cmd.clipIds);
  const untouched = new Set(p.clips.filter(c => !selected.has(c.id)).map(c => c.motionId));
  const originals = new Map(p.motions.map(m => [m.id, m]));
  const changed = new Map<string, Motion>();
  for (const c of p.clips) {
    if (!c.motionId || !selected.has(c.id)) continue;
    const id = c.motionId;
    let m = changed.get(id);
    if (!m) {
      m = originals.get(id)!;
      if (untouched.has(id)) {
        m = { ...structuredClone(m), id: newId() };
        p.motions.push(m);
      }
      m.parameters = { ...m.parameters, ...cmd.parameters };
      m.revision++;
      changed.set(id, m);
    }
    c.motionId = m.id;
  }
}
