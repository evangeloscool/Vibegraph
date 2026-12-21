<script lang="ts">
  /** One effect: its picture and name. */
  import { lazyThumb, sampleFor, wikiThumbs, type WikiEntry } from '../../wiki';

  let {
    entry,
    active = false,
    onopen,
  }: { entry: WikiEntry; active?: boolean; onopen: (e: WikiEntry) => void } = $props();

  let src = $derived(wikiThumbs.byId[entry.id]);
  let placeholder = $derived(wikiThumbs.base[sampleFor(entry.id)]);
  let ai = $derived(!!(entry.noPreview || entry.illustration));
</script>

<button
  type="button"
  data-entry={entry.id}
  use:lazyThumb
  onclick={() => onopen(entry)}
  title={entry.summary}
  aria-current={active ? 'true' : undefined}
  class="card group flex min-w-0 flex-col gap-1 text-left"
>
  <span class="thumb {active ? 'is-active' : ''}">
    {#if src}
      <img {src} alt="" class="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.04]" />
    {:else if placeholder}
      <img src={placeholder} alt="" class="h-full w-full object-cover opacity-15 animate-pulse" />
    {/if}
    {#if ai}
      <span class="badge">AI</span>
    {/if}
  </span>
  <span
    class="block w-full truncate text-[10.5px] leading-tight {active
      ? 'font-medium text-white'
      : 'text-[#b4b4c0] group-hover:text-white'}"
  >
    {entry.name}
  </span>
</button>

<style>
  .card {
    cursor: pointer;
  }
  .thumb {
    position: relative;
    display: block;
    aspect-ratio: 1;
    width: 100%;
    overflow: hidden;
    border-radius: 0;
    background: #1d1d22;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08);
    transition: box-shadow 0.12s ease;
  }
  .card:hover .thumb {
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.3);
  }
  .card:focus-visible {
    outline: none;
  }
  .card:focus-visible .thumb,
  .thumb.is-active {
    box-shadow: 0 0 0 1.5px #2680eb;
  }
  .badge {
    position: absolute;
    right: 3px;
    top: 3px;
    border-radius: 0;
    background: rgba(12, 12, 15, 0.8);
    padding: 1px 4px;
    font-size: 7.5px;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: #9cc8ff;
  }
</style>
