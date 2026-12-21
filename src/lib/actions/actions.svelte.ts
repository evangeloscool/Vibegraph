/**
 * Recordable actions: record a run of edits once, play it on any photo (or every photo picked
 * in the filmstrip).
 *
 * While recording, every history step's settings change becomes a step: only what changed, so
 * playing it keeps the rest of the target photo as it is. Recorded: light & colour sliders,
 * tone curves, HSL mixer, colour wheels, effects on the whole photo, crop & rotation, and new
 * text. Edits tied to one photo's content (AI edits, layers, selections, brushes, liquify) are
 * left out, and the panel says so. Actions are kept in localStorage and can be exported.
 */
import { untrack } from 'svelte';
import {
  studio,
  defaultAdjustments,
  defaultCurves,
  defaultHslMixer,
  defaultColorWheels,
  defaultTransform,
} from '../studio.svelte';
import { filmstrip, targets } from '../batch/filmstrip.svelte';
import type { FilterInstance } from '../effects/_shared/kit';
import type { TextLayer } from '../text/textLayers';

export type Step =
  | { kind: 'adjust'; label: string; on: boolean; values: Record<string, number> }
  | { kind: 'curves' | 'hsl' | 'wheels' | 'crop'; label: string; on: boolean; value: unknown }
  | { kind: 'effect'; label: string; on: boolean; tool: string; inst: Omit<FilterInstance, 'uid' | 'objectId'> | null }
  | { kind: 'text'; label: string; on: boolean; layer: TextLayer };

export interface Action {
  id: string;
  name: string;
  steps: Step[];
}

interface Captured {
  adjustments: Record<string, number>;
  curves: string;
  hsl: string;
  wheels: string;
  crop: string;
  filters: Map<string, string>;
  filterObj: Map<string, FilterInstance>;
  texts: Set<string>;
  /** Things that changed but can't be recorded (counted for the panel). */
  other: string;
}

const KEY = 'vibegraph.actions';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function load(): Action[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    const a = raw ? JSON.parse(raw) : null;
    return Array.isArray(a) ? a.filter((x) => x && typeof x.name === 'string' && Array.isArray(x.steps)) : [];
  } catch {
    return [];
  }
}

export const actions = $state({
  list: load(),
  open: false,
  recording: null as null | { name: string; steps: Step[]; skipped: number },
  playing: false,
});

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(actions.list));
  } catch {
    /* storage full / private mode */
  }
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

function capture(): Captured {
  const photoFx = studio.filters.filter((f) => f.target === 'photo' && !f.objectId);
  return {
    adjustments: { ...(studio.adjustments as unknown as Record<string, number>) },
    curves: JSON.stringify(studio.curves),
    hsl: JSON.stringify(studio.hslMixer),
    wheels: JSON.stringify(studio.colorWheels),
    crop: JSON.stringify(studio.transform),
    filters: new Map(photoFx.map((f) => [f.tool, JSON.stringify({ ...f, uid: 0 })])),
    filterObj: new Map(photoFx.map((f) => [f.tool, f])),
    texts: new Set(studio.textLayers.map((t) => t.id)),
    other: JSON.stringify([
      studio.layers.map((l) => [l.id, l.imageUrl.length, l.transform, l.opacity, l.visible, l.style, l.fill]),
      studio.retouchSpots.length,
      studio.localAdjustments.length,
      !!studio.liquify && studio.liquify.dx.length,
      studio.sceneObjects.map((o) => o.localEdit),
      studio.filters.filter((f) => f.objectId).length,
    ]),
  };
}

let prev: Captured | null = null;

/** Steps for what changed between two captures. */
function diff(a: Captured, b: Captured, label: string): { steps: Step[]; skipped: boolean } {
  const steps: Step[] = [];
  const changed: Record<string, number> = {};
  for (const k of Object.keys(b.adjustments)) {
    if (typeof b.adjustments[k] === 'number' && b.adjustments[k] !== a.adjustments[k]) changed[k] = b.adjustments[k];
  }
  if (Object.keys(changed).length) steps.push({ kind: 'adjust', label, on: true, values: changed });
  if (a.curves !== b.curves) steps.push({ kind: 'curves', label, on: true, value: JSON.parse(b.curves) });
  if (a.hsl !== b.hsl) steps.push({ kind: 'hsl', label, on: true, value: JSON.parse(b.hsl) });
  if (a.wheels !== b.wheels) steps.push({ kind: 'wheels', label, on: true, value: JSON.parse(b.wheels) });
  if (a.crop !== b.crop) steps.push({ kind: 'crop', label, on: true, value: JSON.parse(b.crop) });
  for (const [tool, js] of b.filters) {
    if (a.filters.get(tool) !== js) {
      const { uid: _u, objectId: _o, ...inst } = clone(b.filterObj.get(tool)!);
      steps.push({ kind: 'effect', label, on: true, tool, inst });
    }
  }
  for (const tool of a.filters.keys())
    if (!b.filters.has(tool)) steps.push({ kind: 'effect', label, on: true, tool, inst: null });
  for (const t of studio.textLayers)
    if (!a.texts.has(t.id)) steps.push({ kind: 'text', label, on: true, layer: clone(t) });
  return { steps, skipped: !steps.length && a.other !== b.other };
}

