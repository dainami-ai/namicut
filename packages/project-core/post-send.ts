/**
 * Before Post: what holds a row back, and what the send box offers. Pure, over the field table, so the Post tab,
 * the main process and tests agree.
 */
import { COMMENT_MAX, APP_RULES, type Pack, type PackApp } from "./publish-pack";
import { PLACE, rowFields, valueOf, type Route } from "./post-fields";

/** A row's route from where it posts: a connection's kind, or by hand. */
export const routeOf = (ch: { kind: string } | null | undefined): Route => (ch ? (ch.kind as Route) : "manual");

/**
 * Why this row can't go yet, or null. Checks only what the route sends: a place where the app needs one (`placed`:
 * the account has a Page or board), a picked title where it is needed, text and comment within the app's limits, a video.
 */
export function rowProblem(pack: Pick<Pack, "videoExportId" | "titles">, row: PackApp, route: Route, placed = true): string | null {
  if (!pack.videoExportId) return "Pick a video";
  if (route === "manual") return null;
  if (route === "blotato" && PLACE[row.app] && !placed) return `Pick a ${PLACE[row.app]!.toLowerCase()} in Blotato`;
  for (const f of rowFields(route, row).sent) {
    const v = valueOf(row, f);
    if (f.control === "pick-title" && f.need && !pack.titles.find((t) => t.id === v)?.text.trim()) return "Pick a title";
    if (f.key === "text" && typeof v === "string" && v.length > APP_RULES[row.app].text) return `Text is over ${APP_RULES[row.app].text}`;
    if (f.key === "extra.comment" && typeof v === "string" && v.length > (COMMENT_MAX[row.app] ?? Infinity)) return `Comment is over ${COMMENT_MAX[row.app]}`;
  }
  return null;
}

/** The send box. `connect`: no row goes through a service, so there is nothing to time: it only posts by hand. */
export type SendBox = { kind: "connect"; hand: number } | { kind: "auto"; go: number; held: number; hand: number };
/** rows: the switched-on rows still to send, each with its route and whether a problem holds it back. */
export function sendBox(rows: { route: Route; problem: string | null }[]): SendBox {
  const hand = rows.filter((r) => r.route === "manual").length;
  const auto = rows.filter((r) => r.route !== "manual");
  if (!auto.length) return { kind: "connect", hand };
  const go = auto.filter((r) => !r.problem).length;
  return { kind: "auto", go, held: auto.length - go, hand };
}

/**
 * What the one Post button says. One press sends the rows that go through an account (`auto`), then opens the by-hand
 * list for the rest (`hand`). `timed`: a time or the next free slot is picked. `again`: every row already went out.
 */
export function goLabel(o: { auto: number; hand: number; timed: boolean; again: boolean }): string {
  if (!o.auto) return o.hand ? "Post by hand" : "Post";
  return `${o.timed ? "Schedule" : "Post"}${o.again ? " again" : ""}`;
}
