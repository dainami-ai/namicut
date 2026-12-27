/** `next`, but every part that did not change is the very object from `prev` (and `prev` itself when nothing changed). */
export function sameParts<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (typeof prev !== "object" || typeof next !== "object" || !prev || !next || Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(next)) {
    const old = prev as unknown[];
    let same = old.length === next.length;
    // A cut adds or drops items in the middle: match them by id, not by place.
    const byId = old.length && typeof (old[0] as any)?.id === "string" ? new Map(old.map((v: any) => [v?.id, v])) : null;
    const out = next.map((v, i) => {
      const mate = old[i], from = byId && (mate as any)?.id !== (v as any)?.id ? byId.get((v as any)?.id) : mate;
      const kept = sameParts(from, v);
      if (kept !== mate) same = false;
      return kept;
    });
    return (same ? prev : out) as T;
  }
  const a = prev as Record<string, unknown>, b = next as Record<string, unknown>, keys = Object.keys(b);
  let same = Object.keys(a).filter((k) => a[k] !== undefined).length === keys.filter((k) => b[k] !== undefined).length;
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    out[k] = sameParts(a[k], b[k]);
    if (out[k] !== a[k]) same = false;
  }
  return (same ? prev : out) as T;
}
