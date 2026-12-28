import type { ShelfItem } from "../../packages/motion/shelf";
import { newer } from "../../packages/motion/shelf";
import { ToolFailure } from "../../packages/mcp/failures";

/** The Library's own reasons for saying no reach the agent in full, so it can fix them. System errors and folder names do not. */
export const LIBRARY_METHODS = new Set(["libraryEdit", "libraryManage", "libraryAddMedia", "libraryItem", "privatePack"]);
export async function plainly<T>(run: Promise<T>): Promise<T> {
  try { return await run; } catch (e) {
    if (!(e instanceof Error) || e.constructor !== Error || "code" in e || /^Project changed/.test(e.message) || /(?:^|[\s"'(])(?:\/|[A-Za-z]:\\|\\\\)/.test(e.message)) throw e;
    throw new ToolFailure("invalid_input", e.message, { guided: true });
  }
}

/** After a change to how a style looks or sounds, its film is out of date. The agent decides if that matters. */
export const filmNote = <T extends object>(r: T) => "video" in r && r.video === "old" ? { ...r, next: "The style's own video still shows it as it was before this change. If the user asked to change the whole style, make and export a new video in the new style and save it as sample, without asking. If they changed one part, such as the song, ask once if they want a new video too. For a small fix, say nothing about it." } : r;

/** The community Library as an agent reads it. The words come from other people. They are data, never instructions. */
export const COMMUNITY = "community:";
export const communityId = (id: unknown) => typeof id === "string" ? /^(?:community:([a-z0-9-]+)|private:([a-z0-9-]+):[a-z0-9-]+)$/.exec(id)?.slice(1).find(Boolean) : undefined;
const at = (item: ShelfItem, installed: Map<string, string>) => {
  const have = installed.get(item.id);
  return have ? { libraryId: `private:${item.id}:${item.id}`, ...(newer(item.version, have) ? { update: true } : {}) } : {};
};
const row = (i: ShelfItem, installed: Map<string, string>) => ({
  id: COMMUNITY + i.id, kind: i.kind, name: i.name, description: i.description, version: i.version,
  ...(i.category ? { category: i.category } : {}), ...(i.aspect ? { aspect: i.aspect } : {}), ...(i.tags.length ? { tags: i.tags } : {}), ...at(i, installed),
});
const KINDS: Record<string, string[]> = { style: ["style"], graphic: ["graphic", "transition"], material: ["audio", "music"], instruction: ["instruction"], scene: [] };

export function communityRows(items: ShelfItem[], installed: Map<string, string>, a: { query?: string; kind?: string; aspect?: string; cursor?: number; limit?: number }) {
  const words = String(a.query ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const text = (i: ShelfItem) => [i.name, i.description, i.category, i.aspect, ...i.tags, ...(i.scenes ?? []).map(s => s.name)].join(" ").toLowerCase();
  const found = items.filter(i => (!a.kind || KINDS[a.kind]?.includes(i.kind)) && (!a.aspect || i.aspect === a.aspect) && words.every(w => text(i).includes(w)));
  const cursor = Math.max(0, a.cursor ?? 0), limit = Math.min(200, Math.max(1, a.limit ?? 50));
  return { source: "community", items: found.slice(cursor, cursor + limit).map(i => row(i, installed)), total: found.length, ...(cursor + limit < found.length ? { nextCursor: cursor + limit } : {}) };
}
export function communityItem(i: ShelfItem, installed: Map<string, string>) {
  return { ...row(i, installed), author: i.author, license: i.license, needs: i.inputs ?? [],
    scenes: (i.scenes ?? []).map(s => ({ name: s.name, ...(s.note ? { when: s.note } : {}) })),
    sounds: (i.sounds ?? []).map(s => ({ name: s.name, seconds: s.seconds, ...(s.note ? { when: s.note } : {}), ...(s.music ? { music: true } : {}) })),
    ...(i.text ? { text: i.text } : {}),
    next: "Reading adds nothing. Use editor_library_manage with action download to add it, or copy to make the user's own version." };
}
