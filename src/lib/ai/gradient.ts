import type { FillSpec } from '../layers/layerStack';

export const COLOR_KEYWORDS: Record<string, string> = {
  red: '#dc2626',
  crimson: '#dc2626',
  ruby: '#be123c',
  scarlet: '#ef4444',
  blue: '#2563eb',
  cobalt: '#2563eb',
  navy: '#1e3a8a',
  sky: '#0ea5e9',
  cyan: '#06b6d4',
  teal: '#0d9488',
  green: '#10b981',
  emerald: '#10b981',
  sage: '#65a30d',
  olive: '#4d7c0f',
  yellow: '#eab308',
  gold: '#d4a017',
  amber: '#d97706',
  orange: '#ea580c',
  purple: '#8b5cf6',
  violet: '#7c3aed',
  lavender: '#a78bfa',
  pink: '#ec4899',
  rose: '#f43f5e',
  magenta: '#d946ef',
  black: '#18181b',
  charcoal: '#27272a',
  white: '#f4f4f5',
  silver: '#94a3b8',
  grey: '#71717a',
  gray: '#71717a',
  brown: '#78350f',
  walnut: '#8b5a2b',
  copper: '#c26d42',
};

export function gradientStops(prompt: string) {
  if (!/\bgradient\b/i.test(prompt)) return null;
  const tokens = prompt.toLowerCase().match(/#[a-f0-9]{6}\b|\b[a-z]+\b/g) ?? [];
  const stops = tokens.map((t) => (t.startsWith('#') ? t : COLOR_KEYWORDS[t])).filter(Boolean);
  return stops.length === 2 ? { color: stops[0], color2: stops[1] } : null;
}

export function gradientFill(args: Record<string, unknown>): FillSpec | null {
  const color = String(args.color),
    color2 = String(args.color2);
  if (![color, color2].every((c) => /^#[0-9a-f]{6}$/i.test(c))) return null;
  const radial = args.gradient === 'radial';
  const angle = Number(args.angle ?? 0);
  if (!Number.isFinite(angle)) return null;
  const theta = ((angle % 360) * Math.PI) / 180;
  const dx = Math.cos(theta),
    dy = Math.sin(theta);
  const half = 0.5 / Math.max(Math.abs(dx), Math.abs(dy));
  return {
    type: 'gradient',
    color,
    color2,
    gradient: radial ? 'radial' : 'linear',
    x0: radial ? 0.5 : 0.5 - dx * half,
    y0: radial ? 0.5 : 0.5 - dy * half,
    x1: 0.5 + dx * half,
    y1: 0.5 + dy * half,
  };
}
