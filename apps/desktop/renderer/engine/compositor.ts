import { LAYER, type MaskSetData } from "./contract";
import { compileCustom, setCustomUniforms } from "../../../../packages/project-core/custom-effect";

/**
 * WebGL2 compositor on one of the worker's OffscreenCanvases (one per band). Each layer is a VideoFrame or an
 * ImageBitmap drawn where the layer table puts it: crop and fit as the image box, round corners / circle / top
 * corners and wipes as masks by signed distance, the layout's soft shadow and thin stroke, and opacity. A see-through
 * video brings its alpha as a second frame (full-range luma), sampled the same way and multiplied in.
 * Coordinates are project canvas pixels (y down); the canvas may be any size with the project's aspect.
 */
const VS = `#version 300 es
in vec2 p;
uniform vec4 quad;   // canvas px: x, y, w, h
uniform vec2 canvas; // project canvas size
out vec2 pos;
void main(){
  pos = quad.xy + p * quad.zw;
  gl_Position = vec4(pos.x / canvas.x * 2.0 - 1.0, 1.0 - pos.y / canvas.y * 2.0, 0.0, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec2 pos;
uniform sampler2D tex;
uniform sampler2D alphaTex;
uniform float hasAlpha;
uniform vec4 box, content, image, clipr;
uniform vec4 shape; // radius, top corners only, circle, opacity
uniform vec4 fx;    // elevation, plain shadow, margin, chrome by the page
uniform float px;   // canvas px per device pixel (edge softness)
uniform float hasPicture;
uniform vec2 tap;    // minifying: half the source footprint of one device pixel, in uv (0 = one plain sample)
uniform vec2 fxBlur;   // blur sigma (canvas px), weight
uniform vec4 fxColour; // brightness, contrast, saturation, weight
// Masks (packages/project-core/masks.ts; keep in step): per mask a = target, mode, kind, channel; b = box; c = radius, softness, grow.
uniform int maskCount;
uniform vec4 maskA[12];
uniform vec4 maskB[12];
uniform vec4 maskC[12];
uniform int pathCount;
uniform vec2 pathPts[32];
uniform sampler2D maskTex;
uniform float maskFile; // 0 none, 1 read .r (an alpha frame), 2 read brightness
out vec4 color;
const float PI = 3.141592653589793;

float sdShape(vec2 p) {
  vec2 c = box.xy + box.zw * 0.5, h = box.zw * 0.5, q = p - c;
  if (shape.z > 0.5) return length(q) - min(h.x, h.y);
  float r = (shape.y > 0.5 && q.y > 0.0) ? 0.0 : min(shape.x, min(h.x, h.y));
  vec2 d = abs(q) - h + r;
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
}
float inside(float d) { return clamp(0.5 - d / px, 0.0, 1.0); }
float rectMask(vec2 p, vec4 r) {
  vec2 a = clamp((p - r.xy) / px + 0.5, 0.0, 1.0), b = clamp((r.xy + r.zw - p) / px + 0.5, 0.0, 1.0);
  return a.x * a.y * b.x * b.y;
}
// Gaussian-blurred rounded box (Evan Wallace, "Fast rounded rectangle shadows", CC0).
float gaussian(float x, float s) { return exp(-(x * x) / (2.0 * s * s)) / (sqrt(2.0 * PI) * s); }
vec2 erf2(vec2 x) { vec2 s = sign(x), a = abs(x); x = 1.0 + (0.278393 + (0.230389 + 0.078108 * (a * a)) * a) * a; x *= x; return s - s / (x * x); }
float shadowX(float x, float y, float s, float corner, vec2 half_) {
  float delta = min(half_.y - corner - abs(y), 0.0);
  float curved = half_.x - corner + sqrt(max(0.0, corner * corner - delta * delta));
  vec2 integral = 0.5 + 0.5 * erf2((x + vec2(-curved, curved)) * (sqrt(0.5) / s));
  return integral.y - integral.x;
}
// topOnly: only the top corners are round (rows below the centre use square corners).
float boxShadow(vec2 lower, vec2 upper, vec2 point, float s, float corner, bool topOnly) {
  vec2 center = (lower + upper) * 0.5, half_ = (upper - lower) * 0.5;
  point -= center;
  float low = point.y - half_.y, high = point.y + half_.y;
  float start = clamp(-3.0 * s, low, high), end = clamp(3.0 * s, low, high);
  float step = (end - start) / 4.0, y = start + step * 0.5, value = 0.0;
  for (int i = 0; i < 4; i++) { float row = point.y - y; value += shadowX(point.x, row, s, topOnly && row > 0.0 ? 0.0 : corner, half_) * gaussian(y, s) * step; y += step; }
  return value;
}
float shapeShadow(vec2 p, float dy, float s) {
  vec2 c = box.xy + box.zw * 0.5, h = box.zw * 0.5;
  float corner = min(shape.x, min(h.x, h.y));
  if (shape.z > 0.5) { float r = min(h.x, h.y); h = vec2(r); corner = r; }
  return boxShadow(c - h + vec2(0.0, dy), c + h + vec2(0.0, dy), p, max(s, 0.3), corner, shape.z < 0.5 && shape.y > 0.5);
}

// Signed distance to mask i's shape in shares of the clip box's shorter side (masks.ts shapeDistance).
float maskDistance(int i, vec2 p) {
  vec2 W = box.zw, q = (p - box.xy);
  float short_ = min(W.x, W.y);
  if (maskA[i].z > 2.5) {
    float d = 1e9; bool ins = false;
    for (int k = 0; k < 32; k++) {
      if (k >= pathCount) break;
      int j = k == 0 ? pathCount - 1 : k - 1;
      vec2 a = pathPts[k] * W, b = pathPts[j] * W, e = b - a, w = q - a;
      float t = clamp(dot(w, e) / max(1e-9, dot(e, e)), 0.0, 1.0);
      d = min(d, length(w - e * t));
      if ((a.y > q.y) != (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) ins = !ins;
    }
    return (ins ? -d : d) / short_;
  }
  vec2 bs = maskB[i].zw * W, c = maskB[i].xy * W + bs * 0.5, r0 = q - c;
  if (maskA[i].z > 1.5) return (length(r0) - min(bs.x, bs.y) * 0.5) / short_;
  float r = maskA[i].z > 0.5 ? min(maskC[i].x * min(bs.x, bs.y), min(bs.x, bs.y) * 0.5) : 0.0;
  vec2 d = abs(r0) - bs * 0.5 + r;
  return (min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r) / short_;
}
// maskAlpha() of the masks aimed at target (0 the clip, 1 blur, 2 colour); 1 when there are none.
float maskValue(float target, vec2 p, vec2 uv) {
  float keep = 0.0, cut = 0.0; bool keeps = false;
  for (int i = 0; i < 12; i++) {
    if (i >= maskCount) break;
    if (abs(maskA[i].x - target) > 0.5) continue;
    float cov;
    if (maskA[i].z > 3.5) {
      if (maskFile < 0.5) continue; // a mask file that can't be read yet: the clip shows without it
      vec4 m = texture(maskTex, uv);
      float v = maskFile < 1.5 ? m.r : dot(m.rgb, vec3(0.2126, 0.7152, 0.0722));
      cov = (maskC[i].y == 0.0 && maskC[i].z == 0.0) ? v : clamp(0.5 - (0.5 - v - maskC[i].z) / max(maskC[i].y, 1.0 / 255.0), 0.0, 1.0);
    } else {
      float pxn = px / min(box.z, box.w);
      cov = clamp(0.5 - (maskDistance(i, p) - maskC[i].z) / max(maskC[i].y, pxn), 0.0, 1.0);
    }
    if (maskA[i].y > 0.0) { keeps = true; keep = max(keep, cov); } else cut = max(cut, cov);
  }
  return clamp((keeps ? keep : 1.0) - cut, 0.0, 1.0);
}
// Gaussian blur of the picture (sigma in canvas px), 7×7 taps over ±2.25 sigma, read from a smaller copy of the
// picture (mipmap) whose texels are about half a tap apart, so a big blur stays smooth instead of showing copies.
vec4 blurred(vec2 c) {
  vec2 s = fxBlur.x / image.zw;
  float lod = max(0.0, log2(0.5 * fxBlur.x * float(textureSize(tex, 0).x) / image.z));
  vec4 sum = vec4(0.0); float wsum = 0.0;
  for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) {
    vec2 o = vec2(float(x), float(y)) * 0.75;
    float w = exp(-0.5 * dot(o, o));
    sum += textureLod(tex, clamp(c + o * s, 0.0, 1.0), lod) * w; wsum += w;
  }
  return sum / wsum;
}
vec3 colourAdjust(vec3 c) {
  vec3 a = clamp((c - 0.5) * fxColour.y + 0.5 + fxColour.x, 0.0, 1.0);
  float l = dot(a, vec3(0.2126, 0.7152, 0.0722));
  return clamp(l + (a - l) * fxColour.z, 0.0, 1.0);
}

void main() {
  vec2 p = pos;
  float d = sdShape(p), inPic = inside(d);
  float wipe = rectMask(p, vec4(clipr.xy, clipr.zw - clipr.xy));
  vec4 pic = vec4(0.0);
  if (hasPicture > 0.5) {
    vec2 uv = (p - image.xy) / image.zw;
    float m = inPic * rectMask(p, content) * rectMask(p, image);
    if (m > 0.0) {
      vec2 c = clamp(uv, 0.0, 1.0);
      // A big picture drawn small: four bilinear taps spread over the pixel's footprint (a box filter), instead of
      // mipmaps rebuilt for every 4K frame.
      pic = tap.x > 0.0
        ? 0.25 * (texture(tex, c + vec2(-tap.x, -tap.y)) + texture(tex, c + vec2(tap.x, -tap.y)) + texture(tex, c + vec2(-tap.x, tap.y)) + texture(tex, c + tap))
        : texture(tex, c);
      // Effects in export order: blur, then colour, each mixed in by its weight and its own masks.
      if (fxBlur.y > 0.0) pic = mix(pic, blurred(c), fxBlur.y * (maskCount > 0 ? maskValue(1.0, p, c) : 1.0));
      if (fxColour.w > 0.0) pic.rgb = mix(pic.rgb, colourAdjust(pic.rgb), fxColour.w * (maskCount > 0 ? maskValue(2.0, p, c) : 1.0));
      if (maskCount > 0) m *= maskValue(0.0, p, c);
      pic *= m;
      // Premultiplied: colour and coverage both scale by the alpha.
      if (hasAlpha > 0.5) pic *= tap.x > 0.0
        ? 0.25 * (texture(alphaTex, c + vec2(-tap.x, -tap.y)).r + texture(alphaTex, c + vec2(tap.x, -tap.y)).r + texture(alphaTex, c + vec2(-tap.x, tap.y)).r + texture(alphaTex, c + tap).r)
        : texture(alphaTex, c).r;
    }
  }
  vec4 outv = pic;
  if (fx.w < 0.5) {
    float e = fx.x, sh = 0.0;
    if (e > 0.0) {
      float s1 = 0.42 * shapeShadow(p, 28.0 * e, 40.0 * e), s2 = 0.28 * shapeShadow(p, 6.0 * e, 9.0 * e);
      sh = s2 + s1 * (1.0 - s2);
      // Thin 14% white line just inside the picture edge.
      float lw = max(1.0, 1.5 * e);
      float line = inPic * clamp((d + lw) / px + 0.5, 0.0, 1.0) * 0.14;
      outv = vec4(1.0) * line + outv * (1.0 - line);
    } else if (fx.y > 0.0) {
      sh = fx.y * 0.55 * shapeShadow(p, 0.0, max(0.1, fx.z * 0.32));
    }
    sh *= 1.0 - inPic;
    outv = outv + vec4(0.0, 0.0, 0.0, sh) * (1.0 - outv.a);
  }
  color = outv * shape.w * wipe;
}`;

