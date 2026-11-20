import type { Clip } from "../project-core/index";
import { punchFilterChain } from "../project-core/punch";
/** Export punch: the shared punch model, placed inside the fitted picture before its frame/mask. */
export function punchFilter(clip: Clip, width: number, height: number, elapsed: number): string {
  const chain = punchFilterChain(clip, width, height, elapsed);
  return chain ? "," + chain : "";
}
