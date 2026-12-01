/**
 * The project Page: one free-form document per project, shared by the user and agents.
 * Pure: types, validation, edits and merging. Reading and saving live in project-home.ts.
 */
export const BLOCK_TYPES = [
  "text", "heading", "callout", "list", "checklist", "toggle",
  "table", "divider", "image", "video", "file", "link",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export const PAGE_APPS = ["youtube", "tiktok", "instagram", "facebook", "linkedin", "x", "threads", "pinterest"] as const;
export type PageApp = (typeof PAGE_APPS)[number];
export const APP_NAMES: Record<PageApp, string> = {
  youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook",
  linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest",
};
export type Block = {
  id: string;
  type: BlockType;
  /** Who made the block. `agent` names the agent app when `by` is "agent". */
  by: "user" | "agent";
  agent?: string;
  /** Who changed it last, when that differs from the maker: "user" or the agent's name. */
  editedBy?: string;
  updatedAt: string;
  text?: string; // text, heading, callout, toggle (the hidden part)
  level?: 1 | 2 | 3; // heading
  icon?: string; // callout
  ordered?: boolean; // list
  items?: string[]; // list
  checks?: { text: string; done: boolean }[]; // checklist
  title?: string; // toggle, link
  rows?: string[][]; // table
  header?: boolean; // table
  /** table: one stable id per data row (header excluded), so scenes stay linked to their row. */
  rowIds?: string[];
  /** table: column widths as fractions of the table that sum to 1. Missing means automatic. */
  colWidths?: number[];
  /** table: minimum height in px per row (header included); null is automatic. Text still grows the row. */
  rowHeights?: (number | null)[];
  /** table: "wide" uses the whole Page column. Missing means page width. */
  width?: "page" | "wide";
  /** table: merged areas; r and c index `rows` (header included). */
  merges?: Merge[];
  /** table: files attached to a cell (the visible cell's anchor). */
  files?: CellFiles[];
  path?: string; // image, video, file: "page-files/…", "asset:<id>" or "export:<id>"
  name?: string; // image, video, file: the original file name
  caption?: string; // image, video, file
  url?: string; // link
};
/** A merged table area: anchor cell plus its span. Never 1×1. */
export type Merge = { r: number; c: number; rows: number; cols: number };
/** Files attached to one table cell, as page-files/… (or asset:/export:) paths. */
export type CellFiles = { r: number; c: number; paths: string[] };
export type Page = {
  /** 2 only when the page uses something an older build would refuse (see pageSchema). */
  schemaVersion: 1 | 2;
  version: number;
  updatedAt: string;
  /** Apps this video is for. Publish uses it to pick which app rows to show. */
  madeFor: PageApp[];
  blocks: Block[];
};
export type Author = { by: "user" } | { by: "agent"; agent: string };
export type PageOp =
  | { op: "add"; after?: string | null; block: Partial<Block> & { type: BlockType } }
  | { op: "update"; id: string; patch: Partial<Block> }
  | { op: "move"; id: string; after: string | null }
  | { op: "remove"; id: string }
  | { op: "madeFor"; apps: PageApp[] };

export const LIMITS = { blocks: 500, bytes: 10_000_000, text: 50_000, items: 500, rows: 200, cols: 10, cell: 50_000, short: 500 };
/** What a schemaVersion 1 build accepts. A page beyond any of these is saved as version 2. */
const V1 = { bytes: 2_000_000, text: 20_000, rows: 50, cell: 2_000 };
const TABLE_V2: (keyof Block)[] = ["colWidths", "rowHeights", "width", "merges", "files"];
const MAX_CELL_FILES = 20;
const ID = /^[a-zA-Z0-9_-]{1,64}$/;
const MEDIA = /^(page-files\/[^/\\]{1,200}|asset:[a-zA-Z0-9_-]{1,64}|export:[a-zA-Z0-9_-]{1,64})$/;
const TEXT_TYPES: BlockType[] = ["text", "heading", "callout", "list", "checklist", "toggle"];
const MEDIA_TYPES: BlockType[] = ["image", "video", "file"];
/** Fields each block type may carry, besides the common ones. */
const FIELDS: Record<BlockType, (keyof Block)[]> = {
  text: ["text"], heading: ["text", "level"], callout: ["text", "icon"],
  list: ["items", "ordered"], checklist: ["checks"], toggle: ["title", "text"],
  table: ["rows", "header", "rowIds", ...TABLE_V2], divider: [],
  image: ["path", "name", "caption"], video: ["path", "name", "caption"], file: ["path", "name", "caption"],
  link: ["url", "title"],
};
const COMMON: (keyof Block)[] = ["id", "type", "by", "agent", "editedBy", "updatedAt"];

export function emptyPage(): Page {
  return { schemaVersion: 1, version: 0, updatedAt: "", madeFor: [], blocks: [] };
}
export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
function str(v: unknown, max: number, what: string) {
  if (typeof v !== "string") throw new Error(`${what} must be text`);
  if (v.length > max) throw new Error(`${what} is too long (max ${max} characters)`);
  return v;
}
/** Checks one block and returns a clean copy with only the fields its type uses. */
export function cleanBlock(b: any): Block {
  if (!b || typeof b !== "object") throw new Error("A block must be an object");
  if (!BLOCK_TYPES.includes(b.type)) throw new Error(`Unknown block type: ${String(b.type)}. Use one of ${BLOCK_TYPES.join(", ")}.`);
  if (typeof b.id !== "string" || !ID.test(b.id)) throw new Error("Block id must be 1–64 letters, numbers, _ or -");
  if (b.by !== "user" && b.by !== "agent") throw new Error("Block by must be user or agent");
  const out: any = { id: b.id, type: b.type, by: b.by, updatedAt: str(b.updatedAt ?? "", 40, "updatedAt") };
  if (b.by === "agent") out.agent = str(b.agent ?? "Agent", 80, "Agent name") || "Agent";
  if (b.editedBy !== undefined) out.editedBy = str(b.editedBy, 80, "editedBy");
  for (const key of Object.keys(b))
    if (!COMMON.includes(key as keyof Block) && !FIELDS[b.type as BlockType].includes(key as keyof Block) && b[key] !== undefined)
      throw new Error(`A ${b.type} block has no ${key}`);
  const t = b.type as BlockType;
  if (FIELDS[t].includes("text")) out.text = str(b.text ?? "", LIMITS.text, "Block text");
  if (t === "heading") {
    out.level = b.level ?? 2;
    if (![1, 2, 3].includes(out.level)) throw new Error("Heading level must be 1, 2 or 3");
  }
  if (t === "callout") out.icon = str(b.icon ?? "💡", 8, "Callout icon") || "💡";
  if (t === "list") {
    if (!Array.isArray(b.items ?? [])) throw new Error("List items must be a list of text");
    out.items = (b.items ?? [""]).map((v: unknown) => str(v, LIMITS.cell, "List item"));
    if (out.items.length > LIMITS.items) throw new Error(`A list holds up to ${LIMITS.items} items`);
    out.ordered = !!b.ordered;
  }
  if (t === "checklist") {
    if (!Array.isArray(b.checks ?? [])) throw new Error("Checklist checks must be a list");
    out.checks = (b.checks ?? [{ text: "", done: false }]).map((c: any) => {
      if (!c || typeof c !== "object") throw new Error("Each check needs text and done");
      return { text: str(c.text ?? "", LIMITS.cell, "Check text"), done: !!c.done };
    });
    if (out.checks.length > LIMITS.items) throw new Error(`A checklist holds up to ${LIMITS.items} items`);
  }
  if (t === "toggle" || t === "link") out.title = str(b.title ?? "", LIMITS.short, "Title");
  if (t === "table") {
    const rows = b.rows ?? [["", ""], ["", ""]];
    if (!Array.isArray(rows) || !rows.length || rows.some((r: unknown) => !Array.isArray(r)))
      throw new Error("Table rows must be a list of rows");
    const cols = rows[0].length;
    if (rows.length > LIMITS.rows || cols < 1 || cols > LIMITS.cols)
      throw new Error(`A table holds up to ${LIMITS.rows} rows and ${LIMITS.cols} columns`);
    if (rows.some((r: unknown[]) => r.length !== cols)) throw new Error("Every table row needs the same number of cells");
    out.rows = rows.map((r: unknown[]) => r.map((c) => str(c, LIMITS.cell, "Table cell")));
    out.header = b.header ?? true;
    if (typeof out.header !== "boolean") throw new Error("Table header must be true or false");
    // Row ids that no longer line up with the rows are dropped (alignRowIds re-matches them on save).
    const ids = b.rowIds;
    if (Array.isArray(ids) && ids.length === out.rows.length - (out.header ? 1 : 0) && new Set(ids).size === ids.length &&
      ids.every((id: unknown) => typeof id === "string" && ID.test(id))) out.rowIds = [...ids];
    Object.assign(out, cleanTableV2(b, out.rows, out.header));
  }
  if (MEDIA_TYPES.includes(t)) {
    out.path = str(b.path, 260, "Media path");
    if (!MEDIA.test(out.path) || out.path.includes(".."))
      throw new Error("Media path must be page-files/<name>, asset:<id> or export:<id>");
    if (b.name !== undefined) out.name = str(b.name, 200, "File name");
    out.caption = str(b.caption ?? "", LIMITS.short, "Caption");
  }
  if (t === "link") {
    out.url = str(b.url ?? "", 2000, "Link");
    let u: URL;
    if (out.url) {
    try { u = new URL(out.url); } catch { throw new Error("Link must be a full http or https address"); }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Link must be a full http or https address");
    }
  }
  return out;
}
const cellName = (r: number, c: number) => `row ${r + 1}, column ${c + 1}`;
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
/** Checks the optional v2 table fields against the table's shape. Defaults and empty lists are not stored. */
function cleanTableV2(b: any, rows: string[][], header: boolean): Partial<Block> {
  const out: Partial<Block> = {}, R = rows.length, C = rows[0].length;
  if (b.colWidths !== undefined) {
    const w = b.colWidths;
    if (!Array.isArray(w) || w.length !== C || w.some((x: unknown) => typeof x !== "number" || !(x >= 0.04 && x <= 1)) ||
      Math.abs(w.reduce((a: number, x: number) => a + x, 0) - 1) > 0.001)
      throw new Error(`Column widths must be ${C} fractions of the table, each at least 0.04, adding up to 1`);
    out.colWidths = [...w];
  }
  if (b.rowHeights !== undefined) {
    const h = b.rowHeights;
    if (!Array.isArray(h) || h.length !== R || h.some((x: unknown) => x !== null && !int(x, 24, 2000)))
      throw new Error(`Row heights must list ${R} values, each empty (null) or 24–2000 px`);
    if (h.some((x: unknown) => x !== null)) out.rowHeights = [...h];
  }
  if (b.width !== undefined) {
    if (b.width !== "page" && b.width !== "wide") throw new Error("Table width must be page or wide");
    if (b.width === "wide") out.width = "wide";
  }
  const cover: (number | null)[][] = rows.map((r) => r.map(() => null)); // merge index covering each cell
  if (b.merges !== undefined) {
    if (!Array.isArray(b.merges) || b.merges.length > R * C) throw new Error("Merged cells must be a list of {r, c, rows, cols}");
    const merges: Merge[] = b.merges.map((m: any, i: number) => {
      if (!m || typeof m !== "object" || !int(m.r, 0, 9999) || !int(m.c, 0, 9999) || !int(m.rows, 1, 9999) || !int(m.cols, 1, 9999) ||
        m.rows * m.cols < 2) throw new Error("Merged cells need r, c, rows and cols, covering at least 2 cells");
      if (m.r + m.rows > R || m.c + m.cols > C) throw new Error(`Merged cells at ${cellName(m.r, m.c)} go outside the table`);
      if (header && m.r === 0 && m.rows > 1) throw new Error(`Merged cells at ${cellName(m.r, m.c)} cross the header row`);
      for (let r = m.r; r < m.r + m.rows; r++)
        for (let c = m.c; c < m.c + m.cols; c++) {
          if (cover[r][c] !== null) throw new Error(`Merged cells overlap at ${cellName(r, c)}`);
          cover[r][c] = i;
        }
      return { r: m.r, c: m.c, rows: m.rows, cols: m.cols };
    });
    if (merges.length) out.merges = merges;
  }
  if (b.files !== undefined) {
    if (!Array.isArray(b.files) || b.files.length > R * C) throw new Error("Cell files must be a list of {r, c, paths}");
    const seen = new Set<string>();
    const files: CellFiles[] = b.files.map((f: any) => {
      if (!f || typeof f !== "object" || !int(f.r, 0, 9999) || !int(f.c, 0, 9999)) throw new Error("Cell files need r, c and paths");
      if (f.r >= R || f.c >= C) throw new Error(`A file is attached to ${cellName(f.r, f.c)}, which is outside the table`);
      const m = cover[f.r][f.c];
      if (m !== null && (out.merges![m].r !== f.r || out.merges![m].c !== f.c))
        throw new Error(`The files at ${cellName(f.r, f.c)} are in a cell hidden by a merge`);
      if (seen.has(`${f.r},${f.c}`)) throw new Error(`List the files at ${cellName(f.r, f.c)} once`);
      seen.add(`${f.r},${f.c}`);
      if (!Array.isArray(f.paths) || !f.paths.length || f.paths.length > MAX_CELL_FILES)
        throw new Error(`A cell holds 1 to ${MAX_CELL_FILES} files (${cellName(f.r, f.c)})`);
      const paths = f.paths.map((p: unknown) => {
        const v = str(p, 260, "Media path");
        if (!MEDIA.test(v) || v.includes("..")) throw new Error("Media path must be page-files/<name>, asset:<id> or export:<id>");
        return v;
      });
      return { r: f.r, c: f.c, paths: [...new Set<string>(paths)] };
    });
    if (files.length) out.files = files;
  }
  return out;
}
/** 2 when the page uses anything an older (schemaVersion 1) build would refuse; otherwise 1. */
export function pageSchema(page: Omit<Page, "schemaVersion">): 1 | 2 {
  for (const b of page.blocks) {
    if ((b.text?.length ?? 0) > V1.text) return 2;
    if (b.items?.some((v) => v.length > V1.cell) || b.checks?.some((c) => c.text.length > V1.cell)) return 2;
    if (b.type === "table" && (TABLE_V2.some((k) => b[k] !== undefined) || b.rows!.length > V1.rows || b.rows!.some((r) => r.some((c) => c.length > V1.cell))))
      return 2;
  }
  return JSON.stringify({ schemaVersion: 1, ...page }).length > V1.bytes ? 2 : 1;
}
export function validatePage(v: any): Page {
  if (!v || typeof v !== "object" || (v.schemaVersion !== 1 && v.schemaVersion !== 2)) throw new Error("Invalid page file");
  if (!Number.isSafeInteger(v.version) || v.version < 0) throw new Error("Invalid page version");
  if (!Array.isArray(v.blocks) || v.blocks.length > LIMITS.blocks) throw new Error(`A page holds up to ${LIMITS.blocks} blocks`);
  const madeFor = v.madeFor ?? [];
  if (!Array.isArray(madeFor) || madeFor.some((a: unknown) => !PAGE_APPS.includes(a as PageApp)) || new Set(madeFor).size !== madeFor.length)
    throw new Error(`Made for must list apps from: ${PAGE_APPS.join(", ")}`);
  const blocks = v.blocks.map(cleanBlock);
  if (new Set(blocks.map((b: Block) => b.id)).size !== blocks.length) throw new Error("Block ids must be unique");
  const rest = { version: v.version, updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "", madeFor, blocks };
  const page: Page = { schemaVersion: pageSchema(rest), ...rest };
  if (JSON.stringify(page).length > LIMITS.bytes) throw new Error("The page is too big (max 10 MB). Move large text into a file block.");
  return page;
}
/**
 * Keeps table row ids lined up after rows change. Ids that still line up are kept; otherwise each new row takes the
 * id of an unused old row with the same cells, then the old row at the same place, else a new id.
 */
export function alignRowIds<T extends Partial<Block>>(before: Partial<Block> | undefined, next: T): T {
  if (next.type !== "table" || !Array.isArray(next.rows) || !next.rows.length) return next;
  const data = (b: Partial<Block>) => (b.rows || []).slice(b.header ?? true ? 1 : 0);
  const rows = data(next);
  if (Array.isArray(next.rowIds) && next.rowIds.length === rows.length && new Set(next.rowIds).size === rows.length) return next;
  if (!before || before.type !== "table" || !before.rows?.length) return { ...next, rowIds: rows.map(() => newId()) };
  const oldRows = data(before);
  const oldIds = before.rowIds?.length === oldRows.length ? before.rowIds : oldRows.map((_, i) => `r${i + 1}`);
  const used = new Set<number>(), ids: (string | undefined)[] = rows.map(() => undefined);
  rows.forEach((r, i) => {
    const key = JSON.stringify(r);
    const j = oldRows.findIndex((o, k) => !used.has(k) && JSON.stringify(o) === key);
    if (j >= 0) { used.add(j); ids[i] = oldIds[j]; }
  });
  rows.forEach((_, i) => {
    if (ids[i]) return;
    if (i < oldRows.length && !used.has(i)) { used.add(i); ids[i] = oldIds[i]; }
  });
  return { ...next, rowIds: ids.map((id) => id || newId()) };
}
/** Changes a block's type, carrying its words across where that makes sense. */
export function convertBlock(b: Block, type: BlockType): Block {
  if (b.type === type) return b;
  if (!TEXT_TYPES.includes(b.type) || !TEXT_TYPES.includes(type)) throw new Error(`A ${b.type} block can't turn into a ${type}`);
  const lines =
    b.type === "list" ? b.items! : b.type === "checklist" ? b.checks!.map((c) => c.text)
    : b.type === "toggle" ? [b.title!, ...(b.text ? b.text.split("\n") : [])]
    : (b.text || "").split("\n");
  const keep = { id: b.id, by: b.by, ...(b.agent ? { agent: b.agent } : {}), ...(b.editedBy ? { editedBy: b.editedBy } : {}), updatedAt: b.updatedAt };
  if (type === "list") return { ...keep, type, items: lines.length ? lines : [""], ordered: false };
  if (type === "checklist") return { ...keep, type, checks: (lines.length ? lines : [""]).map((text) => ({ text, done: false })) };
  if (type === "toggle") return { ...keep, type, title: lines[0] || "", text: lines.slice(1).join("\n") };
  if (type === "heading") return { ...keep, type, text: lines.join(" "), level: 2 };
  if (type === "callout") return { ...keep, type, text: lines.join("\n"), icon: "💡" };
  return { ...keep, type: "text", text: lines.join("\n") };
}
function stamp(b: Block, author: Author, now: string, created: boolean): Block {
  const label = author.by === "user" ? "user" : author.agent;
  if (created) {
    const { editedBy: _e, agent: _a, ...rest } = b;
    return { ...rest, by: author.by, ...(author.by === "agent" ? { agent: author.agent } : {}), updatedAt: now };
  }
  const maker = b.by === "user" ? "user" : b.agent;
  const { editedBy: _e, ...rest } = b;
  return { ...rest, ...(maker !== label ? { editedBy: label } : {}), updatedAt: now };
}
/** Applies edits in order. Every block an edit touches is stamped with its author. */
export function applyPageOps(page: Page, ops: PageOp[], author: Author, now = new Date().toISOString()): Page {
  if (!Array.isArray(ops) || !ops.length || ops.length > 200) throw new Error("Send 1 to 200 page edits");
  let blocks = [...page.blocks];
  let madeFor = page.madeFor;
  const at = (id: string) => {
    const i = blocks.findIndex((b) => b.id === id);
    if (i < 0) throw new Error(`Block not found: ${id}. Read the page again.`);
    return i;
  };
  const insertAfter = (after: string | null | undefined, b: Block) => {
    if (after === undefined) blocks.push(b);
    else if (after === null) blocks.unshift(b);
    else blocks.splice(at(after) + 1, 0, b);
  };
  for (const op of ops) {
    if (op?.op === "add") {
      const id = op.block?.id ?? newId();
      if (blocks.some((b) => b.id === id)) throw new Error(`Block id already used: ${id}`);
      insertAfter(op.after, stamp(cleanBlock({ ...op.block, id, by: author.by, updatedAt: now }), author, now, true));
    } else if (op?.op === "update") {
      const i = at(op.id);
      const { id: _id, by: _by, agent: _agent, editedBy: _ed, updatedAt: _u, type, ...patch } = op.patch || ({} as Partial<Block>);
      const base = type && type !== blocks[i].type ? convertBlock(blocks[i], type) : blocks[i];
      const next = { ...base, ...patch };
      // New rows without ids: match them to the old rows by text, then position.
      if (patch.rows && !patch.rowIds) delete next.rowIds;
      // Widths and heights that no longer line up with new rows are dropped (cosmetic). Merges and files are checked.
      if (patch.rows && !patch.colWidths && next.colWidths?.length !== patch.rows[0]?.length) delete next.colWidths;
      if (patch.rows && !patch.rowHeights && next.rowHeights?.length !== patch.rows.length) delete next.rowHeights;
      blocks[i] = stamp(cleanBlock(alignRowIds(blocks[i], next)), author, now, false);
    } else if (op?.op === "move") {
      const i = at(op.id);
      if (op.after === op.id) throw new Error("A block can't move after itself");
      const [b] = blocks.splice(i, 1);
      insertAfter(op.after, b);
    } else if (op?.op === "remove") {
      blocks.splice(at(op.id), 1);
    } else if (op?.op === "madeFor") {
      madeFor = op.apps;
    } else throw new Error("Page edits are add, update, move, remove or madeFor");
  }
  return validatePage({ ...page, madeFor, blocks });
}
/**
 * Three-way merge for when someone else saved while you were typing.
 * Keeps both sides' changes when they touch different blocks; returns null when they collide.
 */
export function mergePage(base: Page, mine: Page, theirs: Page): Page | null {
  const map = (p: Page) => new Map(p.blocks.map((b) => [b.id, JSON.stringify(b)]));
  const B = map(base), M = map(mine), T = map(theirs);
  const changed = (side: Map<string, string>, id: string) => side.get(id) !== B.get(id);
  const ids = new Set([...B.keys(), ...M.keys(), ...T.keys()]);
  const pick = new Map<string, Block | null>();
  for (const id of ids) {
    const m = changed(M, id), t = changed(T, id);
    if (m && t && M.get(id) !== T.get(id)) return null;
    const src = m ? mine : theirs;
    pick.set(id, src.blocks.find((b) => b.id === id) ?? null);
  }
  const order = (p: Page) => p.blocks.map((b) => b.id).filter((id) => B.has(id));
  const baseOrder = JSON.stringify(order(base));
  const mineMoved = JSON.stringify(order(mine)) !== baseOrder, theirsMoved = JSON.stringify(order(theirs)) !== baseOrder;
  if (mineMoved && theirsMoved && JSON.stringify(order(mine)) !== JSON.stringify(order(theirs))) return null;
  // Lay out the side that reordered (or theirs), then slot in the other side's new blocks after their neighbour.
  const [lead, other] = mineMoved ? [mine, theirs] : [theirs, mine];
  const out = lead.blocks.map((b) => b.id);
  other.blocks.forEach((b, i) => {
    if (out.includes(b.id)) return;
    const prev = other.blocks.slice(0, i).reverse().find((p) => out.includes(p.id));
    out.splice(prev ? out.indexOf(prev.id) + 1 : 0, 0, b.id);
  });
  const madeFor =
    JSON.stringify(mine.madeFor) !== JSON.stringify(base.madeFor)
      ? JSON.stringify(theirs.madeFor) !== JSON.stringify(base.madeFor) && JSON.stringify(theirs.madeFor) !== JSON.stringify(mine.madeFor)
        ? null
        : mine.madeFor
      : theirs.madeFor;
  if (!madeFor) return null;
  return { ...theirs, madeFor, blocks: out.map((id) => pick.get(id)).filter((b): b is Block => !!b) };
}
/** Plain text of a block, for the editor panel, copying and agents' quick reads. */
export function blockText(b: Block): string {
  if (b.type === "list") return b.items!.map((v, i) => (b.ordered ? `${i + 1}. ` : "- ") + v).join("\n");
  if (b.type === "checklist") return b.checks!.map((c) => `[${c.done ? "x" : " "}] ${c.text}`).join("\n");
  if (b.type === "table") {
    const hidden = new Set<string>();
    for (const m of b.merges ?? [])
      for (let r = m.r; r < m.r + m.rows; r++) for (let c = m.c; c < m.c + m.cols; c++) if (r !== m.r || c !== m.c) hidden.add(`${r},${c}`);
    const files = new Map((b.files ?? []).map((f) => [`${f.r},${f.c}`, f.paths]));
    return b.rows!.map((row, r) => row.flatMap((cell, c) => {
      if (hidden.has(`${r},${c}`)) return [];
      const paths = files.get(`${r},${c}`);
      return [paths ? `${cell} [files: ${paths.map((p) => p.replace(/^page-files\//, "")).join(", ")}]`.trim() : cell];
    }).join(" | ")).join("\n");
  }
  if (b.type === "toggle") return `${b.title}\n${b.text}`;
  if (b.type === "link") return `${b.title || b.url} ${b.url}`;
  if (MEDIA_TYPES.includes(b.type)) return `${b.name || b.path}${b.caption ? ` — ${b.caption}` : ""}`;
  return b.text || "";
}
/** Ready-made shapes for an empty page. */
export function starter(kind: "script" | "scenes" | "shots"): PageOp[] {
  const heading = (text: string) => ({ op: "add" as const, block: { type: "heading" as const, text, level: 2 as const } });
  if (kind === "script") return [heading("Script"), { op: "add", block: { type: "list", ordered: true, items: ["Hook: ", ""] } }];
  if (kind === "scenes")
    return [heading("Scene board"), { op: "add", block: { type: "table", header: true, rows: [["#", "Spoken", "On screen", "Layout"], ["1", "", "", ""], ["2", "", "", ""]] } }];
  return [heading("Shot list"), { op: "add", block: { type: "checklist", checks: [{ text: "", done: false }] } }];
}
