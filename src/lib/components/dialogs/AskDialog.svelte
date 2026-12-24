<script lang="ts">
  import type { Snippet } from 'svelte';
  import { windowGrip } from '../windowGrip';
  /** A question with up to three answers. Escape and a click outside give the safe one (`cancel`). */
  interface Answer {
    label: string;
    run: () => void;
  }
  let {
    title,
    cancel,
    other,
    main,
    busy = false,
    children,
  }: { title: string; cancel: Answer; other: Answer; main: Answer; busy?: boolean; children: Snippet } = $props();
  const quiet =
    'rounded-none px-3 py-1.5 text-[#c8c8d0] transition-colors hover:bg-[#26262c] hover:text-white cursor-pointer disabled:opacity-40';
</script>

<div
  class="fixed inset-0 z-[90] grid place-items-center bg-transparent"
  role="presentation"
  onclick={() => !busy && cancel.run()}
>
  <div
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="ask-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={(e) => {
      e.stopPropagation(); // the editor's shortcuts wait for the answer
      if (e.key === 'Escape' && !busy) cancel.run();
    }}
    class="w-[380px] rounded-none border border-[#2e2e34] bg-[#18181b] p-4 text-[12px] text-[#ddd] shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
  >
    <h2 use:windowGrip id="ask-title" class="mb-2 text-[13px] font-semibold text-white">{title}</h2>
    {@render children()}
    <div class="mt-4 flex justify-end gap-2">
      <button type="button" disabled={busy} onclick={cancel.run} class={quiet}>{cancel.label}</button>
      <button type="button" disabled={busy} onclick={other.run} class={quiet}>{other.label}</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button
        type="button"
        autofocus
        disabled={busy}
        onclick={main.run}
        class="rounded-none bg-[#2680eb] px-3 py-1.5 font-medium text-white transition-colors hover:bg-[#3b8ff5] cursor-pointer disabled:opacity-40"
      >
        {main.label}
      </button>
    </div>
  </div>
</div>
