/**
 * GPU (WebGL2) version of the per-pixel colour pass in `applyPixelAdjustments`:
 * exposure, dehaze, highlights/shadows/whites, contrast, temperature/tint, hue,
 * HSL mixer, colour wheels, saturation/vibrance/B&W, tone curves and invert.
 *
 * The shader follows the CPU loop step by step (same formulas, 0–255 scale, float maths),
 * so results match within ±1 level. Neighbourhood steps (denoise, clarity, sharpen) stay on
 * the CPU. If WebGL2 is missing or the context is lost, callers fall back to the CPU loop.
 *
 * With `hi` (a 16-bit source, see hiBitSource.ts) each canvas pixel that still matches the
 * source is replaced by its 16-bit value before grading, and the output gets ±½-level dither,
 * so strong edits on RAW photos don't band.
 */
import type { HiBitInput } from './hiBitSource';

interface ColorPassParams {
  expMul: number;
  blackShift: number;
  dehazeAmt: number;
  hiAmt: number;
  shAmt: number;
  whiteShift: number;
  contrastFactor: number;
  tempR: number;
  tempB: number;
  tintG: number;
  tintRB: number;
  hasHue: boolean;
  cosH: number;
  sinH: number;
  satMul: number;
  vibAmt: number;
  gray: boolean;
  sat: boolean;
  invert: boolean;
  /** 4 x 256 curve LUTs: r, g, b, master. */
  curves: [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  hsl: { hueLut: Float32Array; satLut: Float32Array; lumLut: Float32Array } | null;
  wheels: { sh: number[]; mid: number[]; hi: number[]; shLum: number; midLum: number; hiLum: number } | null;
  /** Optional 16-bit source for this canvas. */
  hi?: HiBitInput;
  /**
   * 16-bit export: also read the result back as floats (RGBA, 0..1, top row first) into
   * `floatOut.data`, and skip the dither on both outputs. Left null if the GPU can't do it.
   */
  floatOut?: { data: Float32Array | null };
}

const VERT = `#version 300 es
in vec2 p;
out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 uv;
out vec4 outColor;
uniform sampler2D src;
uniform sampler2D curves;   // 256 x 1, RGBA = r, g, b, master LUT (0-1)
uniform sampler2D hslLut;   // 360 x 1, RGB = hue shift (deg), sat, lum
uniform sampler2D hiTex;    // 16-bit source (RGB16 normalised)
uniform int useHi;
uniform int noDither;
uniform vec3 hiU, hiV;      // canvas pixel -> source uv
uniform float canvasH;
uniform float expMul, blackShift, dehazeAmt, hiAmt, shAmt, whiteShift, contrastFactor;
uniform float tempR, tempB, tintG, tintRB, cosH, sinH, satMul, vibAmt;
uniform int doTone, doContrast, doTemp, hasHue, hasHsl, hasWheels, doGray, doSat, doInvert;
uniform vec3 shTint, midTint, hiTint, wheelLum;

float c255(float v) { return clamp(v, 0.0, 255.0); }

vec3 hslToRgb01(float h, float s, float l) {
  float hh = mod(h, 360.0);
  float c = (1.0 - abs(2.0 * l - 1.0)) * s;
  float x = c * (1.0 - abs(mod(hh / 60.0, 2.0) - 1.0));
  float m = l - c / 2.0;
  vec3 o;
  if (hh < 60.0) o = vec3(c, x, 0.0);
  else if (hh < 120.0) o = vec3(x, c, 0.0);
  else if (hh < 180.0) o = vec3(0.0, c, x);
  else if (hh < 240.0) o = vec3(0.0, x, c);
  else if (hh < 300.0) o = vec3(x, 0.0, c);
  else o = vec3(c, 0.0, x);
  return o + m;
}

float curve(int ch, float v) {
  // Interpolate between the 256 LUT entries so values between 8-bit levels keep their precision
  float x = c255(v);
  int i0 = int(floor(x));
  int i1 = min(255, i0 + 1);
  float a = texelFetch(curves, ivec2(i0, 0), 0)[ch];
  float b = texelFetch(curves, ivec2(i1, 0), 0)[ch];
  return mix(a, b, x - float(i0)) * 255.0;
}

void main() {
  vec4 px = texture(src, uv);
  if (useHi == 1) {
    vec3 p = vec3(gl_FragCoord.x, canvasH - gl_FragCoord.y, 1.0);
    vec2 t = vec2(dot(hiU, p), dot(hiV, p));
    if (t.x >= 0.0 && t.y >= 0.0 && t.x <= 1.0 && t.y <= 1.0) {
      vec3 h = texture(hiTex, t).rgb;
      // Only where earlier steps left the pixel alone (layers, filters etc. change it a lot)
      if (all(lessThan(abs(h - px.rgb), vec3(6.0 / 255.0)))) px.rgb = h;
    }
  }
  vec3 c = px.rgb * 255.0;

  c = c * expMul + blackShift;

  if (dehazeAmt > 0.0) {
    float dark = min(c.r, min(c.g, c.b)) / 255.0;
    float trans = max(0.28, 1.0 - dehazeAmt * 0.62 * dark);
    c = (c - 238.0 * (1.0 - trans)) / trans;
  } else if (dehazeAmt < 0.0) {
    float veil = -dehazeAmt * 0.42;
    c = c * (1.0 - veil) + vec3(228.0, 232.0, 238.0) * veil;
  }

  if (doTone == 1) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722)) / 255.0;
    float shM = max(0.0, 1.0 - l * 1.8);
    float hiM = max(0.0, (l - 0.45) * 1.8);
    c += shAmt * 72.0 * shM * shM + hiAmt * 72.0 * hiM * hiM + whiteShift * hiM;
  }

  if (doContrast == 1) c = (c - 128.0) * contrastFactor + 128.0;

  if (doTemp == 1) c += vec3(tempR + tintRB, tintG, tempB + tintRB);

  if (hasHue == 1) {
    c = vec3(
      dot(c, vec3(0.213 + cosH * 0.787 - sinH * 0.213, 0.715 - cosH * 0.715 - sinH * 0.715, 0.072 - cosH * 0.072 + sinH * 0.928)),
      dot(c, vec3(0.213 - cosH * 0.213 + sinH * 0.143, 0.715 + cosH * 0.285 + sinH * 0.14, 0.072 - cosH * 0.072 - sinH * 0.283)),
      dot(c, vec3(0.213 - cosH * 0.213 - sinH * 0.787, 0.715 - cosH * 0.715 + sinH * 0.715, 0.072 + cosH * 0.928 + sinH * 0.072)));
  }

  if (hasHsl == 1) {
    vec3 n = vec3(c255(c.r), c255(c.g), c255(c.b)) / 255.0;
    float mx = max(n.r, max(n.g, n.b));
    float mn = min(n.r, min(n.g, n.b));
    float d = mx - mn;
    if (d > 0.015) {
      float h;
      if (mx == n.r) h = 60.0 * mod((n.g - n.b) / d, 6.0);
      else if (mx == n.g) h = 60.0 * ((n.b - n.r) / d + 2.0);
      else h = 60.0 * ((n.r - n.g) / d + 4.0);
      if (h < 0.0) h += 360.0;
      vec3 lut = texelFetch(hslLut, ivec2(min(359, int(floor(h))), 0), 0).rgb;
      if (lut.x != 0.0 || lut.y != 0.0 || lut.z != 0.0) {
        float l0 = (mx + mn) * 0.5;
        float s0 = d / max(1e-5, 1.0 - abs(2.0 * l0 - 1.0));
        float cw = min(1.0, d * 5.5);
        float nh = mod(h + lut.x * cw + 360.0, 360.0);
        float ns = clamp(lut.y > 0.0 ? s0 / max(0.05, 1.0 - lut.y * 0.75 * cw) : s0 * (1.0 + lut.y * cw), 0.0, 1.0);
        vec3 o = hslToRgb01(nh, ns, l0);
        if (lut.z != 0.0) {
          float effL = lut.z * cw * 0.72;
          float target = effL > 0.0 ? max(o.r, max(o.g, o.b)) : min(o.r, min(o.g, o.b));
          o += (target - o) * abs(effL);
        }
        c = o * 255.0;
      }
    }
  }

  if (hasWheels == 1) {
    float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)) / 255.0, 0.0, 1.0);
    float sw = pow(1.0 - l, 2.1);
    float mw = 4.0 * l * (1.0 - l);
    float hw = pow(l, 2.1);
    c += sw * shTint + mw * midTint + hw * hiTint + (sw * wheelLum.x + mw * wheelLum.y + hw * wheelLum.z);
  }

  if (doGray == 1) {
    c = vec3(dot(c, vec3(0.299, 0.587, 0.114)));
  } else if (doSat == 1) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float mx = max(c.r, max(c.g, c.b));
    float mn = min(c.r, min(c.g, c.b));
    float cur = mx > 0.0 ? (mx - mn) / 255.0 : 0.0;
    c = luma + (c - luma) * max(0.0, satMul + vibAmt * (1.0 - cur));
  }

  c = vec3(curve(3, curve(0, c.r)), curve(3, curve(1, c.g)), curve(3, curve(2, c.b)));
  if (doInvert == 1) c = 255.0 - c;

  if (useHi == 1 && noDither == 0) {
    // ±½-level dither: hides the step between 8-bit output levels in smooth gradients
    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    c += n - 0.5;
  }
  outColor = vec4(c / 255.0, px.a);
}`;

interface GpuState {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  src: WebGLTexture;
  curves: WebGLTexture;
  hsl: WebGLTexture;
  /** 16-bit sources at the sizes used last: the quick preview's and the sharp picture's. Newest first. */
  hi: { tex: WebGLTexture; key: string }[];
  norm16: boolean;
  floatTarget: boolean;
  fbo: WebGLFramebuffer | null;
  fboTex: WebGLTexture | null;
  loc: Map<string, WebGLUniformLocation | null>;
}

let state: GpuState | null = null;
let failed = false;
/** Set localStorage 'vibegraph.gpu' to '0' to force the CPU path. */
const enabled = (globalThis.localStorage?.getItem('vibegraph.gpu') ?? '1') !== '0';

function compile(gl: WebGL2RenderingContext, type: number, text: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, text);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(sh) ?? 'shader compile failed');
  return sh;
}

