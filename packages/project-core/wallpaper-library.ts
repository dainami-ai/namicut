import catalogue from "../../assets/wallpapers/catalogue.json";
import type { WallpaperFormat } from "./backgrounds";
export type WallpaperVariant = {
  file: string;
  thumbnail: string;
  width: number;
  height: number;
  sha256: string;
  bytes: number;
};
export type WallpaperDesign = {
  id: string;
  name: string;
  family: string;
  version: number;
  variants: Record<WallpaperFormat, WallpaperVariant>;
};
export const premiumWallpapers = catalogue.designs as WallpaperDesign[];
/** Background of new projects: one design from the premium library above. */
export const DEFAULT_WALLPAPER = "graphite-06";
export const wallpaperFamilies = [
  "Prism",
  "Graphite",
  "Solstice",
  "Radiant",
  "Opal",
  "Tidal",
];
