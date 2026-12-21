<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({ openLabel: z.string(), samplesLabel: z.string().optional() });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { SAMPLES, openSample, type SampleId } from '../wiki/samples';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  const photos: [SampleId, string][] = [
    ['portrait', 'Portrait'],
    ['landscape', 'Lake'],
    ['city', 'City at night'],
    ['still', 'Fruit'],
    ['building', 'House'],
  ];
  let opening = $state<SampleId | null>(null);

  async function open(id: SampleId) {
    if (opening) return;
    opening = id;
    try {
      await openSample(id);
    } catch {
      studio.showToast('Could not open the sample photo', 'error');
    } finally {
      opening = null;
    }
  }
</script>

<div data-tour="photos" class="space-y-2.5 pt-1">
  <button
    type="button"
    onclick={() => studio.openFilePicker?.()}
    class="w-full rounded-none bg-[#2680eb] px-3 py-2 text-[12px] font-medium text-white transition-colors hover:bg-[#3b8ff5] cursor-pointer"
  >
    {props.openLabel}
  </button>
  {#if props.samplesLabel}<p class="text-[11px] text-[#9494a2]">{props.samplesLabel}</p>{/if}
  <div class="photos">
    {#each photos as [id, name] (id)}
      <button
        type="button"
        onclick={() => open(id)}
        disabled={!!opening}
        aria-label="Open the sample photo: {name}"
        class="photo"
        class:busy={opening === id}
      >
        <img
          src={SAMPLES[id].url}
          alt=""
          draggable="false"
          style:object-position={id === 'city' ? '60% 72%' : id === 'portrait' ? '50% 45%' : '50% 55%'}
        />
        <span>{name}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .photos {
    display: grid;
    grid-template-columns: 1.15fr 1fr 1fr;
    grid-auto-rows: clamp(92px, 11vh, 132px);
    gap: 6px;
  }
  .photo {
    position: relative;
    overflow: hidden;
    cursor: pointer;
    background: #1d1d24;
  }
  .photo:first-child {
    grid-row: span 2;
  }
  .photo img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: scale 0.35s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .photo:hover img {
    scale: 1.04;
  }
  .photo:focus-visible {
    outline: 2px solid #3b8ff5;
    outline-offset: 2px;
  }
  .photo.busy img {
    opacity: 0.5;
  }
  .photo:disabled {
    cursor: default;
  }
  .photo span {
    position: absolute;
    inset: auto 0 0;
    padding: 18px 8px 6px;
    text-align: left;
    font-size: 11px;
    color: #fff;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.72));
  }
  @media (prefers-reduced-motion: reduce) {
    .photo img {
      transition: none;
    }
    .photo:hover img {
      scale: 1;
    }
  }
</style>
