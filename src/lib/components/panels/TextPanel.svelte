<script lang="ts">
  /**
   * Type layers (T): add text, list the layers, and style the selected one (Character,
   * Paragraph, Outline, Shadow, Glow, Background box). Drawing and editing on the canvas:
   * components/canvas/TextOverlay.svelte; the renderer: text/textLayers.ts.
   */
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  const panes = [
    ['character', 'Character'],
    ['paragraph', 'Paragraph'],
    ['effects', 'Effects'],
  ] as const;
  let pane = $state<(typeof panes)[number][0]>('character');
  import { onDestroy, onMount } from 'svelte';
  import { studio } from '../../studio.svelte';
  import {
    FONT_CHOICES,
    TEXT_STYLES,
    textLabel,
    type TextAlign,
    type TextBlend,
    type TextLayer,
  } from '../../text/textLayers';

  onMount(() => {
    if (studio.hasImage) studio.activeTool = 'text';
  });
  onDestroy(() => {
    if (studio.activeTool === 'text') studio.activeTool = 'select';
  });

  let t = $derived(studio.activeText);
  let fonts = $state(FONT_CHOICES.map((f) => ({ ...f })));
  let fontNote = $state('');

  const WEIGHTS: [number, string][] = [
    [100, 'Thin'],
    [300, 'Light'],
    [400, 'Regular'],
    [500, 'Medium'],
    [600, 'Semibold'],
    [700, 'Bold'],
    [800, 'Extra bold'],
    [900, 'Black'],
  ];
  const BLENDS: [TextBlend, string][] = [
    ['source-over', 'Normal'],
    ['multiply', 'Multiply'],
    ['screen', 'Screen'],
    ['overlay', 'Overlay'],
    ['soft-light', 'Soft light'],
    ['difference', 'Difference'],
  ];

  /** Live change (no undo step); `commit` adds the step when the slider is let go. */
  function set(patch: Partial<TextLayer>) {
    if (t) studio.updateTextLayer(t.id, patch);
  }
  function commit(label: string) {
    if (t) studio.pushSnapshot(label);
  }
  function setNow(patch: Partial<TextLayer>, label: string) {
    if (t) studio.updateTextLayer(t.id, patch, label);
  }
  function setPart<K extends 'stroke' | 'shadow' | 'glow' | 'box'>(
    key: K,
    patch: Partial<TextLayer[K]>,
    label?: string,
  ) {
    if (!t) return;
    studio.updateTextLayer(t.id, { [key]: { ...t[key], ...patch } } as Partial<TextLayer>, label);
  }
  const num = (e: Event) => +(e.currentTarget as HTMLInputElement).value;
  const str = (e: Event) => (e.currentTarget as HTMLInputElement | HTMLSelectElement).value;

  function addText(style?: Partial<TextLayer>) {
    // stack new text a little below the last one so they don't land on top of each other
    pane = 'character';
    const n = studio.textLayers.length;
    studio.addTextLayer(0.5, Math.min(0.85, 0.5 + (n % 4) * 0.1), style ?? {});
  }
  function applyStyle(patch: Partial<TextLayer>, label: string) {
    // on existing text keep the size you chose; the style changes the look only
    const { size: _s, ...look } = structuredClone(patch);
    if (t) studio.updateTextLayer(t.id, look, `Text style: ${label}`);
    else addText(structuredClone(patch));
  }

  /** Every font installed on this PC (Chromium's Local Font Access; asks once). */
  async function loadLocalFonts() {
    const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
    if (!q) {
      fontNote = 'This window cannot list installed fonts. Type a font name below instead.';
      return;
    }
    try {
      const list = await q();
      const known = new Set(fonts.map((f) => f.label.toLowerCase()));
      const fams = [...new Set(list.map((f) => f.family))]
        .filter((f) => !known.has(f.toLowerCase()))
        .sort((a, b) => a.localeCompare(b));
      fonts = [...fonts, ...fams.map((f) => ({ label: f, family: `"${f}", sans-serif` }))];
      fontNote = `${fams.length} more fonts from this PC`;
    } catch {
      fontNote = 'Font access was not allowed.';
    }
  }
  let customFont = $state('');
  function useCustomFont() {
    const f = customFont.trim().replace(/[";{}]/g, '');
    if (!f || !t) return;
    if (!fonts.some((x) => x.label === f)) fonts = [...fonts, { label: f, family: `"${f}", sans-serif` }];
    setNow({ font: `"${f}", sans-serif` }, 'Text font');
    customFont = '';
  }
  let fontValue = $derived(t ? (fonts.find((f) => f.family === t!.font)?.family ?? t.font) : '');
  let fontKnown = $derived(t ? fonts.some((f) => f.family === t!.font) : true);
</script>

<div
  class="tool-inspector flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 [&>*]:shrink-0"
  role="region"
  aria-label="Text"
>
  <div class="tool-heading mb-2">
    Text layers <span>{studio.textLayers.length}</span>
    <button type="button" class="add-text" disabled={!studio.hasImage} onclick={() => addText()}>+ Add text</button>
  </div>

  {#snippet styles()}
    <div class="grid grid-cols-3 gap-1">
      {#each TEXT_STYLES as s (s.id)}
        <button
          type="button"
          disabled={!studio.hasImage}
          onclick={() => applyStyle(s.patch, s.label)}
          class="preset"
          style="font-family: {s.patch.font}; font-weight: {s.patch.weight ?? 600}; font-style: {s.patch.italic
            ? 'italic'
            : 'normal'}; text-transform: {s.patch.caps ? 'uppercase' : 'none'}"
        >
          <span
            aria-hidden="true"
            style="-webkit-text-stroke:{s.patch.stroke?.on ? '1px currentColor' : '0'};-webkit-text-fill-color:{s.patch
              .stroke?.on
              ? 'transparent'
              : 'currentColor'}"
          >
            {s.patch.caps ? 'AA' : 'Aa'}
          </span><small>{s.label}</small>
        </button>
      {/each}
    </div>
  {/snippet}

  <!-- Layers -->
  {#if studio.textLayers.length}
    <div class="mb-2 max-h-36 overflow-y-auto border border-[#28282d]">
      {#each [...studio.textLayers].reverse() as layer (layer.id)}
        <div
          class="group flex items-center gap-1 border-b border-[#1d1d20] px-1.5 py-1 last:border-b-0 {layer.id ===
          studio.activeTextId
            ? 'bg-[#2680eb]/15'
            : ''}"
        >
          <button
            type="button"
            title={layer.visible ? 'Hide' : 'Show'}
            aria-label={layer.visible ? 'Hide text' : 'Show text'}
            onclick={() =>
              studio.updateTextLayer(layer.id, { visible: !layer.visible }, layer.visible ? 'Hide text' : 'Show text')}
            class="grid h-5 w-5 place-items-center rounded-none text-[#9a9aa0] hover:text-white cursor-pointer"
          >
            {#if layer.visible}
              <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
                <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" /><circle
                  cx="8"
                  cy="8"
                  r="2"
                />
              </svg>
            {:else}
              <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
                <path
                  d="M2 2l12 12M6.4 3.8A6.7 6.7 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M4 5.3A11 11 0 0 0 1.5 8S3.9 12.5 8 12.5c.8 0 1.6-.2 2.3-.5"
                />
              </svg>
            {/if}
          </button>
          <button
            type="button"
            onclick={() => (studio.activeTextId = layer.id)}
            ondblclick={() => {
              studio.activeTextId = layer.id;
              studio.editingTextId = layer.id;
            }}
            title="Click to select · double-click to type"
            class="min-w-0 flex-1 truncate text-left text-[11.5px] cursor-pointer {layer.visible
              ? 'text-[#e4e4e7]'
              : 'text-[#6a6a70]'}"
            style="font-family: {layer.font}"
          >
            <span class="mr-1 text-[10px] font-bold text-[#8a8a90]" style="font-family: ui-sans-serif">
              T
            </span>{textLabel(layer)}
          </button>
          <div
            class="flex items-center opacity-50 group-hover:opacity-100 focus-within:opacity-100 {layer.id ===
            studio.activeTextId
              ? 'opacity-100'
              : ''}"
          >
            <button
              type="button"
              title="Bring forward"
              aria-label="Bring forward"
              onclick={() => studio.reorderTextLayer(layer.id, 1)}
              class="px-1 text-[#9a9aa0] hover:text-white cursor-pointer"
            >
              &uarr;
            </button>
            <button
              type="button"
              title="Send backward"
              aria-label="Send backward"
              onclick={() => studio.reorderTextLayer(layer.id, -1)}
              class="px-1 text-[#9a9aa0] hover:text-white cursor-pointer"
            >
              &darr;
            </button>
            <button
              type="button"
              title="Duplicate"
              aria-label="Duplicate"
              onclick={() => studio.duplicateTextLayer(layer.id)}
              class="px-1 text-[#9a9aa0] hover:text-white cursor-pointer"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor">
                <path d="M5 5h9v9H5zM2 11V2h9" />
              </svg>
            </button>
            <button
              type="button"
              title="Delete"
              aria-label="Delete text"
              onclick={() => studio.removeTextLayer(layer.id)}
              class="px-1 text-[#9a9aa0] hover:text-red-300 cursor-pointer"
            >
              &times;
            </button>
          </div>
        </div>
      {/each}
    </div>
  {/if}

  {#if t}
    {@const tl = t}
    <!-- Content -->
    <textarea
      value={tl.text}
      oninput={(e) => set({ text: str(e) })}
      onchange={() => commit('Edit text')}
      rows="2"
      spellcheck="false"
      aria-label="Text content"
      class="mb-3 w-full resize-y rounded-none border border-[#2c2c30] bg-[#151517] px-2 py-1.5 text-[12px] text-[#ececec] outline-none focus:border-[#2680eb]"
    ></textarea>

    <PanelSwitch label="Text settings" options={panes} value={pane} choose={(v) => (pane = v)} />

    {#if pane === 'character'}
      <section class="my-3 space-y-2">
        <div class="flex gap-1">
          <select
            value={fontValue}
            onchange={(e) => setNow({ font: str(e) }, 'Text font')}
            aria-label="Font"
            class="field min-w-0 flex-1"
            style="font-family: {tl.font}"
          >
            {#if !fontKnown}<option value={tl.font}>{tl.font.split(',')[0].replace(/"/g, '')}</option>{/if}
            {#each fonts as f (f.label)}
              <option value={f.family} style="font-family: {f.family}">{f.label}</option>
            {/each}
          </select>
          <select
            value={tl.weight}
            onchange={(e) => setNow({ weight: +str(e) }, 'Text weight')}
            aria-label="Weight"
            class="field w-[96px]"
          >
            {#each WEIGHTS as [w, label] (w)}<option value={w}>{label}</option>{/each}
          </select>
        </div>
        <details>
          <summary>More fonts</summary>
          <div class="flex items-center gap-1">
            <button
              type="button"
              onclick={loadLocalFonts}
              class="text-[10.5px] text-[#8ab4ff] hover:underline cursor-pointer"
            >
              Fonts on this PC…
            </button>
            <span class="truncate text-[10px] text-[#7a7a80]">{fontNote}</span>
          </div>
          <form
            class="flex gap-1"
            onsubmit={(e) => {
              e.preventDefault();
              useCustomFont();
            }}
          >
            <input
              bind:value={customFont}
              placeholder="Font name"
              aria-label="Font name"
              class="field min-w-0 flex-1"
            />
            <button
              type="submit"
              class="rounded-none border border-[#2c2c30] px-2 text-[11px] text-[#cfcfd4] hover:text-white cursor-pointer"
            >
              Use
            </button>
          </form>
        </details>
        <div class="flex gap-1">
          {#each [['italic', 'I', 'Italic', 'italic'], ['caps', 'TT', 'All caps', ''], ['underline', 'U', 'Underline', '']] as const as [key, glyph, label, st] (key)}
            <button
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={tl[key]}
              onclick={() => setNow({ [key]: !tl[key] } as Partial<TextLayer>, label)}
              class="h-7 w-9 rounded-none border text-[12px] cursor-pointer {tl[key]
                ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
                : 'border-[#2c2c30] text-[#cfcfd4] hover:text-white'}"
              style="font-style: {st || 'normal'}; text-decoration: {key === 'underline'
                ? 'underline'
                : 'none'}; font-weight: 700"
            >
              {glyph}
            </button>
          {/each}
          <span class="mx-1 w-px bg-[#2a2a2f]"></span>
          <input
            type="color"
            value={tl.color}
            oninput={(e) => set({ color: str(e) })}
            onchange={() => commit('Text colour')}
            aria-label="Text colour"
            title="Text colour"
            class="h-7 w-9 cursor-pointer rounded-none border border-[#2c2c30] bg-transparent"
          />
        </div>
        <label class="slider">
          <span>Size <b>{(tl.size * 100).toFixed(1)}%</b></span>
          <input
            type="range"
            min="0.5"
            max="40"
            step="0.1"
            value={tl.size * 100}
            oninput={(e) => set({ size: num(e) / 100 })}
            onchange={() => commit('Text size')}
            class="studio-range w-full"
          />
        </label>
        <label class="slider">
          <span>Letter spacing <b>{tl.tracking}</b></span>
          <input
            type="range"
            min="-200"
            max="800"
            step="5"
            value={tl.tracking}
            oninput={(e) => set({ tracking: num(e) })}
            onchange={() => commit('Letter spacing')}
            class="studio-range w-full"
          />
        </label>
        <label class="slider">
          <span>Line height <b>{tl.lineHeight.toFixed(2)}</b></span>
          <input
            type="range"
            min="0.7"
            max="2.5"
            step="0.01"
            value={tl.lineHeight}
            oninput={(e) => set({ lineHeight: num(e) })}
            onchange={() => commit('Line height')}
            class="studio-range w-full"
          />
        </label>
      </section>
    {:else if pane === 'paragraph'}
      <section class="my-3 space-y-2">
        <div class="flex gap-1">
          {#each [['left', 'M2 3h12M2 6.5h8M2 10h12M2 13.5h8'], ['center', 'M2 3h12M4 6.5h8M2 10h12M4 13.5h8'], ['right', 'M2 3h12M6 6.5h8M2 10h12M6 13.5h8']] as const as [a, d] (a)}
            <button
              type="button"
              title="Align {a}"
              aria-label="Align {a}"
              aria-pressed={tl.align === a}
              onclick={() => setNow({ align: a as TextAlign }, 'Text alignment')}
              class="grid h-7 w-9 place-items-center rounded-none border cursor-pointer {tl.align === a
                ? 'border-[#2680eb] bg-[#2680eb]/20 text-white'
                : 'border-[#2c2c30] text-[#cfcfd4] hover:text-white'}"
            >
              <svg
                class="h-3.5 w-3.5"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
              >
                <path {d} />
              </svg>
            </button>
          {/each}
          <span class="mx-1 w-px bg-[#2a2a2f]"></span>
          <button
            type="button"
            title="Centre on the photo horizontally"
            onclick={() => setNow({ x: 0.5 }, 'Centre text')}
            class="rounded-none border border-[#2c2c30] px-2 text-[11px] text-[#cfcfd4] hover:text-white cursor-pointer"
          >
            &harr; Centre
          </button>
          <button
            type="button"
            title="Centre on the photo vertically"
            onclick={() => setNow({ y: 0.5 }, 'Centre text')}
            class="rounded-none border border-[#2c2c30] px-2 text-[11px] text-[#cfcfd4] hover:text-white cursor-pointer"
          >
            &varr;
          </button>
        </div>
        <label class="slider">
          <span>Box width <b>{tl.width > 0 ? `${Math.round(tl.width * 100)}%` : 'Off'}</b></span>
          <input
            type="range"
            min="0"
            max="100"
            step="1"
            value={tl.width * 100}
            oninput={(e) => set({ width: num(e) / 100 })}
            onchange={() => commit('Text box width')}
            class="studio-range w-full"
          />
        </label>
        <label class="slider">
          <span>Rotate <b>{tl.rotation.toFixed(1)}°</b></span>
          <input
            type="range"
            min="-180"
            max="180"
            step="0.5"
            value={tl.rotation}
            oninput={(e) => set({ rotation: num(e) })}
            onchange={() => commit('Rotate text')}
            class="studio-range w-full"
          />
        </label>
        <div class="flex gap-1">
          <label class="slider flex-1">
            <span>Opacity <b>{tl.opacity}</b></span>
            <input
              type="range"
              min="0"
              max="100"
              value={tl.opacity}
              oninput={(e) => set({ opacity: num(e) })}
              onchange={() => commit('Text opacity')}
              class="studio-range w-full"
            />
          </label>
          <select
            value={tl.blend}
            onchange={(e) => setNow({ blend: str(e) as TextBlend }, 'Text blend mode')}
            aria-label="Blend mode"
            class="field w-[96px] self-end"
          >
            {#each BLENDS as [b, label] (b)}<option value={b}>{label}</option>{/each}
          </select>
        </div>
      </section>
    {:else}
      {#snippet toggle(key: 'stroke' | 'shadow' | 'glow' | 'box', label: string, color: string)}
        <div class="flex items-center gap-2">
          <label class="flex flex-1 items-center gap-1.5 text-[11.5px] font-semibold text-[#dcdcdc] cursor-pointer">
            <input
              type="checkbox"
              checked={tl[key].on}
              onchange={() => setPart(key, { on: !tl[key].on }, `${label} ${tl[key].on ? 'off' : 'on'}`)}
            />
            {label}
          </label>
          <input
            type="color"
            value={color}
            oninput={(e) => setPart(key, { color: str(e) })}
            onchange={() => commit(`${label} colour`)}
            aria-label="{label} colour"
            class="h-6 w-8 cursor-pointer rounded-none border border-[#2c2c30] bg-transparent"
          />
        </div>
      {/snippet}

      <section class="my-3 space-y-2">
        {@render toggle('stroke', 'Outline', tl.stroke.color)}
        {#if tl.stroke.on}
          <label class="slider">
            <span>Width <b>{Math.round(tl.stroke.width * 100)}</b></span>
            <input
              type="range"
              min="1"
              max="30"
              value={tl.stroke.width * 100}
              oninput={(e) => setPart('stroke', { width: num(e) / 100 })}
              onchange={() => commit('Outline width')}
              class="studio-range w-full"
            />
          </label>
        {/if}

        {@render toggle('shadow', 'Drop shadow', tl.shadow.color)}
        {#if tl.shadow.on}
          <div class="grid grid-cols-2 gap-x-2 gap-y-1.5">
            <label class="slider">
              <span>Opacity <b>{tl.shadow.opacity}</b></span>
              <input
                type="range"
                min="0"
                max="100"
                value={tl.shadow.opacity}
                oninput={(e) => setPart('shadow', { opacity: num(e) })}
                onchange={() => commit('Shadow opacity')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Blur <b>{Math.round(tl.shadow.blur * 100)}</b></span>
              <input
                type="range"
                min="0"
                max="100"
                value={tl.shadow.blur * 100}
                oninput={(e) => setPart('shadow', { blur: num(e) / 100 })}
                onchange={() => commit('Shadow blur')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Distance <b>{Math.round(tl.shadow.distance * 100)}</b></span>
              <input
                type="range"
                min="0"
                max="50"
                value={tl.shadow.distance * 100}
                oninput={(e) => setPart('shadow', { distance: num(e) / 100 })}
                onchange={() => commit('Shadow distance')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Angle <b>{tl.shadow.angle}°</b></span>
              <input
                type="range"
                min="-180"
                max="180"
                value={tl.shadow.angle}
                oninput={(e) => setPart('shadow', { angle: num(e) })}
                onchange={() => commit('Shadow angle')}
                class="studio-range w-full"
              />
            </label>
          </div>
        {/if}

        {@render toggle('glow', 'Outer glow', tl.glow.color)}
        {#if tl.glow.on}
          <div class="grid grid-cols-2 gap-x-2">
            <label class="slider">
              <span>Opacity <b>{tl.glow.opacity}</b></span>
              <input
                type="range"
                min="0"
                max="100"
                value={tl.glow.opacity}
                oninput={(e) => setPart('glow', { opacity: num(e) })}
                onchange={() => commit('Glow opacity')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Size <b>{Math.round(tl.glow.size * 100)}</b></span>
              <input
                type="range"
                min="2"
                max="100"
                value={tl.glow.size * 100}
                oninput={(e) => setPart('glow', { size: num(e) / 100 })}
                onchange={() => commit('Glow size')}
                class="studio-range w-full"
              />
            </label>
          </div>
        {/if}

        {@render toggle('box', 'Background box', tl.box.color)}
        {#if tl.box.on}
          <div class="grid grid-cols-3 gap-x-2">
            <label class="slider">
              <span>Opacity <b>{tl.box.opacity}</b></span>
              <input
                type="range"
                min="0"
                max="100"
                value={tl.box.opacity}
                oninput={(e) => setPart('box', { opacity: num(e) })}
                onchange={() => commit('Box opacity')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Padding <b>{Math.round(tl.box.pad * 100)}</b></span>
              <input
                type="range"
                min="0"
                max="150"
                value={tl.box.pad * 100}
                oninput={(e) => setPart('box', { pad: num(e) / 100 })}
                onchange={() => commit('Box padding')}
                class="studio-range w-full"
              />
            </label>
            <label class="slider">
              <span>Round <b>{Math.round(tl.box.radius * 100)}</b></span>
              <input
                type="range"
                min="0"
                max="100"
                value={tl.box.radius * 100}
                oninput={(e) => setPart('box', { radius: num(e) / 100 })}
                onchange={() => commit('Box roundness')}
                class="studio-range w-full"
              />
            </label>
          </div>
        {/if}
      </section>
    {/if}
    <details class="styles"><summary>Text styles</summary>{@render styles()}</details>
  {:else}
    <h3 class="tool-heading mb-2 mt-2">Text styles</h3>
    {@render styles()}
  {/if}
</div>

<style>
  .add-text {
    padding: 4px 10px;
    background: #1a304a;
    border: 1px solid #285685;
    font-size: 11px;
    letter-spacing: 0;
    text-transform: none;
    color: #deeeff;
    cursor: pointer;
  }
  .add-text:hover {
    background: #234875;
  }
  .add-text:disabled,
  .preset:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .preset {
    display: grid;
    place-items: center;
    gap: 3px;
    padding: 8px 0;
    background: #121215;
    border: 1px solid #2c2c30;
    color: #dedee6;
    cursor: pointer;
  }
  .preset:hover:not(:disabled) {
    background: #1a304a;
    border-color: #376396;
  }
  .preset span {
    font-size: 23px;
    line-height: 28px;
    transition: transform 0.18s;
  }
  .preset:hover span {
    transform: scale(1.07);
  }
  .preset small {
    font: 10.5px system-ui;
    color: #b5b5bf;
    text-transform: none;
  }
  summary {
    color: #a7bacf;
    cursor: pointer;
    font-size: 11px;
  }
  summary:hover {
    color: white;
  }
  details[open] summary {
    margin-bottom: 6px;
  }
  .styles {
    border-top: 1px solid #28282d;
    padding-top: 10px;
  }
  .field {
    height: 28px;
    border-radius: 0;
    border: 1px solid #2c2c30;
    background: #151517;
    padding: 0 6px;
    font-size: 11.5px;
    color: #ececec;
    outline: none;
  }
  .field:focus {
    border-color: #2680eb;
  }
</style>
