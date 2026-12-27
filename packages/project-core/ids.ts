/** New ids for clips, captions and cuts. */
let source: (() => string) | null = null;
export const newId = () => source ? source() : globalThis.crypto.randomUUID();

/**
 * Runs an edit whose new ids come from `seed` (a UUID). The editor window and the main process both apply a cut with
 * the same seed, so the clip the user already sees and the saved one are the same clip.
 */
export function withIds<T>(seed: string, run: () => T): T {
  const before = source, head = seed.slice(0, 24), tail = parseInt(seed.slice(24), 16);
  let n = 0;
  source = () => head + ((tail + n++) % 2 ** 48).toString(16).padStart(12, "0");
  try { return run(); } finally { source = before; }
}
export const isEditId = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
