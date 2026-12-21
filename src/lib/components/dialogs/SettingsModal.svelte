<script lang="ts">
  import { windowGrip } from '../windowGrip';
  import { untrack } from 'svelte';
  import { studio } from '../../studio.svelte';
  import { tools, keys, assignKey, resolveKey, shortcutLetter } from '../../shortcuts';
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  import { canRememberKeys } from '../../ai/keyStore';
  import KeyField from './KeyField.svelte';
  import { PROVIDERS } from '../../ai/providers';
  const tabs = [
    ['AI', 'AI'],
    ['Shortcuts', 'Shortcuts'],
  ] as const;
  let capture = $state(''),
    feedback = $state(''),
    pending = $state('');
  function cancelCapture() {
    capture = '';
    feedback = '';
    pending = '';
  }
  function record(e: KeyboardEvent, id: string) {
    if (capture !== id || e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') {
      cancelCapture();
      return;
    }
    const key = shortcutLetter(e);
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !keys.includes(key)) {
      pending = '';
      feedback = 'Unavailable key. Try another letter.';
      return;
    }
    const other = resolveKey(key, d.shortcuts);
    if (other && other !== id && pending !== key) {
      pending = key;
      feedback = 'Used by ' + tools[other] + '. Press ' + key.toUpperCase() + ' again to swap.';
      return;
    }
    d.shortcuts = assignKey(d.shortcuts, id, key);
    cancelCapture();
  }
  const visionProviders = PROVIDERS.filter((p) => p.url).map((p) => ({ name: p.name, url: p.url!, model: p.model! }));
  const imageProviders = PROVIDERS.filter((p) => p.url && p.imageModel).map((p) => ({
    name: p.name,
    url: p.url!,
    model: p.imageModel!,
  }));
  let mainChoice = $state('gemini'),
    imageChoice = $state('gemini');
  function preset(list: typeof visionProviders, url: string) {
    return list.find((p) => p.url === url.trim().replace(/\/+$/, ''))?.name ?? 'custom';
  }
  function chooseMain(name: string) {
    mainChoice = name;
    d.mainEngine = name === 'gemini' ? 'gemini' : 'compatible';
    if (name === 'gemini') return;
    const provider = visionProviders.find((p) => p.name === name);
    if (
      preset(visionProviders, d.llmBaseUrl) === name &&
      (provider || !d.llmBaseUrl.includes('generativelanguage.googleapis.com'))
    )
      return;
    d.llmKey = '';
    d.llmBaseUrl = provider?.url ?? '';
    d.llmModel = provider?.model ?? '';
  }
  function chooseImage(name: string) {
    imageChoice = name;
    d.imageKey = '';
    d.imageEngine = name === 'gemini' || name === 'ideogram' || name === 'off' ? name : 'compatible';
    if (d.imageEngine !== 'compatible' || preset(imageProviders, d.imageBaseUrl) === name) return;
    const provider = imageProviders.find((p) => p.name === name);
    d.imageBaseUrl = provider?.url ?? '';
    d.imageModel = provider?.model ?? '';
  }
  let tab = $state<(typeof tabs)[number][0]>('AI');
  let dialog: HTMLDialogElement;
  let d = $state($state.snapshot(studio.settings));
  let compare = $state(false);
  let pressure = $state(studio.penPressure);
  let error = $state('');
  $effect(() => {
    if (studio.settingsOpen)
      untrack(() => {
        d = $state.snapshot(studio.settings);
        mainChoice = d.mainEngine === 'gemini' ? 'gemini' : preset(visionProviders, d.llmBaseUrl);
        imageChoice = d.imageEngine === 'compatible' ? preset(imageProviders, d.imageBaseUrl) : d.imageEngine;
        pressure = studio.penPressure;
        compare = studio.maskDiagnostics;
        cancelCapture();
        error = '';
        dialog.showModal();
      });
    else dialog?.close();
  });
  function valid(url: string) {
    try {
      const u = new URL(url);
      return (
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        (u.protocol === 'https:' ||
          (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))
      );
    } catch {
      return false;
    }
  }
  function save() {
    if (
      (d.mainEngine === 'compatible' && (!valid(d.llmBaseUrl) || !d.llmModel.trim())) ||
      (d.imageEngine === 'compatible' && (!valid(d.imageBaseUrl) || !d.imageModel.trim()))
    ) {
      tab = 'AI';
      error = 'Enter a model ID and HTTPS API base URL. HTTP is allowed on localhost.';
      return;
    }
    studio.settings = $state.snapshot(d);
    studio.setPenPressure(pressure);
    studio.maskDiagnostics = compare;
    if (!compare) studio.maskPreviews = [];
    studio.saveSettings();
    studio.settingsOpen = false;
  }
</script>

