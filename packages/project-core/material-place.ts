import { attachToCell, type Block, type Page, type PageOp } from "./page";

/**
 * Where a Material goes on the Page: a line (the block it was started from) or one table cell.
 * Nothing (Materials only) when started from the Materials panel.
 */
export type MaterialTarget =
  | { kind: "line"; blockId: string }
  | { kind: "cell"; blockId: string; r: number; c: number };

const SCREEN = "Screen recording";

export function validTarget(v: any): MaterialTarget | undefined {
  if (!v || typeof v !== "object" || typeof v.blockId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v.blockId)) return undefined;
  if (v.kind === "line") return { kind: "line", blockId: v.blockId };
  if (v.kind === "cell" && Number.isSafeInteger(v.r) && Number.isSafeInteger(v.c) && v.r >= 0 && v.c >= 0)
    return { kind: "cell", blockId: v.blockId, r: v.r, c: v.c };
  return undefined;
}

/** The part a target belongs to: the nearest heading above a line, or the row's first cell ("1 Hook" → "Hook"). */
function partOf(page: Pick<Page, "blocks">, target: MaterialTarget): string {
  const i = page.blocks.findIndex((b) => b.id === target.blockId);
  if (i < 0) return "";
  if (target.kind === "cell") {
    const first = page.blocks[i].rows?.[target.r]?.[0] ?? "";
    return first.replace(/\s+/g, " ").trim().replace(/^\d+[.)]?\s+/, "").slice(0, 80);
  }
  for (let j = i; j >= 0; j--) {
    const b = page.blocks[j];
    if (b.type === "heading" && b.text?.trim()) return b.text.replace(/\s+/g, " ").trim().slice(0, 80);
  }
  return "";
}

/**
 * A new recording's name: "<part> · clip N" from a line or cell, "Screen recording N" from the panel
 * (or when the spot has no part name). N follows the highest number already used.
 */
export function clipName(page: Pick<Page, "blocks"> | null, target: MaterialTarget | undefined, names: string[]): string {
  const part = page && target ? partOf(page, target) : "";
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A screen + camera recording names its two cards "<name> · Screen" and "<name> · Camera".
  const tail = "(?: · (?:Screen|Camera))?$";
  const re = part ? new RegExp(`^${escape(part)} · clip (\\d+)${tail}`) : new RegExp(`^${SCREEN} (\\d+)${tail}`);
  const n = Math.max(0, ...names.map((x) => Number(re.exec(x)?.[1] ?? 0))) + 1;
  return part ? `${part} · clip ${n}` : `${SCREEN} ${n}`;
}

export type PlacedMaterial = { assetId: string; kind?: "video" | "audio" | "image"; name: string };

/** The block a Material becomes on a line: video and image show it; anything else is a file chip. */
export function materialBlock(m: PlacedMaterial): Partial<Block> & { type: "video" | "image" | "file" } {
  return { type: m.kind === "video" ? "video" : m.kind === "image" ? "image" : "file", path: `asset:${m.assetId}`, name: m.name.slice(0, 500), caption: "" };
}

/**
 * Page edits that put a Material at a target. A line that is still empty text is replaced by the block; any other
 * line gets the block right after it. A cell gets a chip (`asset:<id>` in its files). A target that is gone puts
 * the block at the end, so a recording is never lost from the Page.
 */
export function placeMaterialOps(page: Pick<Page, "blocks">, target: MaterialTarget, m: PlacedMaterial, newId: () => string): PageOp[] {
  const b = page.blocks.find((x) => x.id === target.blockId);
  const block = { ...materialBlock(m), id: newId() };
  if (!b) return [{ op: "add", after: page.blocks.at(-1)?.id ?? null, block }];
  if (target.kind === "cell") {
    if (b.type !== "table" || !b.rows?.[target.r] || target.c >= b.rows[target.r].length)
      return [{ op: "add", after: b.id, block }];
    return [{ op: "update", id: b.id, patch: attachToCell(b as Block, target.r, target.c, `asset:${m.assetId}`) }];
  }
  if (b.type === "text" && !(b.text ?? "").replace(/^\/\S*$/, "").trim()) return [{ op: "add", after: b.id, block }, { op: "remove", id: b.id }];
  return [{ op: "add", after: b.id, block }];
}

/**
 * Page edits that put several Materials at one target in order (a screen + camera recording: the screen, then its
 * camera right after it, or both chips in the cell). One Page edit.
 */
export function placeMaterialsOps(page: Pick<Page, "blocks">, target: MaterialTarget, ms: PlacedMaterial[], newId: () => string): PageOp[] {
  const first = placeMaterialOps(page, target, ms[0], newId);
  if (ms.length < 2) return first;
  let blocks = page.blocks.map((b) => ({ ...b }));
  const ops = [...first];
  let at = target;
  for (let i = 1; i < ms.length; i++) {
    const prev = i === 1 ? first : ops.slice(-1);
    // The block just added (a line) gets the next one after it; a cell gets the next chip in the same cell.
    const added = prev.find((o) => o.op === "add") as Extract<PageOp, { op: "add" }> | undefined;
    if (added) {
      const block = { ...materialBlock(ms[i]), id: newId() };
      ops.push({ op: "add", after: added.block.id!, block });
      continue;
    }
    // Cell: attach the next file to the cell as it is after the previous chip.
    const upd = prev.find((o) => o.op === "update") as Extract<PageOp, { op: "update" }> | undefined;
    if (upd && at.kind === "cell") {
      blocks = blocks.map((b) => (b.id === upd.id ? { ...b, ...(upd.patch as object) } : b));
      const b = blocks.find((x) => x.id === at.blockId)!;
      const patch = attachToCell(b as Block, at.r, at.c, `asset:${ms[i].assetId}`);
      ops.push({ op: "update", id: b.id, patch });
    }
  }
  return ops;
}

/**
 * Where the next clip from the same spot goes: after the block just placed (the empty line it replaced is gone, or a
 * cell that was gone fell back to a block after its table), the same cell when it got a chip.
 */
export function nextTarget(target: MaterialTarget, ops: PageOp[]): MaterialTarget {
  const added = ops.filter((o) => o.op === "add").at(-1) as Extract<PageOp, { op: "add" }> | undefined;
  return added?.block.id ? { kind: "line", blockId: added.block.id } : target;
}

/**
 * Where a recording goes: a take on the timeline (film), or one Material placed at a Page spot (none = Materials
 * only). Anything but an explicit "materials" is film, so older callers keep recording takes.
 */
export function captureDestination(a: any): { materials: false; place?: undefined } | { materials: true; place?: MaterialTarget } {
  if (a?.destination !== "materials") return { materials: false };
  const place = validTarget(a.place);
  return place ? { materials: true, place } : { materials: true };
}

/** The spot's name shown on the Record material window ("Proof", "Hook"), or "" (Materials only, or no name). */
export function spotName(page: Pick<Page, "blocks"> | null, target: MaterialTarget | undefined): string {
  return page && target ? partOf(page, target) : "";
}
