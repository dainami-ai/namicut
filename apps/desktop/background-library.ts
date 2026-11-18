import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  atomic,
  confined,
  type ProjectStore,
} from "../../packages/project-core/store";
import {
  changePresets,
  starterBackgroundLibrary,
  validatePreset,
  wallpaperFormats,
  type BackgroundLibrary,
  type PresetOperation,
  type WallpaperSelection,
} from "../../packages/project-core/backgrounds";
import { premiumWallpapers } from "../../packages/project-core/wallpaper-library";

let writes: Promise<unknown> = Promise.resolve();
export function backgroundPresets(
  root: string,
  revision?: number,
  operation?: PresetOperation,
): Promise<BackgroundLibrary> {
  const task = writes
    .catch(() => {})
    .then(async () => {
      const folder = path.join(root, ".nami-editor");
      await fs.mkdir(folder, { recursive: true });
      await confined(root, folder);
      const file = path.join(folder, "background-presets.json");
      let library: BackgroundLibrary;
      try {
        library = JSON.parse(
          await fs.readFile(await confined(root, file), "utf8"),
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        library = starterBackgroundLibrary();
      }
      if (
        !Number.isSafeInteger(library.revision) ||
        !Array.isArray(library.presets) ||
        library.presets.length > 500
      )
        throw new Error("Invalid background preset library");
      library.presets.forEach(validatePreset);
      if (operation) {
        if (revision !== library.revision)
          throw new Error("Presets changed. Reload the library and try again.");
        library = changePresets(library, operation);
        await atomic(file, library);
      }
      return library;
    });
  writes = task;
  return task;
}
export async function bundledWallpaperFile(
  root: string,
  id: string,
  format: string,
  thumbnail = false,
) {
  const design = premiumWallpapers.find((w) => w.id === id);
  if (!design || !wallpaperFormats.includes(format as any))
    throw new Error("Wallpaper not found");
  const variant = design.variants[format as keyof typeof design.variants];
  const file = await confined(
    root,
    path.join(root, thumbnail ? variant.thumbnail : variant.file),
  );
  if (!thumbnail) {
    const hash = createHash("sha256")
      .update(await fs.readFile(file))
      .digest("hex");
    if (hash !== variant.sha256)
      throw new Error(
        "Wallpaper file is damaged. Reinstall the wallpaper library.",
      );
  }
  return file;
}
export async function importWallpaper(
  store: ProjectStore,
  root: string,
  id: string,
  projectId: string,
  revision: number,
): Promise<WallpaperSelection> {
  const design = premiumWallpapers.find((w) => w.id === id);
  if (!design) throw new Error("Wallpaper not found");
  if (store.project?.id !== projectId || store.project.revision !== revision)
    throw new Error("Project changed. Select the wallpaper again.");
  const files = await Promise.all(
    wallpaperFormats.map((f) => bundledWallpaperFile(root, id, f)),
  );
  if (store.project?.id !== projectId) throw new Error("Project changed");
  const previous = new Set(store.project.assets.map((a) => a.id));
  await store.importFiles(files, revision, { trusted: true, insert: false });
  const imported = store.project!.assets.filter((a) => !previous.has(a.id));
  if (imported.length !== 4) throw new Error("Wallpaper import was incomplete");
  return {
    id,
    version: design.version,
    assets: Object.fromEntries(
      wallpaperFormats.map((f, i) => [f, imported[i].id]),
    ) as WallpaperSelection["assets"],
  };
}