type Picture = VideoFrame | ImageBitmap;
/**
 * A layer to draw: its record (LAYER fields) and picture. "hold" = what this lane showed last. `alpha`: the picture's
 * alpha frame (see-through video); "hold" = the alpha this lane drew last, used only when it was drawn for the same
 * clip (`run`), else the layer is skipped this frame; none = opaque.
 */
type ShaderPass = { code: string; time: number; weight: number; values: ArrayLike<number> };
export type DrawLayer = { record: Float32Array; offset: number; picture: Picture | null | "hold"; alpha?: VideoFrame | "hold" | null; run?: string;
  /** The clip's masks (record field maskSet), and its mask file's frame: "hold" = the one drawn last for this clip;
   * null = none readable yet (the clip shows without it). `maskKind`: 1 = an alpha frame (read .r), 2 = brightness. */
  maskSet?: MaskSetData | null; mask?: VideoFrame | "hold" | null; maskKind?: number;
  /** Custom effect code showing on this layer (record fields custom…): its picture is drawn through it first. */
  prior?: import("../../../../packages/project-core/effects").EffectFrame["prior"];
  custom?: string };

export class Compositor {
  private gl: WebGL2RenderingContext;
  private u: Record<string, WebGLUniformLocation>;
  private textures: WebGLTexture[] = [];
  private alphaTextures: WebGLTexture[] = [];
  /** Which picture each texture holds, to skip re-uploads. */
  private uploaded: (Picture | null)[] = [];
  /** The picture each texture last made its smaller copies (mipmaps) from. */
  private mipped: (Picture | null)[] = [];
  /** Picture size held by each texture, so a layer can be drawn again from it ("hold"). */
  private sizes: { w: number; h: number }[] = [];
  private alphaUploaded: (VideoFrame | null)[] = [];
  private alphaSizes: { w: number; h: number }[] = [];
  /** The clip (run) each picture and alpha texture was drawn for: a held alpha never masks another clip. */
  private pictureRun: (string | undefined)[] = [];
  private alphaRun: (string | undefined)[] = [];
  private maskTextures: WebGLTexture[] = [];
  private maskUploaded: (VideoFrame | null)[] = [];
  private maskSizes: { w: number; h: number }[] = [];
  private maskRun: (string | undefined)[] = [];
  /** One program per custom effect code; code that does not compile keeps its message (the clip shows unchanged). */
  private customs = new Map<string, ReturnType<typeof compileCustom>>();
  /** Custom effect code → compile error, for the layers drawn last. */
  shaderErrors = new Map<string, string>();
  private customOut: { texture: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }[] = [];
  private main!: WebGLProgram;
  private quadBuffer!: WebGLBuffer;
  /** Project canvas size the records are in. */
  project = { width: 1920, height: 1080 };
  constructor(readonly canvas: OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, desynchronized: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(prog, 0, "p");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "program");
    gl.useProgram(prog);
    this.main = prog;
    const buf = gl.createBuffer()!;
    this.quadBuffer = buf;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(["quad", "canvas", "box", "content", "image", "clipr", "shape", "fx", "px", "hasPicture", "tex", "tap", "alphaTex", "hasAlpha",
      "fxBlur", "fxColour", "maskCount", "maskA", "maskB", "maskC", "pathCount", "pathPts", "maskTex", "maskFile"]
      .map((n) => [n, gl.getUniformLocation(prog, n)!]));
    gl.uniform1i(this.u.tex, 0);
    gl.uniform1i(this.u.alphaTex, 1);
    gl.uniform1i(this.u.maskTex, 2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  private pending: { width: number; height: number } | null = null;
  /** Applied just before the next draw: re-sizing clears the canvas, so the cleared state is never shown. */
  resize(width: number, height: number) {
    this.pending = { width, height };
  }
  private newTexture() {
    const gl = this.gl, t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** Uploads `picture` into `texture` unless it holds it already; same size: written in place (no new storage). */
  private upload(texture: WebGLTexture, picture: Picture, held: (Picture | null)[], sizes: { w: number; h: number }[], i: number) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    if (held[i] === picture) return;
    const size = "displayWidth" in picture ? { w: picture.displayWidth, h: picture.displayHeight } : { w: picture.width, h: picture.height };
    if (sizes[i]?.w === size.w && sizes[i]?.h === size.h) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    held[i] = picture;
    sizes[i] = size;
  }
  private texture(i: number) {
    while (this.textures.length <= i) {
      this.textures.push(this.newTexture());
      this.uploaded.push(null);
    }
    return this.textures[i];
  }
  /** Draws the layers (bottom first). A null picture or a zero key skips a layer. */
  draw(layers: DrawLayer[]) {
    if (this.pending && (this.canvas.width !== this.pending.width || this.canvas.height !== this.pending.height)) {
      this.canvas.width = this.pending.width;
      this.canvas.height = this.pending.height;
    }
    this.pending = null;
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height, P = this.project;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.u.canvas, P.width, P.height);
    gl.uniform1f(this.u.px, P.width / W);
    this.shaderErrors.clear();
    layers.forEach(({ record: r, offset: o, picture, alpha, run: newRun, maskSet, mask, maskKind, prior, custom }, i) => {
      if (!r[o + LAYER.key] || r[o + LAYER.opacity] <= 0.001) return;
      const passes = custom && r[o + LAYER.custom] ? [...(prior ?? []), {
        code: custom, time: r[o + LAYER.customTime], weight: r[o + LAYER.customWeight],
        values: r.subarray(o + LAYER.customValues, o + LAYER.STRIDE),
      }] : null;
      if (r[o + LAYER.picture] === -1) {
        if (passes) for (const pass of passes) this.adjust(pass);
        return;
      }
      if (!picture || (picture === "hold" && !this.sizes[i])) return;
      // The alpha drawn with a held picture is the one drawn last; one not decoded yet keeps the last one too, but
      // only its own clip's: another clip's or lane's mask (or none) would show the wrong shape, so skip a frame.
      const run = picture === "hold" ? this.pictureRun[i] : newRun;
      if (alpha === "hold" && (!this.alphaSizes[i] || this.alphaRun[i] !== run)) return;
      gl.activeTexture(gl.TEXTURE0);
      const tex0 = this.texture(i);
      if (picture !== "hold") { this.upload(tex0, picture, this.uploaded, this.sizes, i); this.pictureRun[i] = run; }
      else gl.bindTexture(gl.TEXTURE_2D, tex0);
      // A custom effect: the picture through its program into a texture the size of the picture, drawn instead.
      if (passes) {
        let input = this.textures[i], slot = i * 2;
        for (const pass of passes) {
          const result = this.shade(i, slot, input, pass);
          if (result) { input = result; slot ^= 1; }
        }
      }
      // A blurred layer reads smaller copies of its picture: made once per picture, only while it blurs.
      const blur = r[o + LAYER.blur + 1] > 0;
      if (blur && this.mipped[i] !== this.uploaded[i]) { gl.generateMipmap(gl.TEXTURE_2D); this.mipped[i] = this.uploaded[i]; }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, blur ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      // New textures bind on the active unit: make the alpha one only once unit 1 is active (unit 0 holds the picture).
      gl.activeTexture(gl.TEXTURE1);
      while (this.alphaTextures.length <= i) { this.alphaTextures.push(this.newTexture()); this.alphaUploaded.push(null); }
      if (alpha && alpha !== "hold") { this.upload(this.alphaTextures[i], alpha, this.alphaUploaded, this.alphaSizes, i); this.alphaRun[i] = run; }
      else gl.bindTexture(gl.TEXTURE_2D, this.alphaTextures[i]);
      gl.uniform1f(this.u.hasAlpha, alpha ? 1 : 0);
      // The mask file's frame (unit 2): a held one only for the same clip; none yet = drawn without that mask.
      gl.activeTexture(gl.TEXTURE2);
      while (this.maskTextures.length <= i) { this.maskTextures.push(this.newTexture()); this.maskUploaded.push(null); }
      let maskFile = 0;
      if (maskSet?.file && mask && mask !== "hold") { this.upload(this.maskTextures[i], mask, this.maskUploaded, this.maskSizes, i); this.maskRun[i] = run; maskFile = maskKind ?? 1; }
      else {
        gl.bindTexture(gl.TEXTURE_2D, this.maskTextures[i]);
        if (maskSet?.file && mask === "hold" && this.maskSizes[i] && this.maskRun[i] === run) maskFile = maskKind ?? 1;
      }
      gl.uniform1f(this.u.maskFile, maskFile);
      gl.uniform2f(this.u.fxBlur, r[o + LAYER.blur], r[o + LAYER.blur + 1]);
      gl.uniform4f(this.u.fxColour, r[o + LAYER.colour], r[o + LAYER.colour + 1], r[o + LAYER.colour + 2], r[o + LAYER.colour + 3]);
      gl.uniform1i(this.u.maskCount, maskSet?.count ?? 0);
      if (maskSet?.count) {
        gl.uniform4fv(this.u.maskA, maskSet.a); gl.uniform4fv(this.u.maskB, maskSet.b); gl.uniform4fv(this.u.maskC, maskSet.c);
        gl.uniform1i(this.u.pathCount, maskSet.pathCount);
        if (maskSet.pathCount) gl.uniform2fv(this.u.pathPts, maskSet.path);
      }
      const v = (k: number) => r[o + k];
      // Source pixels per device pixel; above 1.25 the shader filters over that footprint.
      const tex = this.sizes[i], mx = (tex.w / Math.max(1e-3, v(LAYER.image + 2))) * (P.width / W), my = (tex.h / Math.max(1e-3, v(LAYER.image + 3))) * (P.width / W);
      if (mx > 1.25 || my > 1.25) gl.uniform2f(this.u.tap, mx / 4 / tex.w, my / 4 / tex.h);
      else gl.uniform2f(this.u.tap, 0, 0);
      const e = v(LAYER.elevation), pad = v(LAYER.chrome) ? 0 : e ? 28 * e + 3 * 40 * e + 2 : v(LAYER.shadow) ? v(LAYER.margin) * 1.2 + 2 : 2;
      const bx = v(LAYER.box), by = v(LAYER.box + 1), bw = v(LAYER.box + 2), bh = v(LAYER.box + 3);
      // The quad: the box plus room for its shadow, kept inside the wipe.
      let x0 = bx - pad, y0 = by - pad, x1 = bx + bw + pad, y1 = by + bh + pad;
      x0 = Math.max(x0, v(LAYER.clip)); y0 = Math.max(y0, v(LAYER.clip + 1)); x1 = Math.min(x1, v(LAYER.clip + 2)); y1 = Math.min(y1, v(LAYER.clip + 3));
      if (x1 <= x0 || y1 <= y0) return;
      gl.uniform4f(this.u.quad, x0, y0, x1 - x0, y1 - y0);
      gl.uniform4f(this.u.box, bx, by, bw, bh);
      gl.uniform4f(this.u.content, v(LAYER.content), v(LAYER.content + 1), v(LAYER.content + 2), v(LAYER.content + 3));
      gl.uniform4f(this.u.image, v(LAYER.image), v(LAYER.image + 1), v(LAYER.image + 2), v(LAYER.image + 3));
      gl.uniform4f(this.u.clipr, v(LAYER.clip), v(LAYER.clip + 1), v(LAYER.clip + 2), v(LAYER.clip + 3));
      gl.uniform4f(this.u.shape, v(LAYER.radius), v(LAYER.topCorners), v(LAYER.circle), Math.min(1, v(LAYER.opacity)));
      gl.uniform4f(this.u.fx, e, v(LAYER.shadow), v(LAYER.margin), v(LAYER.chrome));
      gl.uniform1f(this.u.hasPicture, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
  }
  /** Runs the custom program over layer i's picture (bound on unit 0) and leaves the result bound on unit 0. */
  private shade(i: number, slot: number, input: WebGLTexture, {code, time, weight, values}: ShaderPass) {
    const gl = this.gl;
    if (!this.customs.has(code)) this.customs.set(code, compileCustom(gl, code));
    const c = this.customs.get(code)!;
    if ("error" in c) { this.shaderErrors.set(code, c.error); return; }
    const size = this.sizes[i];
    let out = this.customOut[slot];
    if (!out || out.w !== size.w || out.h !== size.h) {
      if (out) { gl.deleteTexture(out.texture); gl.deleteFramebuffer(out.fbo); }
      const texture = this.newTexture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size.w, size.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      out = this.customOut[slot] = { texture, fbo, w: size.w, h: size.h };
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.viewport(0, 0, size.w, size.h);
    gl.disable(gl.BLEND);
    gl.useProgram(c.program);
    setCustomUniforms(gl, c.uniforms, code, size, time, weight, values);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.useProgram(this.main);
    gl.bindTexture(gl.TEXTURE_2D, out.texture);
    // The blur below reads smaller copies of what is bound: of the shaded picture.
    this.mipped[i] = null;
    return out.texture;
  }
  private adjustTargets: { texture: WebGLTexture; fbo: WebGLFramebuffer }[] = [];
  private adjustSize = { w: 0, h: 0 };
  /**
   * An Adjust item: what is drawn so far (the lanes below it in this canvas) goes through its program and replaces
   * the canvas. Copied top row first (like a picture), so `uv` means the same as on a clip and in export.
   */
  private adjust({code, time, weight, values}: ShaderPass) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    if (!this.customs.has(code)) this.customs.set(code, compileCustom(gl, code));
    const c = this.customs.get(code)!;
    if ("error" in c) { this.shaderErrors.set(code, c.error); return; }
    gl.activeTexture(gl.TEXTURE0);
    if (this.adjustSize.w !== W || this.adjustSize.h !== H) {
      for (const t of this.adjustTargets) { gl.deleteTexture(t.texture); gl.deleteFramebuffer(t.fbo); }
      this.adjustTargets = [0, 1].map(() => {
        const texture = this.newTexture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        return { texture, fbo };
      });
      this.adjustSize = { w: W, h: H };
    }
    const [below, out] = this.adjustTargets;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, below.fbo);
    gl.blitFramebuffer(0, 0, W, H, 0, H, W, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo);
    gl.disable(gl.BLEND);
    gl.useProgram(c.program);
    gl.bindTexture(gl.TEXTURE_2D, below.texture);
    setCustomUniforms(gl, c.uniforms, code, { w: this.project.width, h: this.project.height }, time, weight, values);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, out.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, W, H, 0, H, W, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.enable(gl.BLEND);
    gl.useProgram(this.main);
  }
  /** A frame that is about to be closed must not stay referenced. */
  forget(frame: VideoFrame) {
    this.uploaded = this.uploaded.map((f) => (f === frame ? null : f));
    this.maskUploaded = this.maskUploaded.map((f) => (f === frame ? null : f));
    this.mipped = this.mipped.map((f) => (f === frame ? null : f));
  }
  /**
   * QA probe: the test clip draws its frame number as 16 black/white blocks across the top-left half of the
   * picture (one block = 1/32 of the width). Reads them back from what was just drawn (a full-frame, contain
   * layer). -1 if no picture.
   */
  readFrameNumber(layer: number) {
    const size = this.sizes[layer];
    if (!size) return { n: -1, flash: false };
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    const fw = size.w, fh = size.h;
    const s = Math.min(W / fw, H / fh), x0 = (W - fw * s) / 2, y0 = (H - fh * s) / 2;
    const block = (fw / 32) * s;
    const y = Math.round(y0 + block / 2);
    const row = new Uint8Array(W * 4);
    gl.readPixels(0, H - 1 - y, W, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    let n = 0;
    for (let b = 0; b < 16; b++) {
      const x = Math.min(W - 1, Math.round(x0 + block * (b + 0.5)));
      const v = (row[x * 4] + row[x * 4 + 1] + row[x * 4 + 2]) / 3;
      if (v > 128) n |= 1 << b;
    }
    // The flash frame (once a second) is white everywhere outside the number blocks.
    const k = Math.round(x0 + fw * s * 0.75) * 4;
    return { n, flash: row[k] > 200 && row[k + 1] > 200 && row[k + 2] > 200 };
  }
}
