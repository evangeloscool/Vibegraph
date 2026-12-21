<script lang="ts">
  /** Photoshop-style independent document tabs: each open photo or project has its own isolated state and history. */
  import { closeActiveDocument } from '../../io/projectFile';
  import { tick } from 'svelte';
  import { clickItem, closeDocument, filmstrip, isDirty, registerCanvas } from '../../batch/filmstrip.svelte';
  import { studio } from '../../studio.svelte';

  let shown = $derived(filmstrip.items);
  let stripEl: HTMLDivElement;

  $effect(() => {
    if (!filmstrip.items.length && studio.hasImage && !filmstrip.switching) registerCanvas();
  });

  // Keep the active document tab scrolled into view
  $effect(() => {
    const id = filmstrip.activeId;
    if (id)
      void tick().then(() =>
        stripEl?.querySelector(`[data-photo="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      );
  });
</script>

<div
  class="shrink-0 h-8 border-b border-[#222228] bg-[#111114] flex items-stretch select-none"
  aria-label="Open documents"
>
  <div
    bind:this={stripEl}
    class="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]"
    role="tablist"
    aria-label="Documents"
  >
    {#if shown.length === 0 && studio.hasImage}
      <div class="group relative flex shrink-0 items-center border-r border-[#1e1e24] bg-[#18181d] text-white">
        <span class="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#2680eb]"></span>
        <div class="flex h-full items-center gap-1.5 px-2.5 text-[11px] font-medium">
          <span class="max-w-[160px] truncate">{studio.documentName || 'Untitled'}</span>
          <button
            type="button"
            class="h-6 w-6 cursor-pointer hover:bg-white/10"
            aria-label="Close document"
            onclick={() => closeActiveDocument()}
          >
            &times;
          </button>
        </div>
      </div>
    {/if}
    {#each shown as it (it.id)}
      {@const active = filmstrip.activeId === it.id}
      {@const selected = filmstrip.selected.includes(it.id)}
      <div
        data-photo={it.id}
        class="group relative flex shrink-0 items-center border-r border-[#1e1e24] transition-colors {active
          ? 'bg-[#18181d] text-white'
          : selected
            ? 'bg-[#16161b] text-[#d4d4dc]'
            : 'bg-[#111114] text-[#888896] hover:bg-[#15151a] hover:text-[#d0d0dc]'}"
      >
        {#if active}
          <span class="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-[#2680eb]"></span>
        {/if}

        <button
          type="button"
          role="tab"
          aria-selected={active}
          title={it.error ?? it.name}
          onclick={(e) => clickItem(it.id, e)}
          onauxclick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              closeDocument(it.id);
            }
          }}
          class="flex h-full items-center gap-1.5 pl-2.5 pr-1.5 text-[11px] cursor-pointer"
        >
          {#if it.editedThumb ?? it.thumb}
            <img
              src={it.editedThumb ?? it.thumb}
              alt=""
              class="h-4 w-4 shrink-0 rounded-none object-cover ring-1 ring-white/10"
              draggable="false"
            />
          {:else}
            <span class="h-4 w-4 shrink-0 rounded-none bg-[#22222a]"></span>
          {/if}
          <span class="max-w-[150px] truncate {active ? 'font-medium' : ''}">{it.name}</span>
          {#if isDirty(it)}
            <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-[#3b8ff5]" title="Modified"></span>
          {/if}
        </button>

        <button
          type="button"
          onclick={() => closeDocument(it.id)}
          aria-label="Close {it.name}"
          title="Close document (Ctrl+W)"
          class="mr-1 grid h-6 w-6 shrink-0 place-items-center text-[#aaaab6] hover:bg-[#34343b] hover:text-white cursor-pointer"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2 2L10 10M2 10L10 2" stroke="currentColor" stroke-width="1.5" />
          </svg>
        </button>
      </div>
    {/each}
  </div>

  <button
    type="button"
    onclick={() => studio.openFilePicker?.()}
    title="Open another photo or project in a new tab (Ctrl+O)"
    aria-label="Open new document"
    class="grid h-full w-8 shrink-0 place-items-center border-l border-[#1e1e24] bg-[#111114] text-[#6e6e7a] transition-colors hover:bg-[#1a1a20] hover:text-white cursor-pointer"
  >
    <svg
      class="h-3.5 w-3.5"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
    >
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  </button>
</div>
