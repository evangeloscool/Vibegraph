<script lang="ts">
  /** Shown when the window is closed with unsaved documents. */
  import { unsavedDocuments } from '../../batch/filmstrip.svelte';
  import { closing, closeNow, saveAllAndClose } from '../../io/closeApp.svelte';
  import AskDialog from './AskDialog.svelte';

  let docs = $derived(unsavedDocuments());
  const SHOWN = 6;
</script>

{#if closing.asking}
  <AskDialog
    title={docs.length === 1 ? `Save changes to ${docs[0].name}?` : `Save changes to ${docs.length} documents?`}
    busy={closing.saving}
    cancel={{ label: 'Cancel', run: () => (closing.asking = false) }}
    other={{ label: "Don't save", run: () => void closeNow() }}
    main={{ label: docs.length === 1 ? 'Save' : 'Save all', run: () => void saveAllAndClose() }}
  >
    {#if docs.length > 1}
      <ul>
        {#each docs.slice(0, SHOWN) as d (d.id)}<li class="truncate">{d.name}</li>{/each}
        {#if docs.length > SHOWN}<li class="text-[#9e9ea8]">and {docs.length - SHOWN} more</li>{/if}
      </ul>
    {/if}
  </AskDialog>
{/if}
