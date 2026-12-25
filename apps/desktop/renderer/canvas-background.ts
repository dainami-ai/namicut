import type { LayoutSegment, Project } from "../../../packages/project-core/index";
import { backgroundAsset, backgroundFields } from "../../../packages/project-core/backgrounds";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";
import { backdropStyle } from "../../../packages/project-core/visuals";

export function canvasBackground(canvas: Project["canvas"], draft?: string, layout?: LayoutSegment) {
  if (draft && !backgroundFields.some(key => layout?.[key] !== undefined)) return `url("${draft}")`;
  if (backgroundAsset(canvas))
    return `url("nami-media://asset/${encodeURIComponent(backgroundAsset(canvas)!)}")`;
  if (canvas.wallpaperId)
    return `url("${wallpaperDataURL(canvas.wallpaperId)}")`;
  return backdropStyle(canvas);
}
