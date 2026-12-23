<script lang="ts">
  import { tour } from '../../tour/tour.svelte';
  import VibeMark from '../controls/VibeMark.svelte';
  import { MAX_ZOOM } from '../../render/sharpSize';
  import { studio } from '../../studio.svelte';
  import { saveProjectToDisk, closeActiveDocument } from '../../io/projectFile';
  import { saveAsPsd } from '../../io/psd';
  import { canFilter, convertToSmartObject, mergeSelectedLayers, rasterizeLayer } from '../../layers/smartObjects';
  const layer = $derived(studio.activeLayer);
  const siblings = $derived(studio.layers.filter((l) => (l.groupId ?? null) === (layer?.groupId ?? null)));
  const index = $derived(siblings.findIndex((l) => l.id === layer?.id));
  const group = $derived(layer?.kind === 'group' ? layer.id : layer?.groupId);
  import { closeDocument, copySettings, filmstrip, pasteSettings } from '../../batch/filmstrip.svelte';
  import { openMerge } from '../../merge/mergePhotos.svelte';
  import { selectAll, deselect } from '../../selection/classicSelect';
  import { openColorRange } from '../../selection/colorRange.svelte';
  import { actions } from '../../actions/actions.svelte';
  import { samplers } from '../../canvas/samplers.svelte';
  import { sizeDialog } from '../../canvas/sizeDialog.svelte';
  import { startPuppet } from '../../layers/puppet.svelte';

  let { onOpenFile, onResetWorkspace }: { onResetWorkspace: () => void; onOpenFile: () => void } = $props();

  type SubmenuId = 'file' | 'edit' | 'image' | 'select' | 'view' | 'window' | 'layer';

  /** Which top-bar menu dropdown is open on desktop (md+). */
  let openMenu = $state<SubmenuId | null>(null);
  /** Whether the compact hamburger menu is open on narrow screens (< md). */
  let mobileOpen = $state(false);
  let mobileSub = $state<SubmenuId | null>(null);
  let rootEl = $state<HTMLDivElement | null>(null);

  function close() {
    openMenu = null;
    mobileOpen = false;
    mobileSub = null;
  }

  function run(fn: () => unknown) {
    close();
    void fn();
  }

  function onWindowDown(e: PointerEvent) {
    if ((openMenu || mobileOpen) && rootEl && !rootEl.contains(e.target as Node)) close();
  }

  function onWindowKey(e: KeyboardEvent) {
    if ((openMenu || mobileOpen) && e.key === 'Escape') close();
  }

  const categories: { id: SubmenuId; label: string; show?: boolean }[] = $derived([
    { id: 'file', label: 'File' },
    { id: 'edit', label: 'Edit' },
    { id: 'image', label: 'Image' },
    { id: 'layer', label: 'Layer' },
    { id: 'select', label: 'Select' },
    { id: 'view', label: 'View' },
    { id: 'window', label: 'Window' },
  ]);
</script>

<svelte:window onpointerdown={onWindowDown} onkeydown={onWindowKey} />

