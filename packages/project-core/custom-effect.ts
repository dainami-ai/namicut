import { tableData, uploadTable } from "./colour-tables";
/**
 * Custom effects: `{ type: "custom", params, code }`. `code` is GLSL ES 3.0 that defines `vec4 effect(vec2 uv)` and
 * declares its sliders as `uniform float <name>; // @param min..max = default`. It may read `image` (the picture, or
 * for an Adjust item everything below it), `resolution` (pixels), `time` (seconds since the effect started).
 * Preview (compositor.ts) and export (packages/motion/shader-export.ts) both compile `customShaderSource(code)` and
 * set `customUniforms()`, so the two draw the same pixels.
 */
export type CustomParam = { name: string; min: number; max: number; default: number };

const PARAM = /^\s*uniform\s+float\s+([A-Za-z_]\w*)\s*;\s*\/\/\s*@param\s+(-?[\d.]+(?:e-?\d+)?)\s*\.\.\s*(-?[\d.]+(?:e-?\d+)?)\s*(?:=\s*(-?[\d.]+(?:e-?\d+)?))?/;
const tables = new WeakMap<object,WebGLTexture>();
const RESERVED = new Set(["image", "resolution", "time", "weight", "easing", "rampIn", "rampOut", "__proto__"]);
/** Most sliders one custom effect has (the preview sends them in the layer record). */
export const CUSTOM_PARAMS = 8;
export const CUSTOM_CODE_MAX = 20000;

// Avoid splitting an embedded LUT once per slider per rendered frame.
const parameters = new Map<string, CustomParam[]>();
/** The sliders `code` declares, in order. */
export function customParams(code: string): CustomParam[] {
  const cached = parameters.get(code);
  if (cached) return cached;
  const out: CustomParam[] = [];
  for (const line of code.split("\n")) {
    const m = PARAM.exec(line);
    if (!m || RESERVED.has(m[1])) continue;
    const min = Number(m[2]), max = Number(m[3]);
    out.push({ name: m[1], min, max, default: m[4] === undefined ? min : Math.min(max, Math.max(min, Number(m[4]))) });
  }
  if (code.length <= CUSTOM_CODE_MAX) {
    if (parameters.size >= 32) parameters.delete(parameters.keys().next().value!);
    for (const param of out) Object.freeze(param);
    Object.freeze(out);
    parameters.set(code, out);
  }
  return out;
}

/** The full fragment shader both preview and export compile. The picture shows unchanged outside the effect's weight. */
export function customShaderSource(code: string) {
  return `#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec2 resolution;
uniform float time;
uniform float weight;
in vec2 uv;
out vec4 fragColor;
#line 1
${code}
void main(){ vec4 base = texture(image, uv); fragColor = mix(base, effect(uv), weight); }`;
}
/** The vertex shader for a full-picture pass into a texture whose first row is the picture's top (uv 0,0 = top left). */
export const CUSTOM_VERTEX = `#version 300 es
in vec2 p;
out vec2 uv;
void main(){ uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

/** Plain checks before compiling (the compiler gives the rest). Returns a message, or "" when it looks right. */
export function customCodeProblem(code: unknown): string {
  if (typeof code !== "string" || !code.trim()) return "A custom effect needs code: GLSL that defines vec4 effect(vec2 uv)";
  try { tableData(code); } catch { return "Damaged embedded LUT"; }
  if (code.length > CUSTOM_CODE_MAX) return `Custom effect code is up to ${CUSTOM_CODE_MAX} characters`;
  if (!/\bvec4\s+effect\s*\(\s*vec2\s+\w+\s*\)/.test(code)) return "Custom effect code must define vec4 effect(vec2 uv)";
  if (/#\s*version|\bvoid\s+main\s*\(/.test(code)) return "Custom effect code has no #version or main(): NamiCut adds them";
  const params = customParams(code);
  if (params.some(p => !(p.max > p.min) || !Number.isFinite(p.max - p.min) || !Number.isFinite(p.default)))
    return "Each slider needs a finite range with min below max";
  if (new Set(params.map(p => p.name)).size !== params.length) return "Each slider needs a different name";
  if (params.length > CUSTOM_PARAMS) return `A custom effect has up to ${CUSTOM_PARAMS} sliders`;
  return "";
}

/** First line of a compiler log, made short and plain. */
export function shaderError(log: string) {
  const line = log.split("\n").map((l) => l.trim()).find(Boolean) ?? "Shader did not compile";
  return "Shader error: " + line.replace(/^ERROR:\s*/, "").slice(0, 300);
}

/** Compiles and links a custom effect program, or returns the compiler's message. Shared by preview and export. */
export function compileCustom(gl: WebGL2RenderingContext, code: string): { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> } | { error: string } {
  const problem = customCodeProblem(code);
  if (problem) return { error: problem };
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (gl.getShaderParameter(s, gl.COMPILE_STATUS)) return s;
    const log = gl.getShaderInfoLog(s) || "";
    gl.deleteShader(s);
    throw new Error(log);
  };
  try {
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, CUSTOM_VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, customShaderSource(code)));
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "");
    const names = ["image", "resolution", "time", "weight", "easing", "rampIn", "rampOut", "__proto__", ...customParams(code).map((p) => p.name)];
    const uniforms = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(program, n)]));
    const data=tableData(code);
    if (data) {
      uniforms.namiCube=gl.getUniformLocation(program,"namiCube");
      tables.set(uniforms,uploadTable(gl,data));
    }
    return { program, uniforms };
  } catch (e) {
    return { error: shaderError(String((e as Error).message)) };
  }
}

/** Sets a compiled program's uniforms (image on texture unit 0). */
export function setCustomUniforms(gl: WebGL2RenderingContext, u: Record<string, WebGLUniformLocation | null>, code: string, size: { w: number; h: number }, time: number, weight: number, values: ArrayLike<number>) {
  const table=tables.get(u);
  if(table) {
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D,table);
    gl.uniform1i(u.namiCube,7);
    gl.activeTexture(gl.TEXTURE0);
  }
  gl.uniform1i(u.image, 0);
  gl.uniform2f(u.resolution, size.w, size.h);
  gl.uniform1f(u.time, time);
  gl.uniform1f(u.weight, weight);
  customParams(code).forEach((p, i) => gl.uniform1f(u[p.name], values[i] ?? p.default));
}
