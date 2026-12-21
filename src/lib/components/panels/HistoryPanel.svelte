<script lang="ts">
  /**
   * History: every edit step of the open photo (click to go back, hover to preview), plus
   * named snapshots: versions you keep while you carry on editing.
   */
  import { onDestroy, tick } from 'svelte';
  import { studio, HISTORY_LIMIT, type StudioSnapshot } from '../../studio.svelte';
  import { showTurn } from '../../ai';

  let naming = $state(false);
  let newName = $state('');
  let renamingId = $state<string | null>(null);
  let renameValue = $state('');
  let nameInput = $state<HTMLInputElement | null>(null);

  // Earlier AI / panel answers (the sidebar's earlier turns): click one to bring it back
  let earlier = $derived(
    studio.aiTurns
      .filter((t) => t.id !== studio.aiTurnId && t.program)
      .slice(-8)
      .reverse(),
  );
  function openTurn(id: number) {
    showTurn(id);
    studio.openSidePanel?.('edit');
  }

  // Newest first, like Lightroom
  let steps = $derived(studio.history.map((s, i) => ({ s, i })).reverse());

  function preview(s: StudioSnapshot | null) {
    studio.previewHistoryState(s);
  }

  async function startNaming() {
    naming = true;
    newName = `Snapshot ${studio.snapshots.length + 1}`;
    await tick();
    nameInput?.select();
  }

  function saveNew() {
    studio.saveNamedSnapshot(newName);
    naming = false;
  }

  function startRename(s: StudioSnapshot) {
    renamingId = s.id;
    renameValue = s.label;
  }

  function finishRename() {
    if (renamingId) studio.renameNamedSnapshot(renamingId, renameValue);
    renamingId = null;
  }

  onDestroy(() => studio.endHistoryPreview());
</script>