export function startRecording(name: string) {
  if (!studio.hasImage) {
    studio.showToast('Open a photo to record on', 'info');
    return;
  }
  actions.recording = { name: name.trim() || `Action ${actions.list.length + 1}`, steps: [], skipped: 0 };
  prev = capture();
  studio.showToast('Recording: edit as usual, then press Stop', 'info', 2200);
}

/** Called by the store after every history step. */
function recordSnapshot(label: string) {
  const r = actions.recording;
  if (!r || !prev || actions.playing) return;
  const now = capture();
  const { steps, skipped } = diff(prev, now, label);
  prev = now;
  // slider changes in a row are one step (values are absolute, so merging changes nothing)
  for (const s of steps) {
    const last = r.steps[r.steps.length - 1];
    if (last && s.kind === 'adjust' && last.kind === 'adjust') {
      last.values = { ...last.values, ...s.values };
      last.label = s.label;
    } else if (
      last &&
      s.kind === last.kind &&
      s.kind !== 'adjust' &&
      s.kind !== 'text' &&
      (s.kind !== 'effect' || (last.kind === 'effect' && last.tool === s.tool))
    ) {
      r.steps[r.steps.length - 1] = s;
    } else r.steps.push(s);
  }
  if (skipped) r.skipped++;
}

studio.onSnapshot = recordSnapshot;

