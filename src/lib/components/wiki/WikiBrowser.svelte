<script lang="ts">
  /** The Effects panel: Photoshop/After Effects style browser with search, tabs, and collapsible category folders. */
  import { tick } from 'svelte';
  import { studio } from '../../studio.svelte';
  import {
    WIKI_GROUPS,
    WIKI_SECTIONS,
    groupOf,
    searchWiki,
    wikiEntries,
    wikiEntry,
    type WikiEntry,
    type WikiSection,
  } from '../../wiki';
  import EditsPanel from '../panels/EditsPanel.svelte';
  let { onLayer }: { onLayer: (id: string) => void } = $props();
  import WikiCard from './WikiCard.svelte';

  const all = wikiEntries();
  /** Hand-picked highlights for the top of "All". */
  const POPULAR = [
    'tool:lensBlur',
    'tool:vhs',
    'tool:pixelSort',
    'tool:dither',
    'tool:kaleidoscope',
    'tool:filmDamage',
    'feature:bokeh',
    'feature:spotheal',
    'tool:skinSmoothing',
  ]
    .map((id) => wikiEntry(id))
    .filter((e): e is WikiEntry => !!e);

  const SECTIONS = [{ id: 'all' as const, label: 'All' }, ...WIKI_SECTIONS];

  let query = $state('');
  let section = $state<WikiSection | 'all'>('all');
  let expanded = $state<Record<string, boolean>>({});
  let listEl: HTMLDivElement;
  let searchEl: HTMLInputElement;
  const indicatorIndex = $derived(SECTIONS.findIndex((s) => s.id === section));

  let inSection = $derived(section === 'all' ? all : all.filter((e) => groupOf(e.group)?.section === section));
  let results = $derived(searchWiki(query, inSection));
  let searching = $derived(query.trim().length > 0);

  type Shelf = { id: string; label: string; accent?: string; items: WikiEntry[] };
  let shelves = $derived.by((): Shelf[] => {
    if (searching)
      return [{ id: 'results', label: `${results.length} result${results.length === 1 ? '' : 's'}`, items: results }];
    const groups = WIKI_GROUPS.map((g) => ({
      id: g.id,
      label: g.label,
      accent: g.accent,
      items: results.filter((e) => e.group === g.id),
    })).filter((x) => x.items.length > 0);
    return section === 'all' ? [{ id: 'popular', label: 'Popular', items: POPULAR }, ...groups] : groups;
  });

  let visibleOrder = $derived(shelves.filter((s) => searching || !!expanded[s.id]).flatMap((s) => s.items));

  function toggleShelf(id: string) {
    if (searching) return;
    expanded = { ...expanded, [id]: !expanded[id] };
  }

  function open(e: WikiEntry) {
    studio.wikiEntryId = e.id;
  }

  function scrollToEntry(id: string) {
    listEl?.querySelector(`[data-entry="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  async function move(delta: number) {
    const list = visibleOrder;
    if (list.length === 0) return;
    const i = list.findIndex((e) => e.id === studio.wikiEntryId);
    const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + delta))];
    studio.wikiEntryId = next.id;
    await tick();
    scrollToEntry(next.id);
  }

  const GRID_KEYS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 };

  function onListKey(e: KeyboardEvent) {
    const step = GRID_KEYS[e.key];
    if (step) {
      e.preventDefault();
      void move(step);
    }
  }

  function onSearchKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') onListKey(e);
    else if (e.key === 'Enter' && results[0]) open(results[0]);
    else if (e.key === 'Escape' && query) {
      query = '';
      e.stopPropagation();
    }
  }

  function pickSection(id: WikiSection | 'all') {
    section = id;
    listEl?.scrollTo({ top: 0 });
  }

  $effect(() => {
    if (studio.wikiOpen) void tick().then(() => searchEl?.focus());
  });

  // Keep the open page's card in view when it changes from elsewhere (See also, prev/next)
  $effect(() => {
    const id = studio.wikiEntryId;
    if (id) void tick().then(() => scrollToEntry(id));
  });
</script>

<aside
  class="shrink-0 w-[288px] border-l border-[#202026] bg-[#161619] flex flex-col min-h-0 select-none"
  aria-label="Effects Wiki"
>
  <!-- Search & Tabs (title bar lives in the top bar) -->
  <header class="shrink-0 flex flex-col">
    <!-- Search -->
    <div class="bg-[#161619] px-2.5 pt-2.5 pb-1.5">
      <div class="relative">
        <svg
          class="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#6e6e7a]"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
        >
          <circle cx="7" cy="7" r="4.5" />
          <path d="M10.5 10.5L14 14" stroke-linecap="round" />
        </svg>
        <input
          bind:this={searchEl}
          type="search"
          bind:value={query}
          onkeydown={onSearchKey}
          placeholder="Search {all.length} effects…"
          class="h-7 w-full rounded-none border border-[#2a2a32] bg-[#111114] pl-7 pr-2 text-[11px] text-[#e8e8ee] placeholder:text-[#62626e] transition-colors focus:border-[#2680eb] focus:outline-none"
        />
      </div>
    </div>

    <!-- Section Tabs with smooth sliding highlight pill -->
    <div
      class="mx-2.5 relative grid mb-2 mt-0.5"
      style:grid-template-columns={'repeat(' + SECTIONS.length + ',minmax(0,1fr))'}
      role="tablist"
      aria-label="Effects sections"
    >
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-0 left-0 bg-[#2680eb]/20"
        style="width:{100 / SECTIONS.length}%; transform:translateX({indicatorIndex *
          100}%); transition:transform 420ms ease-in-out"
      ></span>
      {#each SECTIONS as s, i (s.id)}
        {@const on = section === s.id}
        <button
          type="button"
          role="tab"
          aria-selected={on}
          tabindex={on ? 0 : -1}
          onkeydown={(e) => {
            const count = SECTIONS.length;
            const next =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? count - 1
                  : e.key === 'ArrowRight'
                    ? (i + 1) % count
                    : e.key === 'ArrowLeft'
                      ? (i + count - 1) % count
                      : -1;
            if (next < 0) return;
            e.preventDefault();
            e.stopPropagation();
            pickSection(SECTIONS[next].id);
            e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
          }}
          onclick={() => pickSection(s.id)}
          class="relative z-10 whitespace-nowrap rounded-none py-1 active:scale-95 text-[10.5px] transition-[color,transform,scale] cursor-pointer {on
            ? 'text-white font-medium'
            : 'text-[#9e9ea8] hover:text-white'}"
        >
          {s.label}
        </button>
      {/each}
    </div>
  </header>

  <EditsPanel {onLayer} />

  <!-- Collapsible Effect Folders -->
  <div
    bind:this={listEl}
    class="flex-1 min-h-0 overflow-y-auto pb-4 [scrollbar-width:thin]"
    role="listbox"
    tabindex="0"
    aria-label="Effects"
    onkeydown={onListKey}
  >
    {#if searching && results.length === 0}
      <div class="py-10 text-center">
        <div class="text-[11px] text-[#a0a0ac]">No effects match “{query}”</div>
        <button
          type="button"
          class="mt-1.5 text-[10.5px] text-[#7ab8ff] hover:underline cursor-pointer"
          onclick={() => ((query = ''), (section = 'all'))}
        >
          Clear filter
        </button>
      </div>
    {/if}

    {#each shelves as shelf (shelf.id)}
      {#if shelf.items.length}
        {@const isCollapsed = !searching && !expanded[shelf.id]}
        <section class="border-b border-[#202026]">
          <button
            type="button"
            onclick={() => toggleShelf(shelf.id)}
            aria-expanded={!isCollapsed}
            class="sticky top-0 z-10 flex w-full items-center gap-1.5 bg-[#161619] px-2.5 py-1.5 text-left transition-colors hover:bg-[#222228] {searching
              ? 'cursor-default'
              : 'cursor-pointer'}"
          >
            <span class="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#c8c8d2]">{shelf.label}</span>
            {#if !searching}
              <svg
                class="h-2.5 w-2.5 shrink-0 text-[#7e7e8c] transition-transform duration-150 {isCollapsed
                  ? '-rotate-90'
                  : ''}"
                viewBox="0 0 10 10"
                fill="currentColor"
              >
                <path d="M2 3l3 4 3-4H2z" />
              </svg>
            {/if}
            <span class="ml-auto font-mono text-[9.5px] tabular-nums text-[#62626e]">{shelf.items.length}</span>
          </button>

          {#if !isCollapsed}
            <div class="grid grid-cols-3 gap-x-1.5 gap-y-2.5 px-2.5 py-2.5">
              {#each shelf.items as e (shelf.id + e.id)}
                <WikiCard entry={e} active={studio.wikiEntryId === e.id} onopen={open} />
              {/each}
            </div>
          {/if}
        </section>
      {/if}
    {/each}
  </div>
</aside>
