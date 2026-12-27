type Listener = { hear: (event: any) => void };
const listeners = new Set<Listener>();
let stop: (() => void) | null = null;

/**
 * Hears everything the app sends this window. The window listens to the app once, here: each listener on the bridge
 * gets its own copy of the event, and an edit's event holds the whole project. The event is shared, so only read it.
 */
export function onApp(hear: (event: any) => void): () => void {
  const listener = { hear };
  listeners.add(listener);
  stop ??= window.nami.subscribe((event: any) => {
    for (const l of [...listeners]) if (listeners.has(l)) try { l.hear(event); } catch (e) { reportError(e); }
  });
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { stop?.(); stop = null; }
  };
}
