import type { LibraryItem } from "./catalogue";

export const categories = ["Founder tutorial", "SaaS launch", "Product walkthrough", "Story with numbers", "Short form"];
export type BrowseFilters = {
  section?: "assets" | "skills" | "styles";
  category?: string;
  source?: "local" | "community";
  assetType?: string;
  includeParts?: boolean;
};

export function audioFile(i: LibraryItem) {
  return i.kind === "material" && /\.(mp3|wav|m4a)$/i.test(i.path);
}

export function assetType(i: LibraryItem) {
  if (audioFile(i)) return i.tags.includes("music") ? "music" : "audio";
  if (i.kind === "graphic" && i.tags.includes("transition")) return "transition";
  return i.kind;
}

export function browseMatch(i: LibraryItem, filters: BrowseFilters, community: boolean) {
  if (filters.source && (filters.source === "community") !== community) return false;
  if (filters.section === "assets") {
    if (i.kind === "style" || i.kind === "instruction") return false;
    if (!filters.includeParts && i.styles.length && i.kind !== "material") return false;
    if (filters.assetType && assetType(i) !== filters.assetType) return false;
  }
  if (filters.section === "skills" && (i.kind !== "instruction" || (!filters.includeParts && i.styles.length))) return false;
  if (filters.section === "styles" && i.kind !== "style") return false;
  if (!filters.category) return true;
  const slug = (s: string) => s.trim().toLowerCase().replace(/[ _]+/g, "-");
  return i.kind === "style" && [i.name, i.itemId, ...i.tags].some(tag => slug(tag) === slug(filters.category!));
}
