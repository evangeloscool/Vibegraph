<script lang="ts">
  import { windowGrip } from '../windowGrip';
  /** File › Merge photos: panorama, HDR (exposure fusion) or focus stack. The result opens as a new photo. */
  import {
    merge,
    MERGE_MODES,
    addMergeFiles,
    removeMergeSource,
    runMerge,
    cancelMerge,
  } from '../../merge/mergePhotos.svelte';
  import { RAW_ACCEPT } from '../../io/rawImport';

  let fileEl = $state<HTMLInputElement | null>(null);
  let picked = $derived(merge.sources.filter((s) => s.on).length);
  let hint = $derived(MERGE_MODES.find((m) => m.id === merge.mode)!.hint);

  function onKey(e: KeyboardEvent) {
    if (!merge.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (merge.busy) cancelMerge();
      else merge.open = false;
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if merge.open}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-transparent"
    role="presentation"
    onpointerdown={(e) => e.target === e.currentTarget && !merge.busy && (merge.open = false)}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Merge photos"
      class="w-[560px] max-w-[94vw] rounded-none border border-[#3a3a3a] bg-[#1f1f21] p-4 text-[11.5px] text-[#d6d6d6] shadow-2xl"
    >
      <div use:windowGrip class="mb-3 flex items-center justify-between">
        <h2 class="text-[13px] font-semibold text-white">Merge photos</h2>
        <button
          type="button"
          disabled={merge.busy}
          onclick={() => (merge.open = false)}
          aria-label="Close"
          class="rounded-none px-1.5 text-[#aaa] hover:bg-[#333] disabled:opacity-40 cursor-pointer"
        >
          ✕
        </button>
      </div>

      <div class="mb-2 flex gap-1" role="tablist">
        {#each MERGE_MODES as m (m.id)}
          <button
            type="button"
            role="tab"
            aria-selected={merge.mode === m.id}
            disabled={merge.busy}
            onclick={() => (merge.mode = m.id)}
            class="flex-1 rounded-none px-2 py-1.5 font-medium cursor-pointer disabled:opacity-60 {merge.mode === m.id
              ? 'bg-[#2680eb] text-white'
              : 'bg-[#2a2a2a] text-[#ccc] hover:bg-[#333]'}"
          >
            {m.label}
          </button>
        {/each}
      </div>
      <p class="mb-3 text-[10.5px] text-[#9a9a9a]">{hint}</p>

      <div class="mb-2 flex items-center justify-between">
        <span class="text-[#bdbdbd]">Photos <span class="text-[#888]">({picked} picked)</span></span>
        <div class="flex gap-1">
          <button
            type="button"
            disabled={merge.busy}
            onclick={() => merge.sources.forEach((s) => (s.on = true))}
            class="rounded-none px-1.5 py-0.5 text-[#bbb] hover:bg-[#333] cursor-pointer"
          >
            All
          </button>
          <button
            type="button"
            disabled={merge.busy}
            onclick={() => merge.sources.forEach((s) => (s.on = false))}
            class="rounded-none px-1.5 py-0.5 text-[#bbb] hover:bg-[#333] cursor-pointer"
          >
            None
          </button>
          <button
            type="button"
            disabled={merge.busy}
            onclick={() => fileEl?.click()}
            class="rounded-none border border-[#444] bg-[#262626] px-2 py-0.5 text-[#e2e2e2] hover:bg-[#303030] cursor-pointer"
          >
            Add photos…
          </button>
          <input
            bind:this={fileEl}
            type="file"
            multiple
            accept={`image/*,${RAW_ACCEPT}`}
            class="hidden"
            onchange={(e) => {
              const f = (e.currentTarget as HTMLInputElement).files;
              if (f) addMergeFiles([...f]);
              (e.currentTarget as HTMLInputElement).value = '';
            }}
          />
        </div>
      </div>
      <div
        class="mb-3 grid max-h-[220px] grid-cols-4 gap-1.5 overflow-y-auto rounded-none border border-[#333] bg-[#181818] p-1.5"
      >
        {#each merge.sources as s (s.key)}
          <label
            class="group relative flex cursor-pointer flex-col rounded-none border p-1 {s.on
              ? 'border-[#2680eb] bg-[#2680eb]/10'
              : 'border-[#333] opacity-60'}"
          >
            <input type="checkbox" bind:checked={s.on} disabled={merge.busy} class="absolute left-1.5 top-1.5 z-10" />
            {#if s.thumb}<img src={s.thumb} alt="" class="h-16 w-full rounded-none object-cover" />{:else}<div
                class="flex h-16 items-center justify-center rounded-none bg-[#262626] text-[9px] text-[#777]"
              >
                RAW
              </div>{/if}
            <span class="mt-0.5 truncate text-[9.5px]" title={s.name}>{s.name}</span>
            {#if s.key.startsWith('x')}
              <button
                type="button"
                onclick={(e) => {
                  e.preventDefault();
                  removeMergeSource(s.key);
                }}
                aria-label="Remove {s.name}"
                class="absolute right-1 top-1 hidden rounded-none bg-black/70 px-1 text-[10px] text-white group-hover:block cursor-pointer"
              >
                ✕
              </button>
            {/if}
          </label>
        {:else}
          <div class="col-span-4 py-6 text-center text-[#777]">
            No photos yet. Add photos, or open several into the filmstrip first.
          </div>
        {/each}
      </div>

      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {#if merge.mode === 'panorama'}
          <label class="flex items-center gap-1.5">
            Projection
            <select
              bind:value={merge.projection}
              disabled={merge.busy}
              class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[#e2e2e2]"
            >
              <option value="auto">Auto</option>
              <option value="perspective">Perspective (flat, keeps lines straight)</option>
              <option value="cylindrical">Cylindrical (wide views)</option>
            </select>
          </label>
          <label class="flex items-center gap-1.5">
            <input type="checkbox" bind:checked={merge.crop} disabled={merge.busy} /> Crop the uneven edges
          </label>
        {:else}
          <label class="flex items-center gap-1.5">
            <input type="checkbox" bind:checked={merge.align} disabled={merge.busy} /> Line the photos up (handheld)
          </label>
        {/if}
        <label class="flex items-center gap-1.5">
          Size
          <select
            bind:value={merge.size}
            disabled={merge.busy}
            class="rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-0.5 text-[#e2e2e2]"
          >
            <option value={2000}>Quick (2000 px)</option>
            <option value={3000}>Standard (3000 px)</option>
            <option value={4500}>Large (4500 px, slower)</option>
          </select>
        </label>
      </div>

      {#if merge.busy || merge.status}
        <div class="mb-3">
          {#if merge.busy}<div class="mb-1 h-1.5 overflow-hidden rounded-none bg-[#2a2a2a]">
              <div
                class="h-full bg-[#2680eb] transition-[width]"
                style="width:{Math.round(merge.progress * 100)}%"
              ></div>
            </div>{/if}
          <p class="text-[10.5px] {merge.busy ? 'text-[#bbb]' : 'text-[#f0a35a]'}">{merge.status}</p>
        </div>
      {/if}

      <div class="flex justify-end gap-2">
        {#if merge.busy}
          <button
            type="button"
            onclick={cancelMerge}
            class="rounded-none border border-[#444] px-3 py-1 text-[#ddd] hover:bg-[#2c2c2c] cursor-pointer"
          >
            Stop
          </button>
        {:else}
          <button
            type="button"
            onclick={() => (merge.open = false)}
            class="rounded-none border border-[#444] px-3 py-1 text-[#ddd] hover:bg-[#2c2c2c] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={picked < 2}
            onclick={() => void runMerge()}
            class="rounded-none bg-[#2680eb] px-3 py-1 font-medium text-white hover:bg-[#3b8ff0] disabled:opacity-50 cursor-pointer"
          >
            Merge {picked} photos
          </button>
        {/if}
      </div>
    </div>
  </div>
{/if}