{#snippet submenuItems(id: SubmenuId)}
  {#if id === 'file'}
    <button type="button" role="menuitem" onclick={() => run(() => (filmstrip.newOpen = true))} class="menu-item">
      <span>New Document…</span><span class="menu-kbd">Ctrl+N</span>
    </button>
    <button type="button" role="menuitem" onclick={() => run(onOpenFile)} class="menu-item">
      <span>Open Photo or Project…</span><span class="menu-kbd">Ctrl+O</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => saveProjectToDisk())}
      class="menu-item"
    >
      <span>Save Project</span><span class="menu-kbd">Ctrl+S</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => saveProjectToDisk(true))}
      class="menu-item"
    >
      <span>Save Project As&hellip;</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => saveAsPsd())}
      class="menu-item"
    >
      <span>Save as PSD…</span><span class="menu-kbd">Ctrl+Shift+S</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (studio.exportOpen = true))}
      class="menu-item"
    >
      <span>Export…</span><span class="menu-kbd">Ctrl+E</span>
    </button>
    {#if filmstrip.items.length > 1}
      <button type="button" class="menu-item" role="menuitem" onclick={() => run(() => openMerge())}>
        Merge Photos&hellip;
      </button>
      <button
        type="button"
        role="menuitem"
        onclick={() => run(() => (filmstrip.batchExportOpen = true))}
        class="menu-item"
      >
        <span>Batch Export…</span>
      </button>
    {/if}
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() =>
        run(() => {
          if (filmstrip.activeId) closeDocument(filmstrip.activeId);
          else closeActiveDocument();
        })}
      class="menu-item"
    >
      <span>Close Document</span><span class="menu-kbd">Ctrl+W</span>
    </button>
  {:else if id === 'edit'}
    <button
      type="button"
      role="menuitem"
      disabled={!studio.canUndo}
      onclick={() => run(() => studio.undo())}
      class="menu-item"
    >
      <span>Undo</span><span class="menu-kbd">Ctrl+Z</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.canRedo}
      onclick={() => run(() => studio.redo())}
      class="menu-item"
    >
      <span>Redo</span><span class="menu-kbd">Ctrl+Shift+Z</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    {#if filmstrip.items.length > 0}
      {#if filmstrip.items.length > 1}
        <button
          type="button"
          class="menu-item"
          role="menuitemcheckbox"
          aria-checked={filmstrip.sync}
          disabled={!filmstrip.sync && filmstrip.selected.length < 2}
          title="Select multiple tabs with Ctrl or Shift to sync their edits"
          onclick={() => run(() => (filmstrip.sync = !filmstrip.sync))}
        >
          Sync Selected Edits <span>{filmstrip.sync ? 'On' : 'Off'}</span>
        </button>
      {/if}
      <button type="button" role="menuitem" onclick={() => run(() => copySettings())} class="menu-item">
        <span>Copy Settings</span><span class="menu-kbd">Ctrl+Shift+C</span>
      </button>
      <button
        type="button"
        role="menuitem"
        disabled={!filmstrip.clipboard}
        onclick={() => run(() => pasteSettings())}
        class="menu-item"
      >
        <span>Paste Settings</span><span class="menu-kbd">Ctrl+Shift+V</span>
      </button>
      <div class="my-1 h-px bg-[#26262c]"></div>
    {/if}
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.resetAll())}
      class="menu-item"
    >
      <span>Reset All Edits</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button type="button" class="menu-item" role="menuitem" onclick={() => run(() => (studio.settingsOpen = true))}>
      <span>Preferences…</span>
    </button>
  {:else if id === 'image'}
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (sizeDialog.open = 'image'))}
      class="menu-item"
    >
      <span>Image Size…</span><span class="menu-kbd">Ctrl+Alt+I</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (sizeDialog.open = 'canvas'))}
      class="menu-item"
    >
      <span>Canvas Size…</span><span class="menu-kbd">Ctrl+Alt+C</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.rotate90(90))}
      class="menu-item"
    >
      <span>Rotate 90° Clockwise</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.rotate90(-90))}
      class="menu-item"
    >
      <span>Rotate 90° Counterclockwise</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() =>
        run(() => {
          studio.transform.flipH = !studio.transform.flipH;
          studio.pushSnapshot('Flip horizontal');
        })}
    >
      <span>Flip Horizontal</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() =>
        run(() => {
          studio.transform.flipV = !studio.transform.flipV;
          studio.pushSnapshot('Flip vertical');
        })}
    >
      <span>Flip Vertical</span>
    </button>
  {:else if id === 'layer'}
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer}
      onclick={() => run(() => studio.duplicateLayer(layer!.id))}
    >
      <span>Duplicate Layer</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer || index >= siblings.length - 1}
      onclick={() => run(() => studio.moveLayer(layer!.id, 'up'))}
    >
      <span>Move Up</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={index <= 0}
      onclick={() => run(() => studio.moveLayer(layer!.id, 'down'))}
    >
      <span>Move Down</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer}
      onclick={() => run(() => studio.groupLayers())}
    >
      <span>Group Layers</span><span class="menu-kbd">Ctrl+G</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!group}
      onclick={() => run(() => studio.ungroupLayer(group!))}
    >
      <span>Ungroup</span><span class="menu-kbd">Ctrl+Shift+G</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer || (!layer.clip && index <= 0)}
      onclick={() => run(() => studio.toggleClip(layer!.id))}
    >
      <span>{layer?.clip ? 'Release Clipping Mask' : 'Create Clipping Mask'}</span><span class="menu-kbd">
        Ctrl+Alt+G
      </span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={studio.selectedLayerIds.length < 2}
      onclick={() => run(() => mergeSelectedLayers())}
    >
      <span>Merge Selected Layers</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer}
      onclick={() => run(() => convertToSmartObject())}
    >
      <span>Convert to Smart Object</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer || !canFilter(layer) || layer.kind === 'shape' || (!layer.smart && !layer.smartFilters?.length)}
      onclick={() => run(() => rasterizeLayer(layer!.id))}
    >
      <span>Rasterize Layer</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.transformableLayer()}
      onclick={() => run(() => studio.startFreeTransform())}
    >
      <span>Free Transform</span><span class="menu-kbd">Ctrl+T</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.transformableLayer()}
      onclick={() => run(() => startPuppet())}
    >
      <span>Puppet Warp</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!layer}
      onclick={() => run(() => studio.deleteLayer(layer!.id))}
    >
      <span>Delete Layer</span>
    </button>
  {:else if id === 'select'}
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() =>
        run(() => {
          studio.activeTool = 'select';
          studio.showObjectOverlay = true;
          selectAll();
        })}
      class="menu-item"
    >
      <span>Select All</span><span class="menu-kbd">Ctrl+A</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => deselect())}
      class="menu-item"
    >
      <span>Deselect</span><span class="menu-kbd">Ctrl+D</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.selectedObject}
      onclick={() => run(() => studio.invertSelectedMask?.())}
      class="menu-item"
    >
      <span>Invert Selection</span><span class="menu-kbd">Ctrl+Shift+I</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => openColorRange())}
      class="menu-item"
    >
      <span>Colour Range…</span>
    </button>

    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.selectedObject?.maskDataUrl}
      onclick={() => run(() => (studio.edgeRefineOpen = true))}
    >
      <span>Refine Edge…</span>
    </button>
  {:else if id === 'view'}
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.hasImage || studio.zoom >= MAX_ZOOM}
      onclick={() => run(() => (studio.zoom = Math.min(MAX_ZOOM, studio.zoom + 0.25)))}
    >
      <span>Zoom In</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.hasImage || studio.zoom <= 0.25}
      onclick={() => run(() => (studio.zoom = Math.max(0.25, studio.zoom - 0.25)))}
    >
      <span>Zoom Out</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.resetZoom())}
      class="menu-item"
    >
      <span>Zoom to Fit</span><span class="menu-kbd">0</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (studio.showObjectOverlay = !studio.showObjectOverlay))}
      class="menu-item"
    >
      <span>{studio.showObjectOverlay ? '✓ ' : ''}Selection Outline</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (studio.splitEnabled = !studio.splitEnabled))}
      class="menu-item"
    >
      <span>{studio.splitEnabled ? '✓ ' : ''}Split Before / After</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.setSoftProof({ enabled: !studio.softProof.enabled }))}
      class="menu-item"
    >
      <span>{studio.softProof.enabled ? '✓ ' : ''}Soft Proof</span><span class="menu-kbd">S</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.setSoftProof({ gamut: !studio.softProof.gamut, enabled: true }))}
      class="menu-item"
    >
      <span>{studio.softProof.gamut ? '✓ ' : ''}Gamut Warning</span><span class="menu-kbd">Shift+S</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (studio.showClipping = !studio.showClipping))}
      class="menu-item"
    >
      <span>{studio.showClipping ? '✓ ' : ''}Clipping Warning</span><span class="menu-kbd">Shift+J</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.setRulers(!studio.showRulers))}
      class="menu-item"
    >
      <span>{studio.showRulers ? '✓ ' : ''}Rulers</span><span class="menu-kbd">Ctrl+R</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.setSnap(!studio.snapEnabled))}
      class="menu-item"
    >
      <span>{studio.snapEnabled ? '✓ ' : ''}Snap</span><span class="menu-kbd">Ctrl+Shift+;</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => (studio.showGuides = !studio.showGuides))}
    >
      <span>{studio.showGuides ? '✓ ' : ''}Guides</span><span class="menu-kbd">Ctrl+;</span>
    </button>
    <button
      type="button"
      class="menu-item"
      role="menuitem"
      disabled={!document.fullscreenEnabled}
      onclick={() =>
        run(() =>
          (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(
            () => studio.showToast('Full screen unavailable'),
          ),
        )}
    >
      <span>Toggle Full Screen</span>
    </button>
  {:else if id === 'window'}
    <button
      type="button"
      role="menuitem"
      onclick={() => run(() => studio.openSidePanel?.('presets'))}
      class="menu-item"
    >
      <span>Presets</span><span class="menu-kbd">Shift+P</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.openSidePanel?.('retouch'))}
      class="menu-item"
    >
      <span>Retouch</span><span class="menu-kbd">{(studio.settings.shortcuts.q ?? 'q').toUpperCase()}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.openSidePanel?.('text'))}
      class="menu-item"
    >
      <span>Text</span><span class="menu-kbd">{(studio.settings.shortcuts.t ?? 't').toUpperCase()}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      disabled={!studio.hasImage}
      onclick={() => run(() => studio.openSidePanel?.('masks'))}
      class="menu-item"
    >
      <span>Masks</span><span class="menu-kbd">Shift+M</span>
    </button>
    <button
      type="button"
      role="menuitem"
      onclick={() => run(() => studio.openSidePanel?.('history'))}
      class="menu-item"
    >
      <span>History</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button type="button" role="menuitem" onclick={() => run(() => (actions.open = !actions.open))} class="menu-item">
      <span>{actions.open ? '✓ ' : ''}Actions</span><span class="menu-kbd">Alt+F9</span>
    </button>
    <button type="button" role="menuitem" onclick={() => run(() => (samplers.open = !samplers.open))} class="menu-item">
      <span>{samplers.open ? '✓ ' : ''}Info / Colour Samplers</span><span class="menu-kbd">F8</span>
    </button>
    <div class="my-1 h-px bg-[#26262c]"></div>
    <button type="button" class="menu-item" role="menuitem" onclick={() => run(() => tour.start())}>
      <span>Take the Tour</span>
    </button>
    <button type="button" class="menu-item" role="menuitem" onclick={() => run(() => onResetWorkspace())}>
      <span>Reset Workspace</span>
    </button>
  {/if}
{/snippet}

