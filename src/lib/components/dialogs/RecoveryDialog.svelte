<script lang="ts">
  /** Shown at the start when the app closed last time without saving everything. */
  import { discardAll, recoverAll, recovery } from '../../io/autosave.svelte';
  import AskDialog from './AskDialog.svelte';

  const when = (t: number) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
</script>

{#if recovery.found.length}
  <AskDialog
    title="Recover unsaved work?"
    busy={recovery.busy}
    cancel={{ label: 'Ask me later', run: () => (recovery.found = []) }}
    other={{ label: 'Delete', run: () => void discardAll() }}
    main={{ label: 'Recover', run: () => void recoverAll() }}
  >
    <p class="mb-2">Vibegraph closed before these were saved:</p>
    <ul class="max-h-40 overflow-y-auto">
      {#each recovery.found as f (f.key)}
        <li class="flex justify-between gap-3">
          <span class="truncate">{f.name}</span>
          <span class="shrink-0 text-[#9e9ea8]">{when(f.savedAt)}</span>
        </li>
      {/each}
    </ul>
  </AskDialog>
{/if}
