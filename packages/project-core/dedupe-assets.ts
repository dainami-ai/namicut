import type { Asset, Project } from "./index";

/**
 * Older builds added a new asset every time a pinned style sound was placed, all pointing at the same file
 * inside the project. Merges asset records that share a project file and kind (and take/offset) into the first
 * one, and points every reference (clips, captions, words, takes, layouts …) at the kept id.
 * Returns the dropped id → kept id map (empty when nothing changed). Mutates `p`.
 */
export function dedupeAssets(p: Project): Map<string, string> {
  const kept = new Map<string, Asset>(), merged = new Map<string, string>();
  for (const a of p.assets) {
    if (a.linked || !a.path) continue;
    const key = [a.path, a.kind, a.takeId ?? "", a.offset ?? 0].join("\u0000");
    const first = kept.get(key);
    if (first) merged.set(a.id, first.id);
    else kept.set(key, a);
  }
  if (!merged.size) return merged;
  p.assets = p.assets.filter((a) => !merged.has(a.id));
  // Asset ids are unique UUID-like strings: any string value equal to a dropped id is a reference to it.
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return merged.get(v) ?? v;
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = walk(v[i]);
      return v;
    }
    if (v && typeof v === "object") for (const k of Object.keys(v)) (v as any)[k] = walk((v as any)[k]);
    return v;
  };
  for (const k of Object.keys(p) as (keyof Project)[]) if (k !== "assets" && k !== "id" && k !== "name") walk(p[k]);
  // A take listing the same file twice after the merge keeps it once.
  for (const t of p.takes) t.assetIds = [...new Set(t.assetIds)];
  return merged;
}
