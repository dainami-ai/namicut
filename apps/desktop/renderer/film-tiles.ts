/** Timeline thumbnails, kept by source time. A tile is read from its video once: trimming, scrolling, zooming and
 * reopening a project show it again without opening the file. While an edge is dragged nothing is read at all. */
export const TILE_WIDTH = 90, TILE_HEIGHT = 44;
/** `key` names the file's content; `url` is asked when reading starts (a light preview copy may be ready by then). */
export type FilmSource = { key: string; url: () => string };
type Listener = { tile: () => void; failed: () => void };
type Reader = { source: FilmSource; wanted: Map<number, Set<Listener>>; video?: HTMLVideoElement; running: boolean; idle?: number };

/** Tiles kept in memory (about 16 KB each) and on disk (about 2 KB each). */
const MEMORY = 3000, DISK = 40000, READERS = 2, IDLE_MS = 8000;
const tiles = new Map<string, Map<number, ImageBitmap>>();
const order: [string, number][] = [];
const readers = new Map<string, Reader>();
let held = 0, wake = 0;

/** The source time a tile shows. Rounded to a power of two below the tile's length, so nearby zooms share tiles. */
export function tileTime(centre: number, span: number) {
  const grid = 2 ** Math.floor(Math.log2(Math.max(1, span)));
  return Math.max(0, Math.round(centre / grid) * grid);
}
/** The strip's tiles in view. `anchor` is the source time tile 0 starts at: it stays put while the left edge moves, so
 * tiles stay on their footage. All in µs of source time except `x` and `from`/`to` (px from the clip's left edge). */
export function filmTiles(o: { anchor: number; start: number; rate: number; zoom: number; width: number; from: number; to: number; duration?: number }) {
  const perPixel = (1e6 / o.zoom) * o.rate, span = TILE_WIDTH * perPixel, shift = (o.anchor - o.start) / perPixel;
  const from = Math.max(0, o.from), to = Math.min(o.width, o.to), out: { x: number; time: number }[] = [];
  if (to <= from) return out;
  const last = Math.max(0, (o.duration ?? Infinity) - 2000);
  for (let k = Math.floor((from - shift) / TILE_WIDTH); k * TILE_WIDTH + shift < to; k++) {
    const x = k * TILE_WIDTH + shift, centre = Math.min(o.width - 0.5, Math.max(0.5, x + TILE_WIDTH / 2));
    out.push({ x, time: Math.min(last, tileTime(o.start + centre * perPixel, span)) });
  }
  return out;
}

/** The tile at `time`, else the closest one within `reach` (shown until the right one is read). */
export function tileAt(key: string, time: number, reach: number) {
  const own = tiles.get(key);
  if (!own) return undefined;
  const exact = own.get(time);
  if (exact) return exact;
  let best: ImageBitmap | undefined, gap = reach;
  for (const [t, tile] of own) if (Math.abs(t - time) <= gap) { best = tile; gap = Math.abs(t - time); }
  return best;
}
function keep(key: string, time: number, tile: ImageBitmap) {
  let own = tiles.get(key);
  if (!own) tiles.set(key, (own = new Map()));
  if (!own.has(time)) order.push([key, time]);
  own.set(time, tile);
  while (order.length > MEMORY) {
    const [k, t] = order.shift()!;
    tiles.get(k)?.delete(t);
  }
}

let disk: Promise<IDBDatabase | null> | undefined;
const openDisk = () => (disk ??= new Promise((done) => {
  try {
    const open = indexedDB.open("film-tiles", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("tiles");
    open.onerror = () => done(null);
    open.onsuccess = () => {
      const store = open.result.transaction("tiles", "readwrite").objectStore("tiles"), count = store.count();
      count.onsuccess = () => { if (count.result > DISK) store.clear(); };
      done(open.result);
    };
  } catch { done(null); }
}));
async function fromDisk(key: string, times: number[]) {
  const db = await openDisk();
  if (!db) return;
  const store = db.transaction("tiles").objectStore("tiles");
  await Promise.all(times.map((t) => new Promise<void>((done) => {
    const get = store.get(`${key}|${t}`);
    get.onerror = () => done();
    get.onsuccess = () => {
      if (!(get.result instanceof Blob)) return done();
      createImageBitmap(get.result).then((tile) => keep(key, t, tile)).catch(() => {}).finally(done);
    };
  })));
}
async function toDisk(key: string, time: number, canvas: OffscreenCanvas) {
  const [db, blob] = await Promise.all([openDisk(), canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 })]);
  db?.transaction("tiles", "readwrite").objectStore("tiles").put(blob, `${key}|${time}`);
}

