<script lang="ts">
  /**
   * Actions panel (Alt+F9): record a run of edits, play it on this photo or on every photo
   * picked in the filmstrip, switch single steps off, rename, export / import.
   */
  import { studio } from '../../studio.svelte';
  import { filmstrip } from '../../batch/filmstrip.svelte';
  import {
    actions,
    deleteAction,
    describeStep,
    duplicateAction,
    exportActions,
    importActions,
    playAction,
    startRecording,
    stopRecording,
    updateAction,
  } from '../../actions/actions.svelte';

  let newName = $state('');
  let openId = $state<string | null>(null);
  let renaming = $state<string | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let pickedOthers = $derived(filmstrip.items.filter((x) => filmstrip.selected.includes(x.id)).length);

  let pos = $state({ x: 52, y: 80 });
  let dragFrom: { x: number; y: number; px: number; py: number } | null = null;
  function grab(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    dragFrom = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  }
  function drag(e: PointerEvent) {
    if (!dragFrom) return;
    pos = {
      x: Math.max(0, Math.min(window.innerWidth - 120, dragFrom.px + e.clientX - dragFrom.x)),
      y: Math.max(0, Math.min(window.innerHeight - 40, dragFrom.py + e.clientY - dragFrom.y)),
    };
  }

  function play(id: string) {
    const a = actions.list.find((x) => x.id === id);
    if (!a) return;
    const n = playAction(a);
    if (n) studio.showToast(`Played “${a.name}” on ${n} photo${n === 1 ? '' : 's'}`, 'success', 1800);
    else studio.showToast('Open a photo (or pick photos in the filmstrip) to play an action on', 'info', 2200);
  }
</script>

<div
  style="left: {pos.x}px; top: {pos.y}px"
  class="fixed z-[60] flex max-h-[78vh] w-[300px] flex-col rounded-none border border-[#3a3a3e] bg-[#1b1b1e] text-[11px] text-[#cfcfd4] shadow-2xl"
  role="dialog"
  aria-label="Actions"