<div class="relative flex items-center shrink-0" bind:this={rootEl}>
  <!-- centred over the tool rail below it -->
  <span class="-ml-2.5 mr-1 flex w-10 shrink-0 justify-center" title="Vibegraph"><VibeMark size={18} /></span>
  <nav class="hidden md:flex items-center gap-0.5" aria-label="Application menu">
    {#each categories as cat (cat.id)}
      {#if cat.show !== false}
        <div class="relative">
          <button
            type="button"
            data-tour={cat.id}
            aria-haspopup="menu"
            aria-expanded={openMenu === cat.id}
            onpointerenter={(e) => {
              if (e.pointerType === 'mouse' && openMenu) openMenu = cat.id;
            }}
            onclick={() => (openMenu = openMenu === cat.id ? null : cat.id)}
            class="rounded-none px-2 py-1 text-[11.5px] transition-colors cursor-pointer {openMenu === cat.id
              ? 'bg-[#1a304a] text-white'
              : 'text-[#a8a8b4] hover:bg-[#222228] hover:text-white'}"
          >
            {cat.label}
          </button>

          {#if openMenu === cat.id}
            <div
              role="menu"
              class="absolute left-0 top-full z-50 mt-1 w-60 rounded-none border border-[#28282d] bg-[#161619] py-1 text-[11px] text-[#d8d8e0]"
            >
              {@render submenuItems(cat.id)}
            </div>
          {/if}
        </div>
      {/if}
    {/each}
  </nav>

  <!-- Narrow screens: compact hamburger with cascading flyout -->
  <div class="relative md:hidden">
    <button
      type="button"
      onclick={() => {
        mobileOpen = !mobileOpen;
        if (!mobileOpen) mobileSub = null;
      }}
      aria-haspopup="menu"
      aria-expanded={mobileOpen}
      aria-label="App menu"
      title="Menu"
      class="grid h-7 w-7 place-items-center rounded-none text-[#b8b8c2] transition-colors cursor-pointer {mobileOpen
        ? 'bg-[#26262d] text-white'
        : 'hover:bg-[#222228] hover:text-white'}"
    >
      <svg
        class="h-4 w-4"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
      >
        <path d="M2.5 4h11M2.5 8h11M2.5 12h7.5" />
      </svg>
    </button>

    {#if mobileOpen}
      <div role="menu" class="absolute left-0 top-full z-50 mt-1 flex items-start gap-1">
        <div class="w-40 rounded-none border border-[#2c2c34] bg-[#18181b] p-1 text-[12px] text-[#e2e2e8]">
          {#each categories as cat (cat.id)}
            {#if cat.show !== false}
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={mobileSub === cat.id}
                onclick={() => (mobileSub = mobileSub === cat.id ? null : cat.id)}
                class="flex w-full items-center justify-between rounded-none px-2.5 py-1.5 text-left transition-colors cursor-pointer {mobileSub ===
                cat.id
                  ? 'bg-[#26262e] text-white'
                  : 'text-[#d0d0d8] hover:bg-[#222228] hover:text-white'}"
              >
                <span>{cat.label}</span>
                <svg
                  class="h-3 w-3 text-[#6e6e7a]"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M4.5 2.5L8 6l-3.5 3.5" />
                </svg>
              </button>
            {/if}
          {/each}
        </div>

        {#if mobileSub}
          <div
            role="menu"
            class="w-60 rounded-none border border-[#2c2c34] bg-[#18181b] p-1 text-[12px] text-[#d8d8e0]"
          >
            {@render submenuItems(mobileSub)}
          </div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  [role='menu'] {
    max-height: min(75vh, 640px);
    overflow-y: auto;
  }
  .menu-item {
    display: flex;
    width: 100%;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    border-radius: 0;
    padding: 5px 12px;
    min-height: 27px;
    font-size: 11px;
    text-align: left;
    color: #d8d8e0;
    cursor: pointer;
    transition:
      background-color 0.1s ease,
      color 0.1s ease;
  }
  .menu-item:focus-visible,
  .menu-item:hover:not(:disabled) {
    background-color: #1a304a;
    color: #ffffff;
  }
  .menu-item:hover:not(:disabled) .menu-kbd {
    color: #b4d8ff;
  }
  .menu-item:disabled {
    color: #5c5c66;
    cursor: default;
  }
  .menu-item:disabled .menu-kbd {
    color: #46464f;
  }
  .menu-kbd {
    font-size: 10px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: #7a7a88;
    white-space: nowrap;
  }
</style>
