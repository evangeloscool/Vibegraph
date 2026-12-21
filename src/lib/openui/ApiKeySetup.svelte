<script module lang="ts">
  import { z } from 'zod/v4';
  export const schema = z.object({ title: z.string(), note: z.string().optional() });
</script>

<script lang="ts">
  /** Adding an AI key: the user picks the provider, any of them, and pastes its key. */
  import type { ComponentRenderProps } from '@openuidev/svelte-lang';
  import { studio } from '../studio.svelte';
  import { canRememberKeys, openKeyPage } from '../ai/keyStore';
  import { PROVIDERS, checkKey, useProvider } from '../ai/providers';

  let { props }: ComponentRenderProps<typeof schema> = $props();
  const id = $props.id();
  let providerId = $state('');
  let key = $state('');
  let checking = $state(false);
  let error = $state('');
  /** Also use the provider's image model. It costs more per use, so it is the user's choice. */
  let pictures = $state(true);
  let remember = $state(studio.settings.rememberKeys);
  let provider = $derived(PROVIDERS.find((p) => p.id === providerId) ?? null);

  async function save(e: SubmitEvent) {
    e.preventDefault();
    const value = key.trim();
    if (!provider || !value || checking) return;
    checking = true;
    error = '';
    const answer = await checkKey(provider, value);
    checking = false;
    if (answer === 'refused') {
      error = `${provider.name} refused this key. Copy the whole key and try again.`;
      return;
    }
    key = '';
    studio.settings.rememberKeys = remember;
    useProvider(provider, value, pictures && !!provider.imageModel);
    studio.showToast(
      answer === 'ok'
        ? `Key works. AI is on, with ${provider.name}.`
        : `Key added. It could not be checked because ${provider.name} did not answer.`,
      answer === 'ok' ? 'success' : 'info',
      3500,
    );
    // Carry on with what the key was needed for
    const turn = studio.aiTurns.find((t) => t.id === studio.aiTurnId);
    if (studio.hasImage && turn?.kind === 'ask') void studio.runDirectEdit?.(turn.label);
    else void studio.selectObjectAndStreamUI?.(studio.selectedObjectId);
  }
</script>

{#if !studio.hasLlmConfigured}
  <form onsubmit={save} class="space-y-2 py-3">
    <div class="space-y-1">
      <label for="{id}-provider" class="block text-[12px] font-medium text-[#ececf2]">{props.title}</label>
      {#if props.note}<p class="text-[11px] leading-relaxed text-[#9494a2]">{props.note}</p>{/if}
    </div>
    <select
      id="{id}-provider"
      bind:value={providerId}
      onchange={() => (error = '')}
      class="w-full rounded-none border border-[#2c2c36] bg-[#101013] px-2 py-1.5 text-[12px] text-[#ececf2] focus:outline-none focus:border-[#2680eb] cursor-pointer"
    >
      <option value="" disabled>Choose your AI provider</option>
      {#each PROVIDERS as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
    </select>
    {#if provider}
      <div class="flex gap-1.5">
        <input
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-label="{provider.name} key"
          placeholder="Paste your {provider.name} key"
          bind:value={key}
          oninput={() => (error = '')}
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-error` : undefined}
          class="min-w-0 flex-1 rounded-none border bg-[#101013] px-2 py-1.5 text-[12px] text-[#ececf2] placeholder:text-[#7c7c8a] focus:outline-none focus:border-[#2680eb] {error
            ? 'border-[#e0566a]'
            : 'border-[#2c2c36]'}"
        />
        <button
          type="submit"
          disabled={!key.trim() || checking}
          class="shrink-0 rounded-none bg-[#2680eb] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#3b8ff5] disabled:bg-[#25252d] disabled:text-[#8a8a96] cursor-pointer disabled:cursor-default"
        >
          {checking ? 'Checking…' : 'Add key'}
        </button>
      </div>
      {#if error}<p id="{id}-error" role="alert" class="text-[11px] text-[#ff9aa8]">{error}</p>{/if}
      {#if provider.imageModel}
        <label class="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#c6c6d0] cursor-pointer">
          <input type="checkbox" bind:checked={pictures} class="mt-[3px]" />
          <span>
            Also make pictures: remove and add things, Magic Grab. Uses {provider.name}'s image model, which costs more
            per use.
          </span>
        </label>
      {/if}
      {#if !provider.imageModel}
        <p class="text-[11px] leading-relaxed text-[#9494a2]">
          {provider.name} can't make pictures. Removing and adding things needs one that can, such as Gemini or OpenAI.
        </p>
      {/if}
    {/if}
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
      {#if provider?.keyPage}
        <button
          type="button"
          onclick={() => openKeyPage(provider!.keyPage!)}
          class="text-[#7ab8ff] hover:text-white cursor-pointer"
        >
          Get a key from {provider.name}
        </button>
      {/if}
      <button
        type="button"
        onclick={() => (studio.settingsOpen = true)}
        class="text-[#9494a2] hover:text-white cursor-pointer"
      >
        Another provider or settings
      </button>
      {#if canRememberKeys()}
        <label
          class="ml-auto flex items-center gap-1.5 text-[#9494a2] cursor-pointer"
          title="Encrypted by Windows, for your account only"
        >
          <input type="checkbox" bind:checked={remember} />Remember on this PC
        </label>
      {/if}
    </div>
  </form>
{/if}
