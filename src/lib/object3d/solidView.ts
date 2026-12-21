/** Draws an object's raised shape turned and tilted, with the graphics card. No app state: used by the compositor. */
import { readRelief, type Relief } from './relief';

type Source = (HTMLImageElement | HTMLCanvasElement) & { width: number; height: number };
type Box = { x: number; y: number; w: number; h: number };

/** Room around the object for what sticks out when it turns, in shares of its box. */
export const SOLID_PAD = 0.3;
/** How far the nearest part stands out from the farthest, in shares of the object's mean size. */
const DEPTH = 0.35;

const VERT = `#version 300 es
in vec2 p; in vec2 q; in float side;
uniform vec2 size, half_; uniform float depth, thick, mean_, dist; uniform vec4 turn;
out vec2 uv; out float back;
void main() {
  uv = p; back = side < 0.0 ? 1.0 : 0.0;
  // the front is exactly the depth that was read, so flat sides stay flat; all the body is behind it
  float z = (q.x - mean_) * depth - back * q.y * thick * 2.0;
  // undo the perspective at rest, so an unturned object is exactly the picture
  vec2 xy = (p - 0.5) * size * (dist - z) / dist;
  float x1 = xy.x * turn.x + z * turn.y, z1 = -xy.x * turn.y + z * turn.x;
  float y1 = xy.y * turn.z + z1 * turn.w, z2 = -xy.y * turn.w + z1 * turn.z;
  float w = (dist - z2) / dist;
  gl_Position = vec4(x1 / half_.x, -y1 / half_.y, -z2 / dist * 0.5 * w, w);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec2 uv; in float back; uniform sampler2D img; out vec4 o;
void main() {
  vec4 c = texture(img, uv);
  if (c.a < 0.5) discard;
  // the far side is never seen in the picture: a darker copy reads as shade
  o = vec4(c.rgb / c.a * mix(1.0, 0.72, back), 1.0);
}`;

type Mesh = { vao: WebGLVertexArrayObject; count: number; mean: number };
let gl: WebGL2RenderingContext | null | undefined;
let prog: WebGLProgram;
let texture: WebGLTexture;
let held = '';
const meshes = new Map<string, Mesh>();
const views = new Map<string, HTMLCanvasElement>();

function setup(): WebGL2RenderingContext | null {
  if (gl !== undefined && !gl?.isContextLost()) return gl;
  const c = document.createElement('canvas');
  gl = c.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  held = '';
  meshes.clear();
  if (!gl) return null;
  prog = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, FRAG],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(prog, s);
  }
  ['p', 'q', 'side'].forEach((n, i) => gl!.bindAttribLocation(prog, i, n));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn(
      '[3D] shader',
      gl.getProgramInfoLog(prog),
      ...(gl.getAttachedShaders(prog) ?? []).map((s) => gl!.getShaderInfoLog(s)),
    );
    return (gl = null);
  }
  texture = gl.createTexture()!;
  return gl;
}

function meshFor(g: WebGL2RenderingContext, r: Relief): Mesh {
  const id = `${r.w}x${r.h}|${r.data.length}|${r.data.slice(1000, 1400)}`;
  const hit = meshes.get(id);
  if (hit) return hit;
  const bytes = readRelief(r),
    n = r.w * r.h;
  const verts = new Float32Array(n * 2 * 5);
  let sum = 0,
    weight = 0;
  for (let s = 0; s < 2; s++)
    for (let i = 0; i < n; i++) {
      const x = i % r.w,
        y = (i - x) / r.w,
        o = (s * n + i) * 5;
      verts.set([x / (r.w - 1), y / (r.h - 1), bytes[i * 2] / 255, bytes[i * 2 + 1] / 255, s ? -1 : 1], o);
      if (!s && bytes[i * 2 + 1]) {
        sum += bytes[i * 2] / 255;
        weight++;
      }
    }
  const index = new Uint32Array((r.w - 1) * (r.h - 1) * 12);
  let k = 0;
  for (let s = 0; s < 2; s++)
    for (let y = 0; y < r.h - 1; y++)
      for (let x = 0; x < r.w - 1; x++) {
        const a = s * n + y * r.w + x,
          b = a + 1,
          c = a + r.w,
          d = c + 1;
        index.set([a, c, b, b, c, d], k);
        k += 6;
      }
  const vao = g.createVertexArray()!;
  g.bindVertexArray(vao);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, verts, g.STATIC_DRAW);
  [
    [0, 2, 0],
    [1, 2, 8],
    [2, 1, 16],
  ].forEach(([loc, size, off]) => {
    g.enableVertexAttribArray(loc);
    g.vertexAttribPointer(loc, size, g.FLOAT, false, 20, off);
  });
  g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ELEMENT_ARRAY_BUFFER, index, g.STATIC_DRAW);
  const m = { vao, count: index.length, mean: weight ? sum / weight : 0.5 };
  meshes.set(id, m);
  if (meshes.size > 6) {
    const old = meshes.keys().next().value!;
    g.deleteVertexArray(meshes.get(old)!.vao);
    meshes.delete(old);
  }
  return m;
}