export function stopRecording(): Action | null {
  const r = actions.recording;
  actions.recording = null;
  prev = null;
  if (!r) return null;
  if (!r.steps.length) {
    studio.showToast(
      r.skipped ? "Nothing recordable: AI edits, layers and brushes can't go in an action" : 'Nothing was recorded',
      'info',
      2600,
    );
    return null;
  }
  const a: Action = { id: `act-${Date.now().toString(36)}`, name: r.name, steps: r.steps };
  actions.list = [...actions.list, a];
  save();
  studio.showToast(
    `Saved “${a.name}” (${a.steps.length} step${a.steps.length === 1 ? '' : 's'})${r.skipped ? ` · ${r.skipped} edit${r.skipped === 1 ? '' : 's'} left out` : ''}`,
    'success',
    2600,
  );
  return a;
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

interface PlayState {
  adjustments: Record<string, unknown>;
  curves: unknown;
  hslMixer: unknown;
  colorWheels: unknown;
  transform: unknown;
  filters: FilterInstance[];
  textLayers: TextLayer[];
}

/** Applies the steps to a settings bundle (changes it in place). */
function applySteps(st: PlayState, steps: Step[]) {
  for (const s of steps) {
    if (!s.on) continue;
    switch (s.kind) {
      case 'adjust':
        st.adjustments = { ...st.adjustments, ...s.values };
        break;
      case 'curves':
        st.curves = clone(s.value);
        break;
      case 'hsl':
        st.hslMixer = clone(s.value);
        break;
      case 'wheels':
        st.colorWheels = clone(s.value);
        break;
      case 'crop':
        st.transform = clone(s.value);
        break;
      case 'effect': {
        const i = st.filters.findIndex((f) => f.tool === s.tool && f.target === 'photo' && !f.objectId);
        if (!s.inst) {
          if (i >= 0) st.filters = st.filters.filter((_, j) => j !== i);
        } else {
          const inst: FilterInstance = {
            ...clone(s.inst),
            uid: i >= 0 ? st.filters[i].uid : `fx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            objectId: null,
          };
          st.filters = i >= 0 ? st.filters.map((f, j) => (j === i ? inst : f)) : [...st.filters, inst];
        }
        break;
      }
      case 'text':
        st.textLayers = [
          ...st.textLayers,
          { ...clone(s.layer), id: `text-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` },
        ];
        break;
    }
  }
}

/** Plays an action on the open photo, or on every photo picked in the filmstrip. Returns how many. */
export function playAction(a: Action): number {
  if (actions.recording) {
    studio.showToast('Stop recording first', 'info');
    return 0;
  }
  const label = `Action: ${a.name}`;
  actions.playing = true;
  try {
    const picked = targets().filter((t) => filmstrip.selected.includes(t.id));
    const others = picked.filter((t) => t.id !== filmstrip.activeId);
    let n = 0;
    if (studio.hasImage && (!picked.length || picked.some((t) => t.id === filmstrip.activeId) || !filmstrip.activeId)) {
      const st: PlayState = {
        adjustments: clone(studio.adjustments) as unknown as Record<string, unknown>,
        curves: clone(studio.curves),
        hslMixer: clone(studio.hslMixer),
        colorWheels: clone(studio.colorWheels),
        transform: clone(studio.transform),
        filters: clone(studio.filters),
        textLayers: clone(studio.textLayers),
      };
      applySteps(st, a.steps);
      untrack(() => {
        studio.adjustments = st.adjustments as never;
        studio.curves = st.curves as never;
        studio.hslMixer = st.hslMixer as never;
        studio.colorWheels = st.colorWheels as never;
        studio.transform = st.transform as never;
        studio.filters = st.filters;
        studio.textLayers = st.textLayers;
      });
      studio.pushSnapshot(label);
      n++;
    }
    for (const t of others) {
      const d = (t.doc ?? { app: 'vibegraph' }) as Record<string, unknown>;
      const st: PlayState = {
        adjustments: clone((d.adjustments as Record<string, unknown>) ?? defaultAdjustments()),
        curves: clone(d.curves ?? defaultCurves()),
        hslMixer: clone(d.hslMixer ?? defaultHslMixer()),
        colorWheels: clone(d.colorWheels ?? defaultColorWheels()),
        transform: clone(d.transform ?? defaultTransform()),
        filters: clone((d.filters as FilterInstance[]) ?? []),
        textLayers: clone((d.textLayers as TextLayer[]) ?? []),
      };
      applySteps(st, a.steps);
      t.doc = { ...(t.doc ?? { app: 'vibegraph' }), ...st } as unknown as typeof t.doc;
      t.thumbStale = true;
      t.edited = true;
      n++;
    }
    return n;
  } finally {
    actions.playing = false;
  }
}

// ---------------------------------------------------------------------------
// Managing
// ---------------------------------------------------------------------------

export function updateAction(id: string, patch: Partial<Action>) {
  actions.list = actions.list.map((a) => (a.id === id ? { ...a, ...patch } : a));
  save();
}
export function deleteAction(id: string) {
  actions.list = actions.list.filter((a) => a.id !== id);
  save();
}
export function duplicateAction(id: string) {
  const a = actions.list.find((x) => x.id === id);
  if (!a) return;
  actions.list = [...actions.list, { ...clone(a), id: `act-${Date.now().toString(36)}`, name: `${a.name} copy` }];
  save();
}

/** A step in words, for the panel. */
export function describeStep(s: Step): string {
  switch (s.kind) {
    case 'adjust':
      return Object.entries(s.values)
        .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()} ${Math.round(v * 100) / 100}`)
        .join(', ');
    case 'curves':
      return 'Tone curve';
    case 'hsl':
      return 'HSL mixer';
    case 'wheels':
      return 'Colour wheels';
    case 'crop':
      return 'Crop & rotation';
    case 'effect':
      return s.inst ? `Effect: ${s.label}` : `Remove effect (${s.tool})`;
    case 'text':
      return `Add text “${s.layer.text.slice(0, 24)}”`;
  }
}

export function exportActions(ids?: string[]) {
  const list = actions.list.filter((a) => !ids || ids.includes(a.id));
  const blob = new Blob([JSON.stringify({ app: 'vibegraph', kind: 'actions', actions: list }, null, 1)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = list.length === 1 ? `${list[0].name}.vibegraphactions` : 'Vibegraph actions.vibegraphactions';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function importActions(file: File): Promise<number> {
  const data = JSON.parse(await file.text());
  const list: Action[] = (Array.isArray(data?.actions) ? data.actions : []).filter(
    (a: Action) => a && typeof a.name === 'string' && Array.isArray(a.steps),
  );
  const fresh = list.map((a, i) => ({ ...a, id: `act-${Date.now().toString(36)}-${i}` }));
  actions.list = [...actions.list, ...fresh];
  save();
  return fresh.length;
}
