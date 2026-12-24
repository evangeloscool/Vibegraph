<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    items: z.array(
      z.object({
        use: z.string().optional(),
        ask: z.string().optional(),
        title: z.string(),
        why: z.string(),
        values: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
        target: z.enum(['photo', 'object', 'background']).optional(),
      }),
    ),
  });
</script>

<script lang="ts">
  /** Ideas for what to do next, each with its reason and, where it can be worked out, what it would look like. */
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { ideaKey, parseIdeas, type Idea } from '../ai/ideas';
  import { ideaStore } from '../ai/ideaStore.svelte';
  import VibeMark from '../components/controls/VibeMark.svelte';
  import { studio } from '../studio.svelte';
  import { groupOf } from '../wiki/groups';
  import { catalogueEntry } from '../wiki/forAi';
  import { canPreview, currentLook, ideaPreview } from './ideaPreview';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  // What isn't in the app is left out, and settings are put in range
  let ideas = $derived(parseIdeas(props.items));
  let locked = $derived(studio.isRunningModel || studio.isSegmenting || studio.isStreamingUI);

  const action = (i: Idea) => (i.ask ? 'Ask AI' : /^feature:(?!autotone)/.test(i.use!) || !does(i) ? 'Open' : 'Apply');
  /** A slider without a value has nothing to apply, so it is opened. */
  const does = (i: Idea) => !i.use!.startsWith('slider:') || !!i.values;

  function isOn(i: Idea): boolean {
    const [kind, id] = (i.use ?? '').split(':');
    if (kind === 'tool')
      return studio.filters.some((f) => f.tool === id && f.enabled && f.target === (i.target ?? 'photo'));
    if (kind === 'look') return studio.adjustments.presetId === id;
    const now = studio.adjustments as unknown as Record<string, number>;
    return kind === 'slider' && !!i.values && Object.entries(i.values).every(([k, v]) => now[k] === v);
  }

  let pictures = $state.raw<Record<string, string>>({});
  let wanted = $derived(JSON.stringify(ideas.filter(canPreview)));
  $effect(() => {
    // Drawn again after each edit, so they start from the photo as it is
    void studio.activeHistoryIndex;
    void studio.historyRevision;
    if (studio.isStreamingUI || !studio.hasImage || wanted === '[]') return;
    const list = JSON.parse(wanted) as Idea[];
    const selected = studio.selectedObject;
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        for (let i = 0; i < 60 && !gone && !studio.exportReady(); i++) await new Promise((r) => setTimeout(r, 100));
        const base = gone ? null : await currentLook();
        for (const idea of base ? list : []) {
          const picture = gone ? null : await ideaPreview(idea, base!, selected).catch(() => null);
          if (gone) return;
          if (picture) pictures = { ...pictures, [ideaKey(idea)]: picture };
          // One at a time: the app stays responsive in between
          await new Promise((r) => setTimeout(r));
        }
      } catch {
        /* without a picture the card still says what it does */
      }
    }, 250);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  });
</script>

{#if ideas.length}
  <div class="grid gap-1">
    {#each ideas as idea (ideaKey(idea))}
      {@const entry = idea.use ? catalogueEntry(idea.use) : undefined}
      {@const picture = pictures[ideaKey(idea)]}
      {@const on = isOn(idea)}
      <button
        type="button"
        disabled={locked}
        data-idea={idea.use ?? 'ask'}
        title={entry ? `${entry.name}: ${entry.summary}` : `Asks the AI: ${idea.ask}`}
        onclick={() => void studio.runIdea?.(idea)}
        class="group flex w-full items-stretch gap-2.5 rounded-none bg-[#1a1a1f] text-left transition-colors hover:bg-[#23232a] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#2680eb] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <span class="relative grid h-[60px] w-[76px] shrink-0 place-items-center overflow-hidden bg-[#121215]">
          {#if picture}
            <img src={picture} alt="" class="absolute inset-0 h-full w-full object-cover" />
          {:else if idea.ask}
            <VibeMark size={18} />
          {:else}
            <span
              class="h-2 w-2"
              style="background: {entry ? (groupOf(entry.group)?.accent ?? '#8a8a8a') : '#8a8a8a'}"
              aria-hidden="true"
            ></span>
          {/if}
        </span>
        <span class="min-w-0 flex-1 py-1.5 pr-2">
          <span class="flex items-baseline justify-between gap-2">
            <span class="truncate text-[11.5px] font-medium text-[#e8e8ee] group-hover:text-white">{idea.title}</span>
            <span class="shrink-0 text-[9.5px] {on ? 'text-[#8ac2ff]' : 'text-[#7a7a88] group-hover:text-[#9cc8ff]'}">
              {on ? 'On' : action(idea)}
            </span>
          </span>
          <span class="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[#9494a2]">{idea.why}</span>
        </span>
      </button>
    {/each}
  </div>
{/if}
{#if ideaStore.looking}
  <p class="py-1 text-[11px] text-[#7a7a88]" role="status">Looking for ideas for this photo…</p>
{/if}
