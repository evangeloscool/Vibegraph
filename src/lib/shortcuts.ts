export const tools: Record<string, string> = {
  w: 'Object select',
  l: 'Marquee / lasso',
  m: 'Mask brush',
  b: 'Brush',
  e: 'Eraser',
  i: 'Eyedropper',
  h: 'Hand',
  c: 'Crop',
  t: 'Text',
  q: 'Retouch',
  g: 'Magic grab',
  k: 'Bucket',
  j: 'Heal selection',
  a: 'Auto tone',
  y: 'History brush',
  p: 'Pen',
  u: 'Shape',
};
export const keys = [...Object.keys(tools), 'f', 'n', 'r', 'z'];
export function resolveKey(key: string, bindings: Record<string, string>) {
  if (!keys.includes(key)) return key;
  return Object.keys(tools).find((id) => (bindings[id] ?? id) === key) ?? '';
}
export function assignKey(bindings: Record<string, string>, id: string, key: string) {
  const other = resolveKey(key, bindings);
  return { ...bindings, ...(other ? { [other]: bindings[id] ?? id } : {}), [id]: key };
}

// Keep the same physical tool bindings with a non-Latin keyboard layout.
export function shortcutLetter(e: Pick<KeyboardEvent, 'key' | 'code'>) {
  return /^Key[A-Z]$/.test(e.code) && !/^[a-z]$/i.test(e.key) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
}