function makeTexture(gl: WebGL2RenderingContext, filter: number): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function init(): GpuState | null {
  if (state) return state;
  if (failed || typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
    });
    if (!gl) throw new Error('WebGL2 not available');
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link failed');
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const ploc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(ploc);
    gl.vertexAttribPointer(ploc, 2, gl.FLOAT, false, 0, 0);

    const s: GpuState = {
      canvas,
      gl,
      prog,
      src: makeTexture(gl, gl.NEAREST),
      curves: makeTexture(gl, gl.NEAREST),
      hsl: makeTexture(gl, gl.NEAREST),
      hi: [
        { tex: makeTexture(gl, gl.LINEAR), key: '' },
        { tex: makeTexture(gl, gl.LINEAR), key: '' },
      ],
      norm16: !!gl.getExtension('EXT_texture_norm16'),
      floatTarget: !!gl.getExtension('EXT_color_buffer_float'),
      fbo: null,
      fboTex: null,
      loc: new Map(),
    };
    gl.uniform1i(gl.getUniformLocation(prog, 'src'), 0);
    gl.uniform1i(gl.getUniformLocation(prog, 'curves'), 1);
    gl.uniform1i(gl.getUniformLocation(prog, 'hslLut'), 2);
    gl.uniform1i(gl.getUniformLocation(prog, 'hiTex'), 3);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      state = null; // rebuilt on the next frame; the CPU path covers the gap
    });
    state = s;
    return s;
  } catch (err) {
    console.warn('[vibegraph] GPU rendering unavailable, using CPU:', err);
    failed = true;
    return null;
  }
}