function close(r: Reader) {
  clearTimeout(r.idle);
  if (r.video) { r.video.removeAttribute("src"); r.video.load(); r.video = undefined; }
}
const settle = (r: Reader, time: number, how: keyof Listener) => {
  const waiting = r.wanted.get(time);
  r.wanted.delete(time);
  waiting?.forEach((l) => l[how]());
};
const loaded = (video: HTMLVideoElement, event: string) => new Promise<void>((done, fail) => {
  video.addEventListener(event, () => done(), { once: true });
  video.addEventListener("error", () => fail(new Error("unreadable")), { once: true });
});
async function read(r: Reader) {
  const { key, url } = r.source;
  await fromDisk(key, [...r.wanted.keys()].filter((t) => !tiles.get(key)?.has(t)));
  for (const t of [...r.wanted.keys()]) if (tiles.get(key)?.has(t)) settle(r, t, "tile");
  while (r.wanted.size && !held) {
    if (!r.video) {
      const video = document.createElement("video");
      video.muted = true; video.preload = "auto";
      r.video = video;
      const ready = loaded(video, "loadeddata");
      video.src = url();
      await ready;
    }
    const video = r.video, time = r.wanted.keys().next().value;
    if (time === undefined) break;
    const at = Math.max(0, Math.min(video.duration - 0.002, time / 1e6));
    if (Math.abs(video.currentTime - at) >= 0.001 || video.readyState < 2) {
      const sought = loaded(video, "seeked");
      video.currentTime = at;
      await sought;
    }
    const canvas = new OffscreenCanvas(TILE_WIDTH, TILE_HEIGHT), scale = Math.max(TILE_WIDTH / video.videoWidth, TILE_HEIGHT / video.videoHeight);
    const w = TILE_WIDTH / scale, h = TILE_HEIGHT / scale;
    canvas.getContext("2d")!.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, TILE_WIDTH, TILE_HEIGHT);
    keep(key, time, await createImageBitmap(canvas));
    void toDisk(key, time, canvas).catch(() => {});
    settle(r, time, "tile");
  }
}
function pump() {
  if (held) return;
  let running = [...readers.values()].filter((r) => r.running).length;
  for (const r of readers.values()) {
    if (running >= READERS) return;
    if (r.running || !r.wanted.size) continue;
    r.running = true; running++;
    clearTimeout(r.idle);
    read(r).catch(() => {
      close(r);
      for (const t of [...r.wanted.keys()]) settle(r, t, "failed");
    }).finally(() => {
      r.running = false;
      r.idle = window.setTimeout(() => { if (!r.running) { close(r); if (!r.wanted.size) readers.delete(r.source.key); } }, IDLE_MS);
      pump();
    });
  }
}
/** Ask for the tiles that are not in memory yet. Returns a cancel. */
export function wantTiles(source: FilmSource, times: number[], on: Listener) {
  const missing = times.filter((t) => !tiles.get(source.key)?.has(t));
  if (!missing.length) return () => {};
  let r = readers.get(source.key);
  if (!r) readers.set(source.key, (r = { source, wanted: new Map(), running: false }));
  const reader = r;
  for (const t of missing) {
    const waiting = reader.wanted.get(t) ?? new Set();
    waiting.add(on);
    reader.wanted.set(t, waiting);
  }
  queueMicrotask(pump);
  return () => {
    for (const t of missing) {
      const waiting = reader.wanted.get(t);
      waiting?.delete(on);
      if (waiting && !waiting.size) reader.wanted.delete(t);
    }
  };
}
/** Nothing is read between hold and release (an edge or a clip is being dragged). */
export function holdFilm() {
  held++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    // The edit lands first; the few new tiles follow.
    window.setTimeout(() => { held--; clearTimeout(wake); wake = window.setTimeout(pump, 0); }, 150);
  };
}
