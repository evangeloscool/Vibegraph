/**
 * Wiki pages for the effect tools. Each tool's text, preview values and "good for" live in its
 * own file: src/lib/effects/<category>/<name>.ts.
 */
import { FILTER_LIST, resolveParams, type FilterDef } from '../../effects/filters';
import { studio } from '../../studio.svelte';
import { needImage } from '../previewKit';
import type { WikiEntry, WikiSetting } from '../types';

function renderTool(def: FilterDef, src: ImageData, values: Record<string, number | string> = {}): ImageData {
  const out = def.run(new Uint8ClampedArray(src.data), src.width, src.height, resolveParams(def, values), {
    scale: 1,
    seed: 1337,
  });
  return new ImageData(new Uint8ClampedArray(out), src.width, src.height);
}

function toolSummary(def: FilterDef): string {
  // Tool summaries are also written for the AI; drop the AI-only targeting hint.
  return def.summary.replace(/\s*Use target "[^"]*"[^.]*\./, '').trim();
}

function toolSettings(def: FilterDef): WikiSetting[] {
  return def.params
    .filter((p) => !(p.type === 'number' && p.hidden))
    .map((p) => {
      if (p.type === 'number') {
        const u = p.unit ?? '';
        return {
          label: p.label,
          value: `${p.min}${u} to ${p.max}${u} · default ${p.def}${u}`,
          range: { min: p.min, max: p.max, def: p.def, unit: u },
        };
      }
      if (p.type === 'choice') {
        return {
          label: p.label,
          value: `${p.options.map((o) => o.label).join(' / ')} · default ${p.options.find((o) => o.value === p.def)?.label ?? p.def}`,
        };
      }
      return { label: p.label, value: `colour · default ${p.def}` };
    });
}

export function toolEntries(): WikiEntry[] {
  return FILTER_LIST.map((def) => ({
    id: `tool:${def.id}`,
    name: def.name,
    group: `tool-${def.category}`,
    summary: toolSummary(def),
    goodFor: def.wiki?.goodFor ?? '',
    settingsTitle: 'Settings',
    settings: toolSettings(def),
    keywords: def.keywords,
    related: def.related.map((r) => `tool:${r}`),
    previewNote: def.wiki?.preview?.note ?? `${def.name} at default settings`,
    closeUp: def.wiki?.closeUp ?? false,
    before: def.wiki?.previewBefore,
    render: (src) => renderTool(def, src, def.wiki?.preview?.values),
    useLabel: 'Add to photo',
    use: () => {
      if (!needImage()) return;
      void studio.openTool?.(def.id, 'photo');
    },
  }));
}