function u(s: GpuState, name: string) {
  if (!s.loc.has(name)) s.loc.set(name, s.gl.getUniformLocation(s.prog, name));
  return s.loc.get(name)!;
}

/**
 * Runs the colour pass on the GPU and writes the result back into `ctx`.
 * Returns false (and leaves `ctx` untouched) when the GPU path can't run.
 */
/** Draws the pass into a 32-bit float target and reads it back (top row first). */
function renderFloat(s: GpuState, W: number, H: number): Float32Array | null {
  const { gl } = s;
  if (!s.floatTarget) return null;
  try {
    // Unit 4 first: makeTexture binds to the active unit, and on the first export that was one
    // of the pass's lookup textures, so the pass sampled its own target and read back zeros.
    gl.activeTexture(gl.TEXTURE4);
    if (!s.fbo) {
      s.fbo = gl.createFramebuffer();
      s.fboTex = makeTexture(gl, gl.NEAREST);
    }
    gl.bindTexture(gl.TEXTURE_2D, s.fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, H, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, s.fboTex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error('float target incomplete');
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const raw = new Float32Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, raw);
    // GL rows run bottom-up: flip
    const out = new Float32Array(W * H * 4);
    const row = W * 4;
    for (let y = 0; y < H; y++) out.set(raw.subarray((H - 1 - y) * row, (H - y) * row), y * row);
    return out;
  } catch (err) {
    console.warn('[vibegraph] 16-bit GPU readback unavailable:', err);
    return null;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // free the big texture
    gl.bindTexture(gl.TEXTURE_2D, s.fboTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, null);
  }
}

