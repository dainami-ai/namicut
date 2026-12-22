import { gradeCode, type Curves } from "../project-core/colour-tables";
import { gradeShader, type Grade } from "../project-core/grade";
import { paramAt } from "../project-core/effects";
import type { Clip } from "../project-core";

// gradeCode writes the input points and segment lengths as six-decimal literals.
function curve(points: Curves["master"], x: number) {
  if (!points) return x;
  const literal = (n: number) => Number(n.toFixed(6));
  for (let i = 1; i < points.length; i++) {
    const [a,v] = points[i-1], [b,w] = points[i];
    if (x < literal(b))
      return literal(v) + (literal(w) - literal(v)) * ((x - literal(a)) / literal(b-a));
  }
  return literal(points.at(-1)![1]);
}

/**
 * Only the separable portion of the built-in SDR shader is a byte lookup.
 * Compare the exact shader, not just its grade ID (instances are editable).
 * Reuse the decoder's RGBA frame in place and leave source timing, alpha,
 * subsequent masks, composition and encoding on the normal export path.
 */
export function staticGrade(clip: Clip, grades?: Grade[]) {
  const custom = clip.effects?.filter(e => e.type === "custom");
  if (custom?.length !== 1) return;
  const e = custom[0], g = grades?.find(item => item.id === e.gradeId);
  if (!g || g.version !== 1 || g.portrait || g.cube !== undefined ||
      e.keys?.length || e.masks?.length || e.params.rampIn || e.params.rampOut ||
      e.from > clip.in || e.to < clip.in + clip.duration * (clip.speed ?? 1) ||
      e.code !== gradeCode(gradeShader, g.curves)) return;

  const value = (k:string) => paramAt(e,k,clip.in);
  if (value("shadows") || value("highlights")) return; // depend on RGB luminance
  const black = value("blackPoint"), span = value("whitePoint") - black;
  const strength = value("strength"), temperature = value("temperature");
  const clamp = (n:number) => Math.min(1, Math.max(0,n));
  const [red,green,blue] = (["red","green","blue"] as const).map((key,i) => {
    const gain = 2 ** (value("exposure") + [temperature,-value("tint"),-temperature][i]);
    const table = new Uint8Array(256);
    for (let j=0; j<table.length; j++) {
      const x = j/255;
      const linear = clamp((x*gain-black)/span);
      const c = curve(g.curves?.[key],curve(g.curves?.master,linear));
      table[j] = Math.round(255 * clamp(x + strength*(clamp(c)-x)));
    }
    return table;
  });
  return (rgba:Uint8Array) => {
    for (let i=0;i<rgba.length;i+=4) {
      rgba[i] = red[rgba[i]];
      rgba[i+1] = green[rgba[i+1]];
      rgba[i+2] = blue[rgba[i+2]];
    }
  };
}