>
  <div
    class="flex cursor-move select-none items-center gap-2 border-b border-[#2a2a2e] px-3 py-2"
    role="presentation"
    onpointerdown={grab}
    onpointermove={drag}
    onpointerup={() => (dragFrom = null)}
  >
    <span class="font-semibold text-white">Actions</span>
    {#if actions.recording}<span class="flex items-center gap-1 text-[#f87171]">
        <span class="h-2 w-2 animate-pulse rounded-full bg-[#ef4444]"></span>Recording
      </span>{/if}
    <button
      type="button"
      onclick={() => (actions.open = false)}
      aria-label="Close"
      class="ml-auto rounded-none px-1.5 text-[#aaa] hover:bg-[#333] hover:text-white cursor-pointer"
    >
      ✕
    </button>
  </div>

  <div class="border-b border-[#2a2a2e] p-2">
    {#if actions.recording}
      <div class="space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="truncate text-white">{actions.recording.name}</span><span
            class="font-mono text-[10px] text-[#8a8a90]"
          >
            {actions.recording.steps.length} step{actions.recording.steps.length === 1 ? '' : 's'}
          </span>
        </div>
        {#if actions.recording.steps.length}
          <ul class="max-h-24 space-y-0.5 overflow-y-auto text-[10px] text-[#9a9aa2]">
            {#each actions.recording.steps as s, i (i)}<li class="truncate">· {describeStep(s)}</li>{/each}
          </ul>
        {:else}
          <p class="text-[10px] leading-snug text-[#7a7a80]">
            Edit as usual: sliders, curves, HSL, colour wheels, effects, crop and new text are recorded.
          </p>
        {/if}
        {#if actions.recording.skipped}<p class="text-[10px] text-[#d8b26a]">
            {actions.recording.skipped} edit{actions.recording.skipped === 1 ? '' : 's'} left out (AI, layers, brushes only
            fit this photo)
          </p>{/if}
        <button
          type="button"
          onclick={() => {
            const a = stopRecording();
            if (a) openId = a.id;
          }}
          class="w-full rounded-none bg-[#dc2626] py-1 font-medium text-white hover:bg-[#ef4444] cursor-pointer"
        >
          ■ Stop and save
        </button>
      </div>
    {:else}
      <form
        class="flex gap-1"
        onsubmit={(e) => {
          e.preventDefault();
          startRecording(newName);
          newName = '';
        }}
      >
        <input
          bind:value={newName}
          placeholder="New action name"
          class="min-w-0 flex-1 rounded-none border border-[#3a3a3a] bg-[#262626] px-1.5 py-1 text-[11px] text-white outline-none focus:border-[#2680eb]"
        />
        <button
          type="submit"
          disabled={!studio.hasImage}
          title={studio.hasImage ? 'Start recording' : 'Open a photo first'}
          class="rounded-none bg-[#2680eb] px-2 py-1 font-medium text-white hover:bg-[#3b8ff5] disabled:opacity-40 cursor-pointer"
        >
          ● Record
        </button>
      </form>
    {/if}
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto p-1">
    {#if !actions.list.length}
      <p class="p-2 text-[10px] leading-snug text-[#7a7a80]">
        No actions yet. Record one, then play it on any photo, or pick several photos in the filmstrip and play it on
        all of them at once.
      </p>
    {/if}
    {#each actions.list as a (a.id)}
      <div class="rounded-none {openId === a.id ? 'bg-[#232327]' : ''}">
        <div class="flex items-center gap-1 px-1 py-1">
          <button
            type="button"
            onclick={() => (openId = openId === a.id ? null : a.id)}
            aria-label="Show steps"
            class="w-4 text-[#7a7a80] hover:text-white cursor-pointer"
          >
            {openId === a.id ? '▾' : '▸'}
          </button>
          {#if renaming === a.id}
            <input
              value={a.name}
              onchange={(e) => {
                updateAction(a.id, { name: (e.currentTarget as HTMLInputElement).value.trim() || a.name });
                renaming = null;
              }}
              onblur={() => (renaming = null)}
              onkeydown={(e) => e.key === 'Escape' && (renaming = null)}
              class="min-w-0 flex-1 rounded-none border border-[#2680eb] bg-[#262626] px-1 text-[11px] text-white outline-none"
            />
          {:else}
            <button
              type="button"
              ondblclick={() => (renaming = a.id)}
              title="Double-click to rename"
              class="min-w-0 flex-1 truncate text-left text-[#e4e4e8] cursor-default"
            >
              {a.name}
            </button>
          {/if}
          <span class="font-mono text-[9px] text-[#6a6a70]">{a.steps.filter((s) => s.on).length}</span>
          <button
            type="button"
            onclick={() => play(a.id)}
            disabled={!!actions.recording}
            title={pickedOthers > 1 ? `Play on the ${pickedOthers} picked photos` : 'Play on this photo'}
            class="rounded-none bg-[#2680eb]/80 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-[#2680eb] disabled:opacity-40 cursor-pointer"
          >
            ▶{pickedOthers > 1 ? ` ${pickedOthers}` : ''}
          </button>
        </div>
        {#if openId === a.id}
          <ul class="space-y-0.5 px-2 pb-1.5 pl-6">
            {#each a.steps as s, i (i)}
              <li class="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={s.on}
                  aria-label="Use this step"
                  onchange={(e) =>
                    updateAction(a.id, {
                      steps: a.steps.map((x, j) =>
                        j === i ? { ...x, on: (e.currentTarget as HTMLInputElement).checked } : x,
                      ),
                    })}
                  class="cursor-pointer"
                />
                <span
                  class="min-w-0 flex-1 truncate text-[10px] {s.on ? 'text-[#b8b8be]' : 'text-[#5a5a60] line-through'}"
                  title={describeStep(s)}
                >
                  {describeStep(s)}
                </span>
                <button
                  type="button"
                  aria-label="Delete step"
                  onclick={() => updateAction(a.id, { steps: a.steps.filter((_, j) => j !== i) })}
                  class="text-[10px] text-[#6a6a70] hover:text-red-300 cursor-pointer"
                >
                  ✕
                </button>
              </li>
            {/each}
            <li class="flex gap-2 pt-1 text-[10px]">
              <button
                type="button"
                onclick={() => (renaming = a.id)}
                class="text-[#8a8a90] hover:text-white cursor-pointer"
              >
                Rename
              </button>
              <button
                type="button"
                onclick={() => duplicateAction(a.id)}
                class="text-[#8a8a90] hover:text-white cursor-pointer"
              >
                Duplicate
              </button>
              <button
                type="button"
                onclick={() => exportActions([a.id])}
                class="text-[#8a8a90] hover:text-white cursor-pointer"
              >
                Export
              </button>
              <button
                type="button"
                onclick={() => {
                  deleteAction(a.id);
                  openId = null;
                }}
                class="ml-auto text-[#8a8a90] hover:text-red-300 cursor-pointer"
              >
                Delete
              </button>
            </li>
          </ul>
        {/if}
      </div>
    {/each}
  </div>

  <div class="flex gap-1 border-t border-[#2a2a2e] p-2 text-[10.5px]">
    <button
      type="button"
      onclick={() => fileInput?.click()}
      class="flex-1 rounded-none border border-[#333] py-1 hover:text-white cursor-pointer"
    >
      Import…
    </button>
    <button
      type="button"
      disabled={!actions.list.length}
      onclick={() => exportActions()}
      class="flex-1 rounded-none border border-[#333] py-1 hover:text-white disabled:opacity-40 cursor-pointer"
    >
      Export all
    </button>
  </div>
  <input
    bind:this={fileInput}
    type="file"
    accept=".vibegraphactions,.vibergraphactions,application/json"
    class="hidden"
    onchange={async (e) => {
      const f = (e.currentTarget as HTMLInputElement).files?.[0];
      (e.currentTarget as HTMLInputElement).value = '';
      if (!f) return;
      try {
        const n = await importActions(f);
        studio.showToast(
          n ? `Imported ${n} action${n === 1 ? '' : 's'}` : 'No actions in that file',
          n ? 'success' : 'info',
        );
      } catch {
        studio.showToast("That file isn't a Vibegraph actions file", 'error');
      }
    }}
  />
</div>
