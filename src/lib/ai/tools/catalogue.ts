/** Finding and opening anything the app has, from the catalogue the Effects browser shows. */
import { catalogueEntry, lookUp } from '../../wiki/forAi';
import type { ToolGroup } from './types';

const unknown = (id: string) => ({
  ok: false,
  summary: `"${id}" is not in the catalogue. Use an id from the CATALOGUE list, or find one with look_up.`,
});

export const catalogueTools: ToolGroup = {
  look_up: {
    about:
      'Changes nothing. Reads the full pages of things in the catalogue: what they do, their settings and what goes well with them. Use it when the short list is not enough to choose.',
    args: '{ ids?: string[], query?: string }',
    notes: 'ids as in the CATALOGUE list, or an effect id. query searches names, descriptions and keywords.',
    async run(args) {
      const ids = (Array.isArray(args.ids) ? args.ids : []).filter((v) => typeof v === 'string');
      const query = String(args.query ?? '').trim();
      const found = lookUp(ids, query);
      return found
        ? { ok: true, summary: found, focusHint: 'none' }
        : { ok: false, summary: `Nothing in the catalogue for "${ids.join(', ') || query}". Try other words.` };
    },
  },

  open_feature: {
    about:
      'Opens something from the catalogue for the user: a tool in their hand, a panel or a window. For "where is", "how do I", "let me do it myself", and for work only a person can do by hand. The photo is not changed.',
    args: '{ id: string }',
    notes:
      'For slider: and feature: entries. An effect is applied with apply_effect, a look: or curve: with apply_look.',
    async run(args) {
      const id = String(args.id ?? '').trim();
      const entry = catalogueEntry(id);
      if (!entry) return unknown(id);
      if (!/^(feature|slider):/.test(entry.id))
        return {
          ok: false,
          summary: `"${entry.name}" would change the photo. Use ${entry.id.startsWith('tool:') ? `apply_effect with "${entry.id.slice(5)}"` : 'apply_look'}.`,
        };
      entry.use();
      return { ok: true, summary: `Opened ${entry.name} for the user. ${entry.summary}`, focusHint: 'panel' };
    },
  },

  apply_look: {
    about:
      'Applies a finished look: or curve: from the catalogue to the whole photo. A look sets all light and colour sliders at once and replaces what they were set to.',
    args: '{ id: string }',
    async run(args) {
      const id = String(args.id ?? '').trim();
      const entry = catalogueEntry(id);
      if (!entry) return unknown(id);
      if (!/^(look|curve):/.test(entry.id)) return { ok: false, summary: `"${entry.name}" is not a look or curve.` };
      entry.use();
      return {
        ok: true,
        summary: `Applied "${entry.name}": ${entry.settings.map((s) => `${s.label} ${s.value}`).join(', ')}.`,
        focusHint: 'photo',
        mutatedGlobalPhoto: true,
      };
    },
  },
};
