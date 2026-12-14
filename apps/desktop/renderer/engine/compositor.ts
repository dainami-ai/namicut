/**
 * Minimal WebGL2 compositor on the worker's OffscreenCanvas: each layer is a decoded VideoFrame drawn full frame
 * (contain), bottom to top. Crop, layout rects, shapes and transitions come in Step 2 (layer table).
 */
const VS = `#version 300 es
in vec2 p; uniform vec4 box; out vec2 uv;
void main(){ uv = vec2(p.x, 1.0 - p.y); vec2 q = box.xy + p * box.zw; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }`;
const FS = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D tex; out vec4 color;
void main(){ color = texture(tex, uv); }`;

export class Compositor {
  private gl: WebGL2RenderingContext;
  private box: WebGLUniformLocation;
  private textures: WebGLTexture[] = [];
  /** Which frame each texture holds, to skip re-uploads. */
  private uploaded: (VideoFrame | null)[] = [];
  /** Picture size held by each texture, so a layer can be drawn again from it ("hold"). */
  private sizes: { w: number; h: number }[] = [];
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
    gl.linkProgram(prog);
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.box = gl.getUniformLocation(prog, "box")!;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  resize(width: number, height: number) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }
  private texture(i: number) {
    const gl = this.gl;
    while (this.textures.length <= i) {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.textures.push(t);
      this.uploaded.push(null);
    }
    return this.textures[i];
  }
  /** Draws the layers (bottom first). null skips a layer; "hold" draws what that layer showed last. */
  draw(layers: (VideoFrame | null | "hold")[]) {
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    layers.forEach((frame, i) => {
      if (!frame || (frame === "hold" && !this.sizes[i])) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture(i));
      if (frame !== "hold" && this.uploaded[i] !== frame) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
        this.uploaded[i] = frame;
        this.sizes[i] = { w: frame.displayWidth, h: frame.displayHeight };
      }
      // Contain: the whole picture, centred, aspect kept.
      const fw = this.sizes[i].w, fh = this.sizes[i].h;
      const s = Math.min(W / fw, H / fh), w = (fw * s) / W, h = (fh * s) / H;
      gl.uniform4f(this.box, (1 - w) / 2, (1 - h) / 2, w, h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
  }
  /** A frame that is about to be closed must not stay referenced. */
  forget(frame: VideoFrame) {
    this.uploaded = this.uploaded.map((f) => (f === frame ? null : f));
  }
  /**
   * QA probe: the test clip draws its frame number as 16 black/white blocks across the top-left half of the
   * picture (one block = 1/32 of the width). Reads them back from what was just drawn. -1 if no picture.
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
