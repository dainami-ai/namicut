// Export of zooms and the redrawn cursor for one piece of a screen clip. The graph never grows
// with frames: the per-frame values (zoom crop, cursor and ring sprite and position) come from
// the shared evaluator and are fed by sendcmd files; cursor pictures come from one sprite atlas
// (+1 input). The source is read at full resolution, the cursor drawn in source pixels, and the
// zoomed part scaled once to the box, which keeps zoomed text sharp.
import sharp from "sharp";
import { promises as fs, writeFileSync } from "node:fs";
import path from "node:path";
import type { Clip, Project, Rect } from "../project-core/index";
import { uid } from "../project-core/index";
import { cursorStyleOf, pixelsPerPoint, ringShape, RING_SECONDS, PRESS_SCALE, type CursorTrack, type CursorType } from "../project-core/cursor-data";
import { CURSOR_ART, ringSVG } from "../project-core/cursor-art";
import { cursorTrack, timelineCursor, zoomStateAt, zoomedCrop } from "../project-core/zooms";
import { layoutStateAt, bubbleAnchor, isPortrait } from "../project-core/layout-kinds";

/** Output frame indices [first, end) of a piece on the export's frame grid (frame k at offset + k/fps). */
export function pieceFrames(start: number, end: number, offset: number, fps: number) {
  const k = (t: number) => Math.ceil(((t - offset) / 1e6 - 5e-7) * fps);
  return { first: Math.max(0, k(start)), end: Math.max(0, k(end)) };
}
const frameTime = (k: number, offset: number, fps: number) => offset + Math.round((k * 1e6) / fps);
// FFmpeg parses the graph quotes first and the sendcmd option escapes second.
function escapeFile(file: string): string {
  const option = file.split(path.sep).join("/").replace(/[\\':]/g, "\\$&");
  return option.replace(/'/g, "'\\''");
}

type Cell = { x: number; y: number; hx: number; hy: number };
type Atlas = { file: string; cursorSize: number; ringSize: number; cursors: Map<string, Cell>; rings: Cell[] };
const atlases = new Map<string, Promise<Atlas>>();
const ALPHA_LEVELS = 8;
const cursorKey = (c: CursorType, pressed: boolean, alpha: number) => `${c.type}|${c.image || ""}|${pressed ? 1 : 0}|${alpha}`;

async function rasterize(svgOrFile: string | Buffer, w: number, h: number, alpha = 1) {
  const img = sharp(typeof svgOrFile === "string" ? Buffer.from(svgOrFile) : svgOrFile, { density: 600 })
    .resize(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), { fit: "fill" }).ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  if (alpha < 1) for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i] * alpha);
  return { data, width: info.width, height: info.height };
}
/**
 * One PNG with every cursor picture this export needs (each type, pressed, faded levels when
 * Hide when still is on) and the ring's frames. Cells are fixed-size so one crop picks any of them.
 */
