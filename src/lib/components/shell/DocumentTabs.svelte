<script lang="ts">
  import { windowGrip } from '../windowGrip';
  /** The "Save changes?" prompt shown when a document with unsaved edits is closed (the filmstrip is the document list). */
  import { filmstrip, openPhoto, closeDocument, item } from '../../batch/filmstrip.svelte';
  import { saveProjectToDisk } from '../../io/projectFile';

  let prompt = $derived(item(filmstrip.closePrompt));
  async function saveAndClose(id: string) {
    if (filmstrip.activeId !== id) await openPhoto(id);
    if (filmstrip.activeId !== id) return;
    if ((await saveProjectToDisk()) && filmstrip.closePrompt === id) closeDocument(id);
  }
</script>

{#if prompt}
  <div
    class="fixed inset-0 z-[90] grid place-items-center bg-transparent"
    role="presentation"
    onclick={() => (filmstrip.closePrompt = null)}
  >
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="close-doc-title"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => {
        if (e.key === 'Escape') filmstrip.closePrompt = null;
      }}
      class="w-[340px] rounded-none border border-[#2e2e34] bg-[#18181b] p-4 text-[12px] text-[#ddd] shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
    >
      <h2 use:windowGrip id="close-doc-title" class="mb-1 text-[13px] font-semibold text-white">
        Save changes to {prompt.name}?
      </h2>

      <div class="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onclick={() => (filmstrip.closePrompt = null)}
          class="rounded-none px-3 py-1.5 text-[#c8c8d0] transition-colors hover:bg-[#26262c] hover:text-white cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          onclick={() => closeDocument(prompt.id, true)}
          class="rounded-none px-3 py-1.5 text-[#c8c8d0] transition-colors hover:bg-[#26262c] hover:text-white cursor-pointer"
        >
          Don't save
        </button>
        <!-- svelte-ignore a11y_autofocus -->
        <button
          type="button"
          autofocus
          onclick={() => void saveAndClose(prompt.id)}
          class="rounded-none bg-[#2680eb] px-3 py-1.5 font-medium text-white transition-colors hover:bg-[#3b8ff5] cursor-pointer"
        >
          Save
        </button>
      </div>
    </div>
  </div>
{/if}
