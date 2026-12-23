/**
 * The catalogue as the AI reads it. The Effects browser, the agent and the sidebar AI all use the same
 * entries (catalog.ts), so whatever gets an entry there is known to all three.
 */
import { getFilterDef } from '../effects/filters';
import { searchWiki, wikiEntries, wikiEntry } from './catalog';
import { groupOf } from './groups';
import type { WikiEntry } from './types';

const plain = (e: WikiEntry) => `${e.id} ${e.name}: ${e.goodFor || e.summary}`;

let text = '';
/** One line for everything but the effects, whose full descriptions are listed separately. */
export function catalogueText(): string {
  if (!text) {
    const groups = new Map<string, string[]>();
    for (const e of wikiEntries()) {
      if (e.id.startsWith('tool:')) continue;
      const label = groupOf(e.group)?.label ?? e.group;
      groups.set(label, [...(groups.get(label) ?? []), plain(e)]);
    }
    text = [...groups].map(([label, lines]) => `${label}\n${lines.map((l) => `  ${l}`).join('\n')}`).join('\n');
  }
  return text;
}

/** An entry by id. An effect's own id (gaussianBlur) works too. */
export const catalogueEntry = (id: string): WikiEntry | undefined =>
  wikiEntry(id) ?? (getFilterDef(id) ? wikiEntry(`tool:${id}`) : undefined);

function details(e: WikiEntry): string {
  const def = e.id.startsWith('tool:') ? getFilterDef(e.id.slice(5)) : undefined;
  return [
    `${e.id} "${e.name}": ${e.summary}`,
    e.goodFor && `Good for: ${e.goodFor}`,
    def ? `Parameters for apply_effect "${def.id}": ${def.params.map((p) => p.key).join(', ') || 'none'}` : '',
    e.settings.length ? `${e.settingsTitle}: ${e.settings.map((s) => `${s.label} ${s.value}`).join('; ')}` : '',
    e.related.length ? `Related: ${e.related.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const MOST = 6;
/** The full pages for some ids, or for what a search finds. */
export function lookUp(ids: string[], query: string): string {
  const byId = ids.map(catalogueEntry).filter((e) => e !== undefined);
  const found = byId.length || !query ? byId : closest(query);
  return found.slice(0, MOST).map(details).join('\n\n');
}

/** Every word has to match first, then any of them. */
function closest(query: string): WikiEntry[] {
  const exact = searchWiki(query);
  if (exact.length) return exact;
  const counts = new Map<WikiEntry, number>();
  for (const word of query.split(/\s+/).filter((w) => w.length > 2))
    for (const e of searchWiki(word)) counts.set(e, (counts.get(e) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([e]) => e);
}
