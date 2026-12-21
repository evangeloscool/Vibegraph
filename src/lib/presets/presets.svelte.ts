/**
 * User presets: save any mix of edits (light, curves, HSL, wheels, effects, LUT, crop, text,
 * masks) as a one-click look; apply with an Amount, preview on hover, apply to all selected
 * photos, and share as .vibegraphpreset files. LUTs a preset uses travel inside it.
 * Stored in localStorage ('vibegraph.presets').
 */
import { applySettings, pick, type SettingGroup, type Settings } from '../batch/filmstrip.svelte';
import { getLut, registerStoredLuts, serializeLut, type StoredLut } from '../color/lut';
import { LUT_TOOL_ID } from '../effects/filters';
import { snapshotProject } from '../io/projectFile';
import { cloneFilters, studio } from '../studio.svelte';

export interface UserPreset {
  id: string;
  name: string;
  /** Folder name ("" = none). */
  group: string;
  groups: SettingGroup[];
  settings: Settings;
  luts?: StoredLut[];
  /** Small JPEG of the photo it was made on. */
  thumb?: string;
  created: number;
  favourite?: boolean;
}

const KEY = 'vibegraph.presets';

function load(): UserPreset[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const presets = $state({ list: load() as UserPreset[] });

function persist(): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(presets.list));
    return true;
  } catch {
    // Too big: drop thumbnails and retry
    try {
      localStorage.setItem(KEY, JSON.stringify(presets.list.map((p) => ({ ...p, thumb: undefined }))));
      return true;
    } catch {
      studio.showToast('Browser storage is full: preset kept only until you close Vibegraph', 'info', 3000);
      return false;
    }
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function lutsUsed(s: Settings): StoredLut[] {
  const ids = new Set(
    (s.filters ?? [])
      .filter((f) => f.tool === LUT_TOOL_ID && f.lutId && !f.lutId.startsWith('builtin-'))
      .map((f) => f.lutId!),
  );
  return [...ids]
    .map((id) => getLut(id))
    .filter((l) => !!l)
    .map((l) => serializeLut(l!));
}

/** A small thumbnail of the edited photo on screen. */
function grabThumb(): string | undefined {
  const c =
    document.querySelector<HTMLCanvasElement>('canvas[data-main-canvas]') ??
    document.querySelector<HTMLCanvasElement>('main canvas');
  if (!c || !c.width) return undefined;
  const cr = studio.contentRect;
  const sw = Math.max(1, cr.w * c.width);
  const sh = Math.max(1, cr.h * c.height);
  const t = document.createElement('canvas');
  const k = 96 / Math.max(sw, sh);
  t.width = Math.max(1, Math.round(sw * k));
  t.height = Math.max(1, Math.round(sh * k));
  try {
    t.getContext('2d')!.drawImage(c, cr.x * c.width, cr.y * c.height, sw, sh, 0, 0, t.width, t.height);
    return t.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

export function savePreset(name: string, groups: SettingGroup[], group = ''): UserPreset | null {
  if (!studio.hasImage) return null;
  const settings = pick(groups, snapshotProject(false));
  const p: UserPreset = {
    id: `preset-${Date.now().toString(36)}`,
    name: name.trim().slice(0, 40) || 'My preset',
    group: group.trim().slice(0, 30),
    groups: [...groups],
    settings,
    luts: lutsUsed(settings),
    thumb: grabThumb(),
    created: Date.now(),
  };
  presets.list = [...presets.list, p];
  persist();
  studio.showToast(`Saved preset "${p.name}"`, 'success', 1600);
  return p;
}

export function updatePreset(id: string, patch: Partial<Pick<UserPreset, 'name' | 'group' | 'favourite'>>) {
  presets.list = presets.list.map((p) => (p.id === id ? { ...p, ...patch } : p));
  persist();
}

/** Replaces the preset's settings with the current edits (same groups). */
export function overwritePreset(id: string) {
  const p = presets.list.find((x) => x.id === id);
  if (!p || !studio.hasImage) return;
  const settings = pick(p.groups, snapshotProject(false));
  presets.list = presets.list.map((x) =>
    x.id === id ? { ...x, settings, luts: lutsUsed(settings), thumb: grabThumb() ?? x.thumb } : x,
  );
  persist();
  studio.showToast(`Updated "${p.name}"`, 'success', 1400);
}

export function deletePreset(id: string) {
  presets.list = presets.list.filter((p) => p.id !== id);
  persist();
}

/**
 * The preset's settings at an Amount (0..1.5), relative to the current edits:
 * sliders move from their current value toward the preset's (past it above 100 %),
 * effects get their strength scaled. Curves, HSL and wheels are taken as they are.
 */
function settingsAt(p: UserPreset, amount: number): Settings {
  const s = clone(p.settings);
  if (amount === 1) return s;
  if (s.adjustments) {
    const cur = studio.adjustments as unknown as Record<string, unknown>;
    const out = s.adjustments as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(out)) {
      const c = cur[k];
      if (typeof v === 'number' && typeof c === 'number') out[k] = c + (v - c) * amount;
    }
  }
  if (s.filters) {
    s.filters = cloneFilters(s.filters).map((f) => ({ ...f, opacity: Math.max(0, Math.min(100, f.opacity * amount)) }));
  }
  return s;
}

/** Applies to the selected photos (or the open one). */
export function applyPreset(p: UserPreset, amount = 1): number {
  endPresetPreview();
  registerStoredLuts(p.luts);
  const n = applySettings(settingsAt(p, amount), `Preset · ${p.name}`);
  studio.showToast(n > 1 ? `Applied "${p.name}" to ${n} photos` : `Applied "${p.name}"`, 'success', 1400);
  return n;
}

// Hover preview: show the preset on the open photo without committing
let previewing = false;
export function previewPreset(p: UserPreset | null, amount = 1) {
  if (!p) return endPresetPreview();
  if (!studio.hasImage) return;
  registerStoredLuts(p.luts);
  endPresetPreview(); // measure Amount from the real edits, not the previous preview
  if (studio.historyPreviewing) return;
  const s = settingsAt(p, amount);
  const snap = studio.captureState('preset preview');
  if (s.adjustments) snap.adjustments = { ...snap.adjustments, ...s.adjustments };
  if (s.curves) snap.curves = s.curves;
  if (s.hslMixer) snap.hslMixer = s.hslMixer;
  if (s.colorWheels) snap.colorWheels = s.colorWheels;
  if (s.filters) snap.filters = s.filters;
  if (s.transform) snap.transform = s.transform;
  if (s.typography) snap.typography = s.typography;
  if (s.localAdjustments) snap.localAdjustments = s.localAdjustments;
  previewing = true;
  studio.previewHistoryState(snap);
}
export function endPresetPreview() {
  if (!previewing) return;
  previewing = false;
  studio.endHistoryPreview();
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export function presetFileJson(list: UserPreset[]): string {
  return JSON.stringify(
    {
      app: 'vibegraph',
      kind: 'presets',
      version: 1,
      presets: list.map((p) => ({ ...p, luts: p.luts ?? lutsUsed(p.settings) })),
    },
    null,
    1,
  );
}

/** Reads a .vibegraphpreset file; returns how many presets were added. */
export function importPresetFile(text: string): number {
  const j = JSON.parse(text);
  const incoming: UserPreset[] = Array.isArray(j?.presets) ? j.presets : j?.settings ? [j] : [];
  const valid = incoming.filter((p) => p && typeof p.name === 'string' && p.settings && Array.isArray(p.groups));
  for (const p of valid) registerStoredLuts(p.luts);
  const fresh = valid.map((p, i) => ({
    ...p,
    id: `preset-${Date.now().toString(36)}-${i}`,
    group: p.group ?? '',
    created: Date.now(),
  }));
  presets.list = [...presets.list, ...fresh];
  persist();
  return fresh.length;
}
