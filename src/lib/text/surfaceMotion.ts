import { squareToQuad, type Pt } from '../layers/freeTransform';
import type { SurfaceQuad } from './surfaceText';

export type Placement = { offset?: Pt; wrap?: number };

/** Inverts a 3x3 matrix stored row-major [m0..m8]. */
export function invert3x3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
}

/** Inverse cylindrical projection. Wrap is the visible half-angle in radians. */
export function arcCoordinate(u: number, wrap = 0) {
  if (wrap < 0.001) return u;
  const x = Math.max(-1, Math.min(1, (2 * u - 1) * Math.sin(wrap)));
  return 0.5 + Math.asin(x) / (2 * wrap);
}

export function movedOffset(surface: Placement & { quad: SurfaceQuad; curve?: number }, start: Pt, end: Pt): Pt {
  const { tl, tr, br, bl } = surface.quad;
  const inv = invert3x3(squareToQuad([tl, tr, br, bl]));
  const origin: Pt = surface.offset ?? [0, 0];
  if (!inv) return origin;
  function local([x, y]: Pt): Pt {
    const m = inv!;
    const d = m[6] * x + m[7] * y + m[8];
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    const u = clamp((m[0] * x + m[1] * y + m[2]) / d);
    const v = clamp((m[3] * x + m[4] * y + m[5]) / d);
    return [arcCoordinate(u, surface.wrap), v - (surface.curve ?? 0) * 4 * u * (1 - u)];
  }
  const a = local(start),
    b = local(end);
  const move = (i: number) =>
    Number.isFinite(b[i] - a[i]) ? Math.max(-0.5, Math.min(0.5, origin[i] + b[i] - a[i])) : origin[i];
  return [move(0), move(1)];
}
