<script lang="ts">
  /**
   * Match Color's Source picker: another photo in the filmstrip, or any image file. Reads its
   * colours (small copy) into the effect's hidden params.
   */
  import { studio } from '../studio.svelte';
  import { filmstrip } from '../batch/filmstrip.svelte';
  import { labStats } from '../effects/color/match-color';

  let {
    params,
    onchange,
  }: { params: Record<string, number | string>; onchange: (patch: Record<string, number>) => void } = $props();
  let busy = $state(false);
  let srcName = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let others = $derived(filmstrip.items.filter((it) => it.id !== filmstrip.activeId));
  let has = $derived(Number(params.hasSrc ?? 0) >= 0.5);

  async function useFile(file: Blob, name: string) {
    busy = true;
    try {
      const bmp = await createImageBitmap(file, { resizeWidth: 256, resizeQuality: 'medium' });
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const st = labStats(ctx.getImageData(0, 0, c.width, c.height).data);
      onchange({
        hasSrc: 1,
        srcL: st.L,
        srcLs: st.Ls,
        srcA: st.a,
        srcAs: st.as,
        srcB: st.b,
        srcBs: st.bs,
      });
      srcName = name;
    } catch (err) {
      studio.showToast(`Couldn't read that image: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="space-y-1 rounded-none border border-[#2f2f2f] bg-[#1b1b1b] p-1.5">
  <div class="flex items-center justify-between text-[11px] text-[#b5b5b5]">
    <span>Source</span>
    <span class="truncate pl-2 text-[10px] {has ? 'text-[#9cc8ff]' : 'text-[#d8b26a]'}">
      {busy ? 'Reading…' : has ? (srcName ?? 'Colours set') : 'None: pick a photo'}
    </span>
  </div>
  {#if others.length}
    <div class="flex gap-1 overflow-x-auto pb-0.5">
      {#each others.slice(0, 24) as it (it.id)}
        <button
          type="button"
          title="Match {it.name}"
          onclick={async () =>
            it.raw && it.thumb ? useFile(await (await fetch(it.thumb)).blob(), it.name) : useFile(it.file, it.name)}
          class="h-9 w-12 shrink-0 overflow-hidden rounded-none border border-[#333] hover:border-[#2680eb] cursor-pointer"
        >
          {#if it.thumb}<img src={it.thumb} alt={it.name} class="h-full w-full object-cover" />{:else}<span
              class="text-[9px] text-[#777]"
            >
              …
            </span>{/if}
        </button>
      {/each}
    </div>
  {/if}
  <div class="flex gap-1">
    <button
      type="button"
      onclick={() => fileInput?.click()}
      class="flex-1 rounded-none border border-[#353535] bg-[#262626] px-1.5 py-0.5 text-[10px] text-[#d0d0d0] hover:text-white cursor-pointer"
    >
      Choose a photo…
    </button>
    {#if has}
      <button
        type="button"
        onclick={() => {
          onchange({ hasSrc: 0 });
          srcName = null;
        }}
        class="rounded-none border border-[#353535] bg-[#262626] px-1.5 py-0.5 text-[10px] text-[#9a9a9a] hover:text-white cursor-pointer"
      >
        Clear
      </button>
    {/if}
  </div>
  <input
    bind:this={fileInput}
    type="file"
    accept="image/*"
    class="hidden"
    onchange={(e) => {
      const f = (e.currentTarget as HTMLInputElement).files?.[0];
      if (f) void useFile(f, f.name);
      (e.currentTarget as HTMLInputElement).value = '';
    }}
  />
</div>
