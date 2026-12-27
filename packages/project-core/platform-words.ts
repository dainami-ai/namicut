/** What this computer calls its own things. Shared by the app and its pages; Mac wording is the default. */
export function wordsFor(platform: string) {
  if (/^win/i.test(platform))
    return { computer: "PC", files: "File Explorer", trash: "Recycle Bin", keys: "Windows key storage", system: "Windows", settings: "Windows Settings" };
  if (/^linux/i.test(platform))
    return { computer: "computer", files: "Files", trash: "Trash", keys: "system keyring", system: "The system", settings: "system settings" };
  return { computer: "Mac", files: "Finder", trash: "Trash", keys: "Mac keychain", system: "macOS", settings: "System Settings" };
}
export const words = wordsFor(globalThis.process?.platform ?? globalThis.navigator?.platform ?? "");
