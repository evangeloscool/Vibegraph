<script lang="ts">
  /** One AI key: hidden while typed, where it is kept, and a button to delete it at once. */
  import { canRememberKeys } from '../../ai/keyStore';
  import { studio, type ApiSettings } from '../../studio.svelte';

  type KeyName = 'geminiKey' | 'imageKey' | 'ideogramKey' | 'llmKey';
  let {
    label,
    name,
    value = $bindable(),
    windowName,
    remember,
  }: {
    label: string;
    name: KeyName;
    value: string;
    /** The Windows setting that can hold this key instead, such as GEMINI_API_KEY. */
    windowName?: string;
    remember: boolean;
  } = $props();

  let saved = $derived(!!studio.settings[name].trim());
  let fromWindows = $derived(!value.trim() && !!windowName && studio.windowKeyFor(name));
  let status = $derived(
    value.trim()
      ? saved && value.trim() === studio.settings[name].trim()
        ? remember && canRememberKeys()
          ? 'Saved on this PC, encrypted for your Windows account'
          : 'Kept until you close the app'
        : 'Not saved yet'
      : fromWindows
        ? `Using ${windowName} from Windows`
        : '',
  );

  function remove() {
    value = '';
    studio.settings = { ...studio.settings, [name]: '' } as ApiSettings;
    studio.saveSettings();
    studio.showToast('Key removed from Vibegraph', 'success', 2600);
  }
</script>

<label>
  {label}<input type="password" autocomplete="off" spellcheck="false" bind:value placeholder="Paste key" />
</label>
{#if status || saved}
  <div class="keyline">
    <span>{status}</span>
    {#if saved || value.trim()}<button type="button" onclick={remove}>Remove key</button>{/if}
  </div>
{/if}

<style>
  label {
    display: grid;
    grid-template-columns: 30% 1fr;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
  }
  input {
    min-width: 0;
    width: 100%;
    height: 27px;
    padding: 3px 7px;
    background: #101012;
    border: 1px solid #2c2c32;
    color: #eeeef1;
    color-scheme: dark;
  }
  input:hover {
    border-color: #484850;
  }
  input:focus {
    outline: 1px solid #2680eb;
    outline-offset: -1px;
  }
  .keyline {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin: -2px 0 8px calc(30% + 8px);
    font-size: 11px;
    color: #9999a4;
  }
  .keyline button {
    flex-shrink: 0;
    color: #ff9aa8;
    cursor: pointer;
  }
  .keyline button:hover {
    color: white;
  }
</style>
