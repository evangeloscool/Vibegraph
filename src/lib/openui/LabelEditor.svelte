<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    defaultText: z.string(),
    placeholder: z.string().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let currentText = $derived(studio.selectedObject?.localEdit.labelTextOverride ?? props.defaultText);
  let currentSub = $derived(studio.selectedObject?.localEdit.labelSubtitleOverride ?? 'CEDAR · BERGAMOT');
  let activePaper = $derived(studio.selectedObject?.localEdit.labelBgHex ?? '#f5efe6');

  const papers = [
    ['Cream', '#f5efe6'],
    ['Matte Black', '#18181b'],
    ['Kraft', '#c8a986'],
    ['Sage', '#ced6c6'],
    ['Navy', '#1e293b'],
  ];

  function onTextInput(e: Event) {
    const val = (e.currentTarget as HTMLInputElement).value;
    studio.updateSelectedObjectEdit({ labelTextOverride: val });
  }

  function onSubInput(e: Event) {
    const val = (e.currentTarget as HTMLInputElement).value;
    studio.updateSelectedObjectEdit({ labelSubtitleOverride: val });
  }
</script>

<div class="space-y-2.5">
  <div class="space-y-1">
    <label class="text-[10px] text-[#909090] block" for="label-copy-input">Label Title</label>
    <input
      id="label-copy-input"
      type="text"
      value={currentText}
      placeholder={props.placeholder ?? 'Label headline...'}
      oninput={onTextInput}
      class="w-full rounded-none border border-[#363636] bg-[#191919] px-2 py-1 text-[11px] text-[#ececec] focus:border-[#2680eb] focus:outline-none"
    />
  </div>

  <div class="space-y-1">
    <label class="text-[10px] text-[#909090] block" for="label-sub-input">Label Subtitle</label>
    <input
      id="label-sub-input"
      type="text"
      value={currentSub}
      placeholder="CEDAR · BERGAMOT"
      oninput={onSubInput}
      class="w-full rounded-none border border-[#363636] bg-[#191919] px-2 py-1 text-[11px] text-[#ececec] focus:border-[#2680eb] focus:outline-none"
    />
  </div>

  <div class="space-y-1">
    <span class="text-[10px] text-[#909090] block">Paper Stock</span>
    <div class="flex flex-wrap gap-1">
      {#each papers as [name, hex]}
        <button
          type="button"
          onclick={() => studio.updateSelectedObjectEdit({ labelBgHex: hex, removed: false }, `Label: ${name}`)}
          class="flex items-center gap-1.5 rounded-none border px-2 py-1 text-[10px] cursor-pointer {activePaper === hex
            ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
            : 'border-[#353535] bg-[#1d1d1d] text-[#c4c4c4]'}"
        >
          <span class="h-3 w-3 rounded-none border border-white/25" style="background: {hex};"></span>
          <span>{name}</span>
        </button>
      {/each}
    </div>
  </div>
</div>