async function buildAtlas(track: CursorTrack, folder: string | undefined, p: Project, fps: number, cache: string): Promise<Atlas> {
  const style = cursorStyleOf(p), ppp = pixelsPerPoint(track), size = style.size;
  const types = [...new Map([{ type: "arrow" } as CursorType, ...track.types.map((t) => t.cursor)].map((c) => [c.type + "|" + (c.image || ""), c])).values()];
  const alphas = style.hideWhenStill ? Array.from({ length: ALPHA_LEVELS }, (_, i) => (i + 1) / ALPHA_LEVELS) : [1];
  const drawings: { key: string; pixels: Awaited<ReturnType<typeof rasterize>>; hx: number; hy: number }[] = [];
  for (const c of types) {
    const art = CURSOR_ART[c.type];
    let source: string | Buffer = art?.svg ?? CURSOR_ART.arrow.svg, box = { w: 32, h: 32 }, hot = art?.hotspot ?? CURSOR_ART.arrow.hotspot;
    if (!art && c.image && c.size && folder) {
      try {
        source = await fs.readFile(path.join(folder, c.image));
        box = { w: c.size.width, h: c.size.height };
        hot = c.hotspot || { x: 0, y: 0 };
      } catch {}
    }
    for (const pressed of [false, true]) {
      const k = (size / 32) * (pressed ? PRESS_SCALE : 1) * ppp;
      for (const a of alphas)
        drawings.push({ key: cursorKey(c, pressed, a), pixels: await rasterize(source, box.w * k, box.h * k, a), hx: hot.x * k, hy: hot.y * k });
    }
  }
  const pad = 2;
  const cursorSize = Math.ceil(Math.max(...drawings.map((d) => Math.max(d.pixels.width, d.pixels.height)))) + 2 * pad;
  const ringSide = Math.ceil(((size * 100) / 46) * ppp);
  const ringCount = Math.max(1, Math.ceil(RING_SECONDS * fps));
  const rings = [];
  for (let j = 0; j < ringCount; j++) {
    const r = ringShape(j / ringCount);
    rings.push(await rasterize(ringSVG(r.radius, r.opacity), ringSide, ringSide));
  }
  const perRow = 16, cursorRows = Math.ceil(drawings.length / perRow), ringRows = Math.ceil(ringCount / perRow);
  const width = perRow * Math.max(cursorSize, ringSide), height = cursorRows * cursorSize + ringRows * ringSide;
  const atlas = Buffer.alloc(width * height * 4);
  const blit = (src: { data: Buffer; width: number; height: number }, x0: number, y0: number) => {
    for (let y = 0; y < src.height; y++) src.data.copy(atlas, ((y0 + y) * width + x0) * 4, y * src.width * 4, (y + 1) * src.width * 4);
  };
  const cursors = new Map<string, Cell>();
  drawings.forEach((d, i) => {
    const x = (i % perRow) * cursorSize, y = Math.floor(i / perRow) * cursorSize;
    blit(d.pixels, x + pad, y + pad);
    cursors.set(d.key, { x, y, hx: pad + d.hx, hy: pad + d.hy });
  });
  const ringCells: Cell[] = rings.map((r, j) => {
    const x = (j % perRow) * ringSide, y = cursorRows * cursorSize + Math.floor(j / perRow) * ringSide;
    blit(r, x, y);
    return { x, y, hx: ringSide / 2, hy: ringSide / 2 };
  });
  const file = path.join(cache, `cursor-atlas-${uid()}.png`);
  await sharp(atlas, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 3 }).toFile(file);
  return { file, cursorSize, ringSize: ringSide, cursors, rings: ringCells };
}
function atlasFor(track: CursorTrack, folder: string | undefined, p: Project, fps: number, cache: string) {
  const key = JSON.stringify([track.assetId, cursorStyleOf(p).size, cursorStyleOf(p).hideWhenStill, fps, cache]);
  let a = atlases.get(key);
  if (!a) {
    a = buildAtlas(track, folder, p, fps, cache);
    atlases.set(key, a);
    a.catch(() => atlases.delete(key));
    if (atlases.size > 16) atlases.delete(atlases.keys().next().value!);
  }
  return a;
}

export type ZoomPiecePlan = {
  /** Extra FFmpeg input (the sprite atlas), if the cursor is drawn. */
  atlas?: string;
  /** Builds the filters from the source label to a picture of the box size `box` (still in source format until `format=rgba`). */
  /** Without `box` (glides): only the cursor is drawn, frames on the grid, ending at `zfit<tag>`. */
  filters: (input: string, atlasInput: number | undefined, tag: string, timing: string, box?: { width: number; height: number }, fit?: Clip["fit"]) => string[];
  /** Output frame index of the piece's first frame. */
  first: number;
};
/**
 * Plans zoom + cursor for one fixed piece of a screen clip, or returns null when neither changes
 * anything there (the old path then runs unchanged).
 */