export function gpuColorPass(ctx: CanvasRenderingContext2D, p: ColorPassParams): boolean {
  if (!enabled) return false;
  const s = init();
  if (!s) return false;
  const { gl } = s;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (W > gl.getParameter(gl.MAX_TEXTURE_SIZE) || H > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return false;
  try {
    if (s.canvas.width !== W) s.canvas.width = W;
    if (s.canvas.height !== H) s.canvas.height = H;
    gl.viewport(0, 0, W, H);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, s.src);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ctx.canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    const lut = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      lut[i * 4] = p.curves[0][i];
      lut[i * 4 + 1] = p.curves[1][i];
      lut[i * 4 + 2] = p.curves[2][i];
      lut[i * 4 + 3] = p.curves[3][i];
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, s.curves);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);

    if (p.hsl) {
      const h = new Float32Array(360 * 4);
      for (let i = 0; i < 360; i++) {
        h[i * 4] = p.hsl.hueLut[i];
        h[i * 4 + 1] = p.hsl.satLut[i];
        h[i * 4 + 2] = p.hsl.lumLut[i];
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, s.hsl);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 360, 1, 0, gl.RGBA, gl.FLOAT, h);
    }

    // 16-bit source: needs EXT_texture_norm16 (desktop Chromium / WebView2); otherwise 8-bit only
    const hi = p.hi && s.norm16 ? p.hi : undefined;
    if (hi && s.hi[0].key !== hi.key) s.hi.reverse();
    if (hi) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, s.hi[0].tex);
    }
    if (hi && s.hi[0].key !== hi.key) {
      const RGB16_EXT = 0x8054;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      gl.texImage2D(gl.TEXTURE_2D, 0, RGB16_EXT, hi.width, hi.height, 0, gl.RGB, gl.UNSIGNED_SHORT, hi.data);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      s.hi[0].key = hi.key;
    }
    gl.uniform1i(u(s, 'useHi'), hi ? 1 : 0);
    if (hi) {
      gl.uniform3fv(u(s, 'hiU'), hi.map.slice(0, 3));
      gl.uniform3fv(u(s, 'hiV'), hi.map.slice(3, 6));
      gl.uniform1f(u(s, 'canvasH'), H);
    }

    const f = (n: string, v: number) => gl.uniform1f(u(s, n), v);
    const i = (n: string, v: boolean) => gl.uniform1i(u(s, n), v ? 1 : 0);
    f('expMul', p.expMul);
    f('blackShift', p.blackShift);
    f('dehazeAmt', p.dehazeAmt);
    f('hiAmt', p.hiAmt);
    f('shAmt', p.shAmt);
    f('whiteShift', p.whiteShift);
    f('contrastFactor', p.contrastFactor);
    f('tempR', p.tempR);
    f('tempB', p.tempB);
    f('tintG', p.tintG);
    f('tintRB', p.tintRB);
    f('cosH', p.cosH);
    f('sinH', p.sinH);
    f('satMul', p.satMul);
    f('vibAmt', p.vibAmt);
    i('doTone', p.hiAmt !== 0 || p.shAmt !== 0 || p.whiteShift !== 0);
    i('doContrast', p.contrastFactor !== 1);
    i('doTemp', p.tempR !== 0 || p.tintG !== 0 || p.tintRB !== 0);
    i('hasHue', p.hasHue);
    i('hasHsl', !!p.hsl);
    i('hasWheels', !!p.wheels);
    i('doGray', p.gray);
    i('doSat', p.sat);
    i('doInvert', p.invert);
    const w = p.wheels;
    gl.uniform3fv(u(s, 'shTint'), w ? w.sh : [0, 0, 0]);
    gl.uniform3fv(u(s, 'midTint'), w ? w.mid : [0, 0, 0]);
    gl.uniform3fv(u(s, 'hiTint'), w ? w.hi : [0, 0, 0]);
    gl.uniform3fv(u(s, 'wheelLum'), w ? [w.shLum, w.midLum, w.hiLum] : [0, 0, 0]);

    gl.uniform1i(u(s, 'noDither'), p.floatOut ? 1 : 0);
    if (p.floatOut) p.floatOut.data = renderFloat(s, W, H);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (gl.isContextLost()) return false;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'copy';
    ctx.filter = 'none';
    ctx.drawImage(s.canvas, 0, 0);
    ctx.restore();
    return true;
  } catch (err) {
    console.warn('[vibegraph] GPU pass failed, using CPU:', err);
    return false;
  }
}