<div class="flex min-h-0 flex-1 flex-col text-[12px]" role="region" aria-label="History and snapshots">
  <!-- Snapshots -->
  <section class="shrink-0 border-b border-black px-2.5 pt-2.5 pb-2">
    <div class="mb-1.5 flex items-center justify-between">
      <h3 class="text-[10px] font-semibold uppercase tracking-wide text-[#9a9aa0]">Snapshots</h3>
      {#if !naming}
        <button
          type="button"
          onclick={startNaming}
          disabled={!studio.hasImage}
          class="rounded-none border border-[#2c2c30] px-2 py-0.5 text-[11px] text-[#e4e4e7] hover:border-[#4a4a50] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
        >
          + Save current
        </button>
      {/if}
    </div>

    {#if naming}
      <form
        class="mb-1.5 flex gap-1.5"
        onsubmit={(e) => {
          e.preventDefault();
          saveNew();
        }}
      >
        <input
          bind:this={nameInput}
          bind:value={newName}
          onkeydown={(e) => e.key === 'Escape' && (naming = false)}
          aria-label="Snapshot name"
          class="min-w-0 flex-1 rounded-none border border-[#3a3a40] bg-[#1a1a1d] px-2 py-1 text-[12px] text-white"
        />
        <button
          type="submit"
          class="rounded-none bg-[#fff3b0] px-2.5 text-[11px] font-semibold text-[#141414] cursor-pointer"
        >
          Save
        </button>
      </form>
    {/if}

    {#if studio.snapshots.length === 0 && !naming}
      <p class="text-[11px] leading-snug text-[#6f6f75]">
        Save a version (e.g. “Warm” or “B&amp;W”) to come back to it, however much you edit after.
      </p>
    {:else}
      <ul class="max-h-40 space-y-0.5 overflow-y-auto" onmouseleave={() => preview(null)}>
        {#each studio.snapshots as s (s.id)}
          <li class="group flex items-center gap-1 rounded-none hover:bg-[#1d1d20]">
            {#if renamingId === s.id}
              <!-- svelte-ignore a11y_autofocus -->
              <input
                bind:value={renameValue}
                autofocus
                onblur={finishRename}
                onkeydown={(e) => {
                  if (e.key === 'Enter') finishRename();
                  if (e.key === 'Escape') renamingId = null;
                }}
                aria-label="Rename snapshot"
                class="m-0.5 min-w-0 flex-1 rounded-none border border-[#3a3a40] bg-[#1a1a1d] px-1.5 py-0.5 text-[12px] text-white"
              />
            {:else}
              <button
                type="button"
                onmouseenter={() => preview(s)}
                onclick={() => studio.applyNamedSnapshot(s.id)}
                ondblclick={() => startRename(s)}
                title="Click to use this version (undoable) · hover to preview · double-click to rename"
                class="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-[#e4e4e7] cursor-pointer"
              >
                <svg
                  class="h-3 w-3 shrink-0 text-[#fff3b0]"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.4"
                >
                  <rect x="1.5" y="3" width="9" height="7" rx="1.2" /><circle cx="6" cy="6.5" r="1.8" /><path
                    d="M4 3l.7-1.2h2.6L8 3"
                  />
                </svg>
                <span class="truncate">{s.label}</span>
              </button>
              <button
                type="button"
                onclick={() => startRename(s)}
                aria-label="Rename {s.label}"
                class="hidden px-1 text-[10px] text-[#8a8a90] hover:text-white group-hover:block cursor-pointer"
              >
                ✎
              </button>
              <button
                type="button"
                onclick={() => studio.deleteNamedSnapshot(s.id)}
                aria-label="Delete {s.label}"
                class="hidden px-1.5 text-[11px] text-[#8a8a90] hover:text-[#fca5a5] group-hover:block cursor-pointer"
              >
                ✕
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <!-- Earlier answers -->
  {#if earlier.length}
    <section class="shrink-0 border-b border-black px-2.5 pt-2.5 pb-2">
      <h3 class="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#9a9aa0]">Earlier answers</h3>
      <ul class="space-y-0.5">
        {#each earlier as t, idx (`${t.id}-${idx}`)}
          <li>
            <button
              type="button"
              onclick={() => openTurn(t.id)}
              title="Show this answer again"
              class="flex w-full items-center gap-2 rounded-none px-2 py-1 text-left hover:bg-[#1d1d20] cursor-pointer"
            >
              <span class="text-[10px] {t.source === 'ai' ? 'text-[#fff3b0]' : 'text-[#6a6a70]'}">
                {t.source === 'ai' ? '✦' : '•'}
              </span>
              <span class="min-w-0 flex-1 truncate text-[11px] text-[#cfcfd4]">{t.label}</span>
              <span class="max-w-[45%] truncate text-[10px] text-[#76767c]">{t.title}</span>
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <!-- History steps -->
  <section class="flex min-h-0 flex-1 flex-col px-2.5 pt-2.5">
    <div class="mb-1.5 flex items-center justify-between">
      <h3 class="text-[10px] font-semibold uppercase tracking-wide text-[#9a9aa0]">History</h3>
      <span class="font-mono text-[10px] text-[#6f6f75]" title="Steps kept per photo">
        {studio.history.length}/{HISTORY_LIMIT}
      </span>
    </div>
    {#if studio.history.length === 0}
      <p class="text-[11px] text-[#6f6f75]">Open a photo; every edit appears here.</p>
    {:else}
      <ol class="min-h-0 flex-1 space-y-px overflow-y-auto pb-2" onmouseleave={() => preview(null)}>
        {#each steps as { s, i } (s.id)}
          {@const current = i === studio.activeHistoryIndex}
          {@const undone = i > studio.activeHistoryIndex}
          <li>
            <button
              type="button"
              onmouseenter={() => (current ? preview(null) : preview(s))}
              onclick={() => studio.restoreSnapshot(i)}
              aria-current={current ? 'step' : undefined}
              class="flex w-full items-center gap-2 rounded-none px-2 py-1 text-left cursor-pointer {current
                ? 'bg-[#fff3b0]/12 text-white'
                : undone
                  ? 'text-[#6a6a70] hover:bg-[#1d1d20] hover:text-[#bdbdc2]'
                  : 'text-[#cfcfd4] hover:bg-[#1d1d20]'}"
            >
              <span
                class="h-1.5 w-1.5 shrink-0 rounded-full {current
                  ? 'bg-[#fff3b0]'
                  : undone
                    ? 'border border-[#55555b]'
                    : 'bg-[#55555b]'}"
              ></span>
              <span class="truncate {undone ? 'line-through decoration-[#55555b]' : ''}">{s.label}</span>
            </button>
          </li>
        {/each}
      </ol>
    {/if}
  </section>
</div>
