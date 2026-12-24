/** The full list of Wiki pages, lookup by id, and search. */
import { curveEntries } from './entries/curves';
import { featureEntries } from './entries/features';
import { lookEntries } from './entries/looks';
import { sliderEntries } from './entries/sliders';
import { toolEntries } from './entries/tools';
import { workspaceEntries } from './entries/workspace';
import { WIKI_GROUPS, groupOf } from './groups';
import type { WikiEntry } from './types';

let entriesCache: WikiEntry[] | null = null;

/** Every effect, in sidebar order (sliders, presets, then tools by category). */
export function wikiEntries(): WikiEntry[] {
  if (!entriesCache) {
    const all = [
      ...sliderEntries(),
      ...lookEntries(),
      ...curveEntries(),
      ...featureEntries(),
      ...workspaceEntries(),
      ...toolEntries(),
    ];
    const order = new Map(WIKI_GROUPS.map((g, i) => [g.id, i]));
    entriesCache = all
      .map((e, i) => ({ e, i }))
      .sort((a, b) => (order.get(a.e.group) ?? 99) - (order.get(b.e.group) ?? 99) || a.i - b.i)
      .map(({ e }) => e);
  }
  return entriesCache;
}

export function wikiEntry(id: string | null | undefined): WikiEntry | undefined {
  return id ? wikiEntries().find((e) => e.id === id) : undefined;
}

/** The result comes from an AI model, so it can't be shown beforehand. */
export const madeByAi = (e: WikiEntry): boolean => !e.byHand && !!(e.noPreview || e.illustration);

export function searchWiki(query: string, entries: WikiEntry[] = wikiEntries()): WikiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const words = q.split(/\s+/);
  const scored = entries
    .map((e) => {
      const name = e.name.toLowerCase();
      const hay =
        `${name} ${e.summary} ${e.goodFor} ${e.keywords.join(' ')} ${groupOf(e.group)?.label ?? ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return null;
      const score = name.startsWith(q) ? 0 : name.includes(q) ? 1 : e.keywords.some((k) => k.includes(q)) ? 2 : 3;
      return { e, score };
    })
    .filter((x): x is { e: WikiEntry; score: number } => x !== null);
  return scored.sort((a, b) => a.score - b.score).map((x) => x.e);
}
