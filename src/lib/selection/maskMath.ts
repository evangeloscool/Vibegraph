/** Mask arithmetic with no app state, so it can be tested on its own. */
export type SelectOp = 'new' | 'add' | 'subtract' | 'intersect';

/** Coverage over the whole photo: 0 (outside) to 255 (fully inside) per pixel. */
export interface ContentMask {
  w: number;
  h: number;
  a: Uint8Array;
}

/** Combines two masks of the same size, keeping soft edges. */
export function combine(base: ContentMask | null, next: ContentMask, op: SelectOp): ContentMask {
  if (!base || op === 'new') return next;
  const a = new Uint8Array(next.a.length);
  for (let i = 0; i < a.length; i++) {
    const p = base.a[i],
      q = next.a[i];
    a[i] = op === 'add' ? Math.max(p, q) : op === 'subtract' ? Math.round(p * (1 - q / 255)) : Math.min(p, q);
  }
  return { w: next.w, h: next.h, a };
}

/** "Brush" → "Brush 1", or the next free number. */
export function nextName(what: string, taken: string[]): string {
  let n = 0;
  for (const t of taken) {
    if (t.startsWith(`${what} `) && /^\d+$/.test(t.slice(what.length + 1))) n = Math.max(n, +t.slice(what.length + 1));
  }
  return `${what} ${n + 1}`;
}

/** Short fingerprint of a mask image, to tell whether it is still the same one. */
export const urlTag = (url: string | undefined) => (url ? `${url.length}:${url.slice(-48)}` : '');