export async function planZoomPiece(o: {
  p: Project; clip: Clip; base: Rect | undefined; start: number; end: number; offset: number; fps: number;
  source: { width: number; height: number }; cache: string; folder?: string;
}): Promise<ZoomPiecePlan | null> {
  const { p, clip, offset, fps } = o, base = o.base || { x: 0, y: 0, width: 1, height: 1 };
  const { first, end } = pieceFrames(o.start, o.end, offset, fps);
  if (end <= first) return null;
  const track = cursorTrack(clip.assetId);
  const SW = o.source.width, SH = o.source.height;
  const crops: { x: number; y: number; w: number; h: number }[] = [];
  const cursor: ({ key: string; x: number; y: number } | null)[] = [], ring: ({ j: number; x: number; y: number } | null)[] = [];
  let zoomed = false, drawn = false;
  const style = cursorStyleOf(p);
  for (let k = first; k < end; k++) {
    const t = Math.min(Math.max(frameTime(k, offset, fps), o.start), o.end - 1);
    const r = p.zooms?.length ? zoomedCrop(base, zoomStateAt(p, t)) : base;
    if (r !== base) zoomed = true;
    // Whole source pixels; the offset comes from the rounded size so the view never steps back.
    const w = Math.max(2, Math.min(SW, Math.round(r.width * SW))), h = Math.max(2, Math.min(SH, Math.round(r.height * SH)));
    crops.push({ w, h, x: Math.max(0, Math.min(SW - w, Math.round(r.x * SW))), y: Math.max(0, Math.min(SH - h, Math.round(r.y * SH))) });
    const f = track ? timelineCursor(p, clip, t) : null;
    if (f) drawn = true;
    const alpha = style.hideWhenStill ? Math.max(1, Math.ceil(f ? f.opacity * ALPHA_LEVELS - 1e-9 : 0)) / ALPHA_LEVELS : 1;
    cursor.push(f && f.opacity > 0.01 ? { key: cursorKey(f.cursor, f.scale < 1, alpha), x: f.x * SW, y: f.y * SH } : null);
    const last = f?.rings.at(-1);
    ring.push(last ? { j: last.u, x: last.x * SW, y: last.y * SH } : null);
  }
  if (!zoomed && !drawn) return null;
  const atlas = drawn && track ? await atlasFor(track, o.folder, p, fps, o.cache) : undefined;
  const dir = path.join(o.cache, "zoom-" + uid());
  await fs.mkdir(dir, { recursive: true });
  const at = (k: number) => ((k - 0.5) / fps).toFixed(6);
  const main: string[] = [], cursorCmds: string[] = [], ringCmds: string[] = [];
  let prev = "", prevC = "", prevR = "", prevCP = "", prevRP = "";
  const OFF = -100000;
  // A single-frame preview may finish before the first sendcmd reaches overlay.
  // Seed the filters with the evaluated first sample, just like the zoom crop.
  let cursorStart = "", ringStart = "", cursorCell = "0:0", ringCell = "0:0";
  for (let i = 0; i < crops.length; i++) {
    const k = first + i, c = crops[i], cmds: string[] = [];
    const geometry = `${c.w},${c.h},${c.x},${c.y}`;
    if (geometry !== prev) cmds.push(`crop@zz{TAG} w ${c.w}`, `crop@zz{TAG} h ${c.h}`, `crop@zz{TAG} x ${c.x}`, `crop@zz{TAG} y ${c.y}`);
    prev = geometry;
    if (atlas) {
      const cur = cursor[i], cell = cur ? atlas.cursors.get(cur.key) ?? atlas.cursors.get(cursorKey({ type: "arrow" }, false, 1)) : undefined;
      const cp = cur && cell ? `${Math.round(cur.x - cell.hx)},${Math.round(cur.y - cell.hy)}` : `${OFF},${OFF}`;
      if (cp !== prevCP) cmds.push(`overlay@zco{TAG} x ${cp.split(",")[0]}`, `overlay@zco{TAG} y ${cp.split(",")[1]}`);
      prevCP = cp;
      const cc = cell ? `${cell.x},${cell.y}` : prevC;
      if (cc !== prevC) cursorCmds.push(`${at(k)} crop@zc{TAG} x ${cc.split(",")[0]}, crop@zc{TAG} y ${cc.split(",")[1]};`);
      prevC = cc;
      const rg = ring[i], rcell = rg ? atlas.rings[Math.min(atlas.rings.length - 1, Math.floor(rg.j * atlas.rings.length))] : undefined;
      const rp = rg && rcell ? `${Math.round(rg.x - rcell.hx)},${Math.round(rg.y - rcell.hy)}` : `${OFF},${OFF}`;
      if (rp !== prevRP) cmds.push(`overlay@zro{TAG} x ${rp.split(",")[0]}`, `overlay@zro{TAG} y ${rp.split(",")[1]}`);
      prevRP = rp;
      const rc = rcell ? `${rcell.x},${rcell.y}` : prevR;
      if (i === 0) {
        cursorStart = cp.replace(",", ":y=");
        ringStart = rp.replace(",", ":y=");
        if (cell) cursorCell = `${cell.x}:${cell.y}`;
        if (rcell) ringCell = `${rcell.x}:${rcell.y}`;
      }
      if (rc !== prevR) ringCmds.push(`${at(k)} crop@zr{TAG} x ${rc.split(",")[0]}, crop@zr{TAG} y ${rc.split(",")[1]};`);
      prevR = rc;
    }
    if (cmds.length) main.push(`${at(k)} ${cmds.join(", ")};`);
  }
  const initial = crops[0], frames = end - first;
  return {
    atlas: atlas?.file,
    first,
    filters: (input, atlasInput, tag, timing, box, fit) => {
      // sendcmd rejects an empty file: a stream with no changes gets no sendcmd at all.
      const write = (name: string, lines: string[]) => {
        if (!lines.length) return "";
        const file = path.join(dir, `${name}-${tag}.txt`);
        writeFileSync(file, lines.join("\n").replaceAll("{TAG}", tag) + "\n");
        return `sendcmd=f='${escapeFile(file)}',`;
      };
      const files = { main: write("main", main), cursor: write("cursor", cursorCmds), ring: write("ring", ringCmds) };
      // Frames on the export grid first (the frame showing at each output time), so each output
      // frame gets the values evaluated at its own time.
      const out = [
        `[${input}]${timing},settb=1/1000000,setpts=PTS+${o.start - offset},settb=1/2000000,setpts=PTS-1,fps=${fps}:round=up${files.main ? "," + files.main.slice(0, -1) : ""}[zsrc${tag}]`,
      ];
      let label = `zsrc${tag}`;
      if (atlas && atlasInput !== undefined) {
        out.push(
          `[${atlasInput}:v]settb=1/${fps},loop=loop=${frames + 2}:size=1,setpts=N+${Math.max(0, first - 1)},split=2[zat${tag}][zbt${tag}]`,
          `[zat${tag}]${files.cursor}crop@zc${tag}=${atlas.cursorSize}:${atlas.cursorSize}:${cursorCell}[zcs${tag}]`,
          `[zbt${tag}]${files.ring}crop@zr${tag}=${atlas.ringSize}:${atlas.ringSize}:${ringCell}[zrs${tag}]`,
          `[${label}][zrs${tag}]overlay@zro${tag}=x=${ringStart}:eof_action=pass:repeatlast=1[zring${tag}]`,
          `[zring${tag}][zcs${tag}]overlay@zco${tag}=x=${cursorStart}:eof_action=pass:repeatlast=1[zcur${tag}]`,
        );
        label = `zcur${tag}`;
      }
      if (!box) {
        out.push(`[${label}]null[zfit${tag}]`);
        return out;
      }
      const fitChain = fit !== "contain"
        ? `scale=${box.width}:${box.height}:flags=bicubic,format=rgba`
        : `scale=${box.width}:${box.height}:force_original_aspect_ratio=decrease:flags=bicubic,format=rgba,pad=${box.width}:${box.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
      out.push(`[${label}]crop@zz${tag}=${initial.w}:${initial.h}:${initial.x}:${initial.y}:exact=1,${fitChain}[zfit${tag}]`);
      return out;
    },
  };
}

/**
 * Cursor drawn in source pixels for a glide piece (the glide layer then crops/zooms it per frame).
 * Same filters as a fixed piece but without the zoom crop.
 */
export function planCursorForGlide(o: {
  p: Project; clip: Clip; start: number; end: number; offset: number; fps: number; source: { width: number; height: number }; cache: string; folder?: string;
}) {
  return planZoomPiece({ ...o, p: { ...o.p, zooms: [] }, base: undefined });
}

/**
 * Screen + camera while zoomed: the bubble layer (picture, shape and shadow) is drawn once at full
 * size and shrunk/faded per frame by sendcmd on its own branch. Its output keeps one size (FFmpeg's
 * overlay cannot take a changing size): the layer sits on a padded canvas and a per-frame crop
 * around the anchor (the snap spot's outer corner) is scaled back to the layer size. Null when the
 * bubble never shrinks or fades in this piece.
 */
export function planCameraEffects(o: {
  p: Project; start: number; end: number; offset: number; fps: number; cache: string;
  /** The layer as drawn: top-left (canvas px, margin included) and size; box = the picture inside. */
  layer: { x: number; y: number; w: number; h: number }; box: { x: number; y: number; w: number; h: number };
}) {
  const { p, offset, fps } = o;
  if (!p.zooms?.length) return null;
  const { first, end } = pieceFrames(o.start, o.end, offset, fps);
  const state = layoutStateAt(p, o.start, 0, false);
  const a = bubbleAnchor(state?.options || {}, p.layoutStyle, isPortrait(p.canvas));
  const Sw = o.layer.w, Sh = o.layer.h;
  // Anchor in layer pixels, and the padded canvas the crop moves on (room for shrinking to 0.75).
  const Ax = o.box.x - o.layer.x + a.x * o.box.w, Ay = o.box.y - o.layer.y + a.y * o.box.h;
  const Pw = Math.ceil(Sw / 0.75) + 2, Ph = Math.ceil(Sh / 0.75) + 2;
  const ox = Math.round((Ax / Sw) * (Pw - Sw)), oy = Math.round((Ay / Sh) * (Ph - Sh));
  const lines: string[] = [];
  let changed = false, prev = "";
  for (let k = first; k < end; k++) {
    const t = Math.min(Math.max(frameTime(k, offset, fps), o.start), o.end - 1);
    const full = layoutStateAt(p, t, 0, false), now = layoutStateAt(p, t);
    if (!full || !now || full.kind !== "bubble") continue;
    const s = Math.max(0.75, Math.min(1, now.frame.camera.w / Math.max(1e-6, full.frame.camera.w)));
    const alpha = Math.max(0, Math.min(1, now.frame.camera.o / Math.max(1e-6, full.frame.camera.o))).toFixed(3);
    const w = Math.min(Pw, Math.round(Sw / s)), h = Math.min(Ph, Math.round(Sh / s));
    const x = Math.max(0, Math.min(Pw - w, Math.round(ox + Ax - (Ax * w) / Sw))), y = Math.max(0, Math.min(Ph - h, Math.round(oy + Ay - (Ay * h) / Sh)));
    const key = `${w},${h},${x},${y},${alpha}`;
    if (key !== prev) {
      lines.push(`${((k - 0.5) / fps).toFixed(6)} crop@cs{TAG} w ${w}, crop@cs{TAG} h ${h}, crop@cs{TAG} x ${x}, crop@cs{TAG} y ${y}, colorchannelmixer@co{TAG} aa ${alpha};`);
      if (w !== Sw || h !== Sh || alpha !== "1.000") changed = true;
    }
    prev = key;
  }
  if (!changed) return null;
  return {
    filters: (input: string, tag: string) => {
      const file = path.join(o.cache, `camera-${uid()}-${tag}.txt`);
      writeFileSync(file, lines.join("\n").replaceAll("{TAG}", tag) + "\n");
      return `[${input}]pad=${Pw}:${Ph}:${ox}:${oy}:color=black@0,sendcmd=f='${escapeFile(file)}',crop@cs${tag}=${Sw}:${Sh}:${ox}:${oy}:exact=1,scale=${Sw}:${Sh}:flags=bicubic,format=rgba,colorchannelmixer@co${tag}=aa=1[camfx${tag}]`;
    },
    x: String(o.layer.x),
    y: String(o.layer.y),
  };
}
