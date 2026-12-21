<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    targetId: z.string(),
    title: z.string(),
    badge: z.string().optional(),
  });
</script>

<script lang="ts">
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { getObjectFamily } from '../selection/sceneObjects';
  import { editMaskPoints } from '../selection/maskPoints';

  let { props }: ComponentRenderProps<typeof schema> = $props();

  let targetObj = $derived(studio.sceneObjects.find((o) => o.id === props.targetId) ?? studio.selectedObject);

  let family = $derived(targetObj ? getObjectFamily(studio.sceneObjects, targetObj) : []);

  let isRenaming = $state(false);
  let draftName = $state('');

  function pickPart(id: string | null) {
    void studio.selectObjectAndStreamUI?.(id);
  }

  function startRename() {
    if (!targetObj) return;
    draftName = targetObj.label;
    isRenaming = true;
  }

  function commitRename() {
    isRenaming = false;
    if (!targetObj) return;
    const clean = draftName.trim().slice(0, 26);
    if (!clean || clean === targetObj.label) return;
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === targetObj!.id ? { ...o, label: clean, shortLabel: clean.slice(0, 18) } : o,
    );
    studio.maskVersion += 1;
    studio.showToast(`Renamed to "${clean}"`, 'info', 1400);
  }
</script>

<div class="rounded-none border border-[#2680eb]/45 bg-[#1e2733] p-2.5 space-y-2">
  <div class="flex items-center justify-between gap-2">
    <div class="flex items-center gap-1.5 min-w-0">
      <span class="h-2 w-2 rounded-full bg-[#3b8ff5] shrink-0"></span>
      {#if isRenaming}
        <input
          type="text"
          bind:value={draftName}
          onblur={commitRename}
          onkeydown={(e) => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') isRenaming = false;
          }}
          class="w-32 rounded-none border border-[#2680eb] bg-[#141a22] px-1.5 py-0.5 text-[11px] font-semibold text-white focus:outline-none"
        />
      {:else}
        <button
          type="button"
          onclick={startRename}
          title="Click to rename selected object"
          class="text-[11px] font-semibold text-white hover:text-[#9cc8ff] truncate cursor-pointer text-left"
        >
          {targetObj?.label ?? props.title}
        </button>
      {/if}
      {#if targetObj?.category ?? props.badge}
        <span
          class="rounded-none bg-[#161616] border border-[#3a3a3a] px-1.5 py-0.5 font-mono text-[9px] text-[#8ec2ff] uppercase shrink-0"
        >
          {targetObj?.category ?? props.badge}
        </span>
      {/if}
    </div>
    <button
      type="button"
      onclick={() => pickPart(null)}
      class="rounded-none border border-[#3c4a5c] bg-[#1a2028] px-1.5 py-0.5 text-[10px] text-[#a9c8f0] hover:text-white cursor-pointer shrink-0"
    >
      Whole Photo
    </button>
  </div>

  {#if targetObj?.maskDataUrl}
    <div class="grid grid-cols-2 gap-1.5">
      {#if studio.canMagicGrabSelected}
        <button
          type="button"
          onclick={() => void studio.magicGrabSelected?.()}
          title="Lift subject to movable layer + auto-fill background behind it (G)"
          class="rounded-none border border-[#38bdf8]/55 bg-[#38bdf8]/15 py-1 text-[10px] font-medium text-[#b4e7ff] hover:bg-[#38bdf8]/25 hover:text-white cursor-pointer"
        >
          ✥ Magic Grab
        </button>
      {/if}
      <button
        type="button"
        onclick={() => studio.invertSelectedMask?.()}
        title="Invert Selection (Ctrl+Shift+I)"
        class="rounded-none border border-[#3c4a5c] bg-[#18202a] py-1 text-[10px] text-[#b9c7d9] hover:border-[#627996] hover:text-white cursor-pointer"
      >
        ⇄ Invert Mask
      </button>
      <button
        type="button"
        onclick={() => editMaskPoints(targetObj)}
        title="Convert selection to draggable Cubic Bezier Pen Path nodes & curve handles (Photoshop Make Work Path)"
        class="col-span-2 rounded-none border border-[#ff38b8]/45 bg-[#ff38b8]/12 py-1 text-[10px] font-medium text-[#ffb4e5] hover:bg-[#ff38b8]/22 hover:text-white cursor-pointer"
      >
        ✎ Edit points
      </button>
    </div>
  {/if}

  {#if family.length > 0}
    <div class="flex flex-wrap gap-1">
      {#each family as part (part.id)}
        {@const active = (studio.selectedObjectId ?? props.targetId) === part.id}
        <button
          type="button"
          onclick={() => pickPart(part.id)}
          class="rounded-none px-2 py-0.5 text-[10px] border cursor-pointer transition-colors {part.localEdit.removed
            ? 'border-[#333] bg-[#191919] text-[#666] line-through'
            : active
              ? 'border-[#2680eb] bg-[#2680eb] text-white font-medium'
              : 'border-[#3a4554] bg-[#181d24] text-[#b9c7d9] hover:text-white hover:border-[#53647a]'}"
        >
          {part.shortLabel}
        </button>
      {/each}
    </div>
  {/if}
</div>
