<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({
    label: z.string(),
    description: z.string().optional(),
    provider: z.enum([
      'ideogram-replace-bg',
      'ideogram-remix',
      'ideogram-inpaint',
      'ideogram-typography',
      'ai-relight',
      'remove',
    ]),
    prompt: z.string(),
    imageWeight: z.number().optional(),
  });
</script>

<script lang="ts">
  import { getOpenUIContext, type ComponentRenderProps } from '@openuidev/svelte-lang';
  import { aiErrorText } from '../ai/aiError';
  import { removeObject } from '../ai/objectEdits';
  import { studio } from '../studio.svelte';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  const ui = getOpenUIContext();

  let locked = $derived(studio.isRunningModel || studio.isSegmenting || ui.isStreaming);

  async function handleRun() {
    if (locked) return;
    if (props.provider === 'remove') {
      const obj = studio.selectedObject;
      try {
        const done = obj ? await removeObject(obj) : null;
        if (!done?.ok) studio.showToast(done?.summary ?? 'Select what should be removed first.', 'info', 3000);
      } catch (err) {
        studio.showToast(aiErrorText(err), 'error', 4800);
      }
      return;
    }
    let finalPrompt = props.prompt;
    if (props.provider === 'ideogram-replace-bg' && studio.backdropPrompt.trim()) {
      finalPrompt = studio.backdropPrompt;
    } else if (props.provider === 'ideogram-inpaint' && studio.inpaintPrompt.trim()) {
      finalPrompt = studio.inpaintPrompt;
    } else if (props.provider === 'ideogram-typography') {
      // bake the visible text layers into the photo (they are hidden afterwards, see imageModels.ts)
      const lines = studio.textLayers
        .filter((t) => t.visible && t.text.trim())
        .map((t) => `"${t.text.replace(/\s+/g, ' ').trim()}"`);
      if (lines.length)
        finalPrompt = `Integrate clean typography reading ${lines.join(' and ')} into the photograph, where the text is now, preserving the photograph naturally.`;
    }

    if (studio.runModelAction) {
      await studio.runModelAction({
        provider: props.provider,
        prompt: finalPrompt,
        imageWeight: props.imageWeight,
      });
    }
  }
</script>

<div class="rounded-none border border-[#363636] bg-[#282828] p-2.5 space-y-2">
  <div class="flex items-center justify-between gap-2">
    <span class="text-[11px] font-semibold text-[#e6e6e6]">{props.label}</span>
    <span class="rounded-none bg-[#1a1a1a] border border-[#383838] px-1.5 py-0.5 font-mono text-[10px] text-[#7ab8ff]">
      {studio.activeImageEngineLabel}
    </span>
  </div>
  {#if props.description}
    <p class="text-[10px] leading-snug text-[#969696]">{props.description}</p>
  {/if}
  <button
    type="button"
    disabled={locked}
    title={locked ? 'Disabled while AI is working…' : undefined}
    onclick={handleRun}
    class="w-full rounded-none bg-[#2680eb] px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#3b8ff5] disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-[#2680eb] cursor-pointer"
  >
    {studio.isRunningModel
      ? `Processing with ${studio.activeImageEngineLabel}…`
      : locked
        ? 'Waiting for AI…'
        : props.label}
  </button>
</div>