/**
 * The object turned by `yaw` and tilted by `pitch` degrees, on a canvas that is SOLID_PAD of its box
 * larger on every side. `box` is in source pixels; `detail` = output pixels wanted per source pixel.
 * Null when the graphics card can't draw it.
 */
export function solidView(
  src: Source,
  key: string,
  box: Box,
  relief: Relief,
  yaw: number,
  pitch: number,
  detail: number,
): HTMLCanvasElement | null {
  const g = setup();
  if (!g) return null;
  const pad = 1 + SOLID_PAD * 2;
  const limit = Math.min(4096, g.getParameter(g.MAX_TEXTURE_SIZE)) / 2;
  const k = Math.min(Math.max(0.05, Math.min(1, detail)), limit / (Math.max(box.w, box.h) * pad));
  const W = Math.max(2, Math.round(box.w * pad * k)),
    H = Math.max(2, Math.round(box.h * pad * k));
  const size = `${key}|${box.x},${box.y},${box.w},${box.h}`;
  const id = `${size}|${W}|${yaw}|${pitch}|${relief.data.length}|${relief.data.slice(1000, 1032)}`;
  const seen = views.get(id);
  if (seen) return seen;

  const m = meshFor(g, relief);
  const canvas = g.canvas as HTMLCanvasElement;
  // drawn at twice the size and shrunk: smooth edges without half-see-through pixels hiding what is behind
  if (canvas.width !== W * 2 || canvas.height !== H * 2) {
    canvas.width = W * 2;
    canvas.height = H * 2;
  }
  g.viewport(0, 0, W * 2, H * 2);
  g.clearColor(0, 0, 0, 0);
  g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
  g.enable(g.DEPTH_TEST);
  g.useProgram(prog);
  g.bindTexture(g.TEXTURE_2D, texture);
  if (held !== size) {
    const fit = Math.min(1, 2048 / Math.max(box.w, box.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(box.w * fit));
    c.height = Math.max(1, Math.round(box.h * fit));
    c.getContext('2d')!.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, c);
    g.generateMipmap(g.TEXTURE_2D);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    held = size;
  }
  const mean = Math.sqrt(box.w * box.h);
  const u = (n: string) => g.getUniformLocation(prog, n);
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180;
  g.uniform2f(u('size'), box.w, box.h);
  g.uniform2f(u('half_'), (box.w * pad) / 2, (box.h * pad) / 2);
  g.uniform1f(u('depth'), DEPTH * mean);
  g.uniform1f(u('thick'), relief.thick * mean);
  g.uniform1f(u('mean_'), m.mean);
  g.uniform1f(u('dist'), 2.4 * Math.max(box.w, box.h));
  g.uniform4f(u('turn'), Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b));
  g.bindVertexArray(m.vao);
  g.drawElements(g.TRIANGLES, m.count, g.UNSIGNED_INT, 0);

  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const x = out.getContext('2d')!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, 0, 0, W, H);
  views.set(id, out);
  if (views.size > 8) views.delete(views.keys().next().value!);
  return out;
}