<dialog
  class="studio-dialog"
  bind:this={dialog}
  aria-label="Preferences"
  oncancel={() => (studio.settingsOpen = false)}
>
  <header use:windowGrip>
    <h2>Preferences</h2>
    <button aria-label="Close" onclick={() => (studio.settingsOpen = false)}>&times;</button>
  </header>
  <nav>
    <PanelSwitch
      label="Preferences"
      options={tabs}
      value={tab}
      choose={(v) => {
        cancelCapture();
        tab = v;
      }}
    />
  </nav>
  <main>
    {#if tab === 'AI'}
      <section>
        <h3>Main AI</h3>
        <label>
          Provider<select value={mainChoice} onchange={(e) => chooseMain(e.currentTarget.value)}>
            <option value="gemini">Google Gemini</option>
            {#each visionProviders as p}<option value={p.name}>{p.name}</option>{/each}
            <option value="custom">Custom (OpenAI compatible)</option>
          </select>
        </label>
        {#if d.mainEngine === 'gemini'}
          <label>Vision model<input bind:value={d.geminiVisionModel} /></label>
          <KeyField
            label="Gemini API key"
            name="geminiKey"
            bind:value={d.geminiKey}
            windowName="GEMINI_API_KEY"
            remember={d.rememberKeys}
          />
        {:else}
          {#if mainChoice === 'custom'}<label>
              API base URL<input bind:value={d.llmBaseUrl} oninput={() => (d.llmKey = '')} />
            </label>{/if}
          <label>Vision model<input bind:value={d.llmModel} /></label>
          <KeyField
            label="Main API key"
            name="llmKey"
            bind:value={d.llmKey}
            windowName="LLM_API_KEY"
            remember={d.rememberKeys}
          />
        {/if}
      </section>
      <section>
        <h3>Image model</h3>
        <label>
          Provider<select value={imageChoice} onchange={(e) => chooseImage(e.currentTarget.value)}>
            <option value="gemini">Google Gemini</option>
            {#each imageProviders as p}<option value={p.name}>{p.name}</option>{/each}
            <option value="ideogram">Ideogram (desktop)</option>
            <option value="custom">Custom (OpenAI compatible)</option>
            <option value="off">Off: no picture-making</option>
          </select>
        </label>
        {#if d.imageEngine === 'off'}
          <p class="note">
            Nothing is charged for an image model. Removing things uses the offline fill, and adding new things, Magic
            Grab's repainting and turning objects are not available.
          </p>
        {:else if d.imageEngine === 'gemini'}
          <label>Image model<input bind:value={d.geminiImageModel} /></label>
          {#if d.mainEngine === 'gemini'}
            <label class="check"><input type="checkbox" bind:checked={d.reuseGemini} />Use main key</label>
          {/if}
          {#if !d.reuseGemini}
            <KeyField label="Image API key" name="imageKey" bind:value={d.imageKey} remember={d.rememberKeys} />
          {:else if d.mainEngine !== 'gemini'}
            <KeyField
              label="Gemini API key"
              name="geminiKey"
              bind:value={d.geminiKey}
              windowName="GEMINI_API_KEY"
              remember={d.rememberKeys}
            />
          {/if}
        {:else if d.imageEngine === 'compatible'}
          {#if imageChoice === 'custom'}<label>
              API base URL<input bind:value={d.imageBaseUrl} oninput={() => (d.imageKey = '')} />
            </label>{/if}
          <label>Image model<input bind:value={d.imageModel} /></label>
          <KeyField label="Image API key" name="imageKey" bind:value={d.imageKey} remember={d.rememberKeys} />
        {:else}
          <label>
            Image model<select bind:value={d.ideogramModel}>
              <option>ideogram-3</option><option>ideogram-4</option>
            </select>
          </label>
          <KeyField
            label="Ideogram key"
            name="ideogramKey"
            bind:value={d.ideogramKey}
            windowName="IDEOGRAM_API_KEY"
            remember={d.rememberKeys}
          />
        {/if}
      </section>
      {#if studio.envHasGemini || studio.envHasLlm || studio.envHasIdeogram}
        <section>
          <label class="check" title="Keys saved as Windows environment variables, outside Vibegraph">
            <input type="checkbox" bind:checked={d.useWindowKeys} />Also use the key set in Windows ({[
              studio.envHasGemini && 'GEMINI_API_KEY',
              studio.envHasLlm && 'LLM_API_KEY',
              studio.envHasIdeogram && 'IDEOGRAM_API_KEY',
            ]
              .filter(Boolean)
              .join(', ')})
          </label>
        </section>
      {/if}
      <section>
        <label class="check" title="Sends a crop for review. Difficult cutouts can use one extra paid image request.">
          <input type="checkbox" bind:checked={d.reviewPanelMasks} />Review masks with AI (sends crop)
        </label>
        <label class="check"><input type="checkbox" bind:checked={compare} />Compare next AI masks</label>
        {#if compare && studio.maskPreviews.length}
          <div class="grid grid-cols-2 gap-2">
            {#each studio.maskPreviews as view}<figure>
                <img src={view.url} alt={view.label} />
                <figcaption>{view.label}</figcaption>
              </figure>{/each}
          </div>
        {/if}
      </section>
    {:else if tab === 'Shortcuts'}
      <section>
        <h3>
          Tool shortcuts <button
            class="reset"
            onclick={() => {
              d.shortcuts = {};
              cancelCapture();
            }}
          >
            Reset all
          </button>
        </h3>
        <div class="bindings">
          {#each Object.entries(tools) as [id, name]}
            <button
              class="binding"
              class:recording={capture === id}
              class:changed={d.shortcuts[id] && d.shortcuts[id] !== id}
              onclick={() => {
                cancelCapture();
                capture = id;
              }}
              onkeydown={(e) => record(e, id)}
              onblur={() => {
                if (capture === id) cancelCapture();
              }}
            >
              {name}<kbd>{capture === id ? 'Press key' : (d.shortcuts[id] ?? id).toUpperCase()}</kbd>
            </button>
          {/each}
        </div>
        {#if feedback}<p role="status">{feedback}</p>{/if}
      </section>
      <section>
        <label>
          Pen pressure<select bind:value={pressure}>
            <option value="both">Size and opacity</option><option value="size">Size</option><option value="opacity">
              Opacity
            </option><option value="off">Off</option>
          </select>
        </label>
      </section>
    {/if}
  </main>
  {#if error}<p role="alert">{error}</p>{/if}
  <footer>
    {#if tab === 'AI'}
      {#if canRememberKeys()}<label class="check" title="Encrypted by Windows, for your account only">
          <input type="checkbox" bind:checked={d.rememberKeys} />Remember keys on this PC
        </label>
      {:else}<span>Keys kept for this session</span>{/if}
    {/if}
    <button onclick={() => (studio.settingsOpen = false)}>Cancel</button>
    <button class="primary" onclick={save}>Save</button>
  </footer>
</dialog>

<style>
  dialog {
    margin: auto;
    width: min(516px, 95vw);
    padding: 0;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
    height: min(550px, 91vh);
  }
  dialog::backdrop {
    background: transparent;
  }
  nav {
    padding: 8px 12px;
    border-bottom: 1px solid #28282d;
  }
  main {
    flex: 1;
    overflow: auto;
  }
  section {
    padding: 12px 14px;
    border-bottom: 1px solid #28282d;
  }
  h3 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.055em;
    text-transform: uppercase;
    color: #dedee6;
    margin-bottom: 9px;
  }
  label:not(.check) {
    display: grid;
    grid-template-columns: 30% 1fr;
    align-items: center;
    gap: 8px;
    margin: 6px 0;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 8px 0;
  }
  input:not([type='checkbox']),
  select {
    min-width: 0;
    width: 100%;
    height: 27px;
    padding: 3px 7px;
    background: #101012;
    border: 1px solid #2c2c32;
    color: #eeeef1;
    color-scheme: dark;
    transition: border-color 0.15s;
  }
  input:hover,
  select:hover {
    border-color: #484850;
  }
  input:focus,
  select:focus {
    outline: 1px solid #2680eb;
    outline-offset: -1px;
  }
  .bindings {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 16px;
  }
  .binding {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 2px;
    padding: 5px 4px;
    cursor: pointer;
    border-bottom: 1px solid #242429;
    transition: background 0.16s;
  }
  .binding:hover {
    background: #1c1c21;
    color: white;
  }
  kbd {
    font: 11px monospace;
    min-width: 28px;
    padding: 3px 5px;
    background: #101012;
    border: 1px solid #343438;
    color: #f0f0f5;
    transition:
      background 0.15s,
      border-color 0.15s;
  }
  .changed kbd,
  .reset {
    color: #91c5ff;
  }
  .recording kbd {
    background: #1a304a;
    border-color: #2680eb;
  }
  .reset {
    cursor: pointer;
    font-weight: 400;
    text-transform: none;
    letter-spacing: 0;
  }
  .reset:hover {
    color: white;
  }
  p {
    margin: 8px 12px;
    color: #a6cfff;
  }
  .note {
    margin: 6px 0;
    font-size: 11px;
    line-height: 1.5;
    color: #9999a4;
  }
  [role='alert'] {
    color: #ffaba6;
  }
  footer span {
    margin-right: auto;
    color: #9999a4;
  }
  @media (max-width: 440px) {
    .bindings {
      grid-template-columns: 1fr;
    }
  }
</style>
