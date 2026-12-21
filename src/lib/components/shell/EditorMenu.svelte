<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { studio } from '../../studio.svelte';
  type Item = [string, () => unknown, boolean?];
  let items = $state<Item[]>([]);
  let x = $state(0),
    y = $state(0);
  let menu = $state<HTMLDivElement>();
  let previous: HTMLElement | null = null;
  function close(restore = false) {
    items = [];
    if (restore) previous?.focus({ preventScroll: true });
  }
  async function show(e: MouseEvent, list: Item[]) {
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = (e.target as Element)?.closest?.('dialog[open]');
    items = list;
    x = e.clientX;
    y = e.clientY;
    await tick();
    if (!menu) return;
    // Modal dialogs are above the document stacking context.
    if (modal) modal.appendChild(menu);
    x = Math.max(4, Math.min(x, innerWidth - menu.offsetWidth - 4));
    y = Math.max(4, Math.min(y, innerHeight - menu.offsetHeight - 4));
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true });
  }
  function textMenu(id: string, e: MouseEvent) {
    const t = studio.textLayers.find((t) => t.id === id);
    if (!t) return;
    show(e, [
      [
        'Edit text',
        () => {
          studio.activeTool = 'text';
          studio.activeTextId = id;
          if (t.visible) studio.editingTextId = id;
          studio.openSidePanel?.('text');
        },
      ],
      [
        t.visible ? 'Hide text' : 'Show text',
        () => {
          studio.updateTextLayer(id, { visible: !t.visible });
          studio.pushSnapshot('Toggle text visibility');
        },
      ],
      ['Duplicate text', () => studio.duplicateTextLayer(id)],
      ['Delete text', () => studio.removeTextLayer(id)],
    ]);
  }
  function context(e: MouseEvent) {
    if (e.defaultPrevented) return;
    e.preventDefault();
    close();
    const el = e.target;
    if (!(el instanceof Element)) return;
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.selectionStart !== null)) {
      const locked = el.readOnly || el.disabled;
      const noCopy = el.type === 'password' || el.selectionStart === el.selectionEnd;
      show(e, [
        ['Cut', () => document.execCommand('cut'), locked || noCopy],
        ['Copy', () => document.execCommand('copy'), noCopy],
        [
          'Paste',
          async () => {
            try {
              const value = await navigator.clipboard.readText();
              if (document.activeElement === el && value) document.execCommand('insertText', false, value);
            } catch {
              studio.showToast('Use Ctrl+V to paste', 'error');
            }
          },
          locked,
        ],
        ['Select all', () => el.select()],
      ]);
      return;
    }
    const tid = el.closest<HTMLElement>('[data-text-id]')?.dataset.textId;
    if (tid) return textMenu(tid, e);
    const id = el.closest<HTMLElement>('[data-layer-id]')?.dataset.layerId;
    const layer = studio.layers.find((l) => l.id === id);
    if (layer && id) {
      show(e, [
        [
          layer.visible ? 'Hide layer' : 'Show layer',
          () => {
            studio.updateLayer(id, { visible: !layer.visible });
            studio.pushSnapshot('Toggle layer visibility');
          },
        ],
        ['Duplicate layer', () => studio.duplicateLayer(id)],
        ['Delete layer', () => studio.deleteLayer(id)],
      ]);
      return;
    }
    if (el.closest('[data-editor-canvas]')) {
      const actions: Item[] = [['Open photo…', () => studio.openFilePicker?.()]];
      if (studio.hasImage)
        actions.push(
          ['Undo', () => studio.undo(), !studio.canUndo],
          ['Redo', () => studio.redo(), !studio.canRedo],
          ['Zoom to fit', () => studio.resetZoom()],
          ['Export…', () => (studio.exportOpen = true)],
        );
      show(e, actions);
    }
  }
  function key(e: KeyboardEvent) {
    // Cancel browser defaults while allowing editor commands such as Ctrl+R (rulers).
    if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && !e.altKey && ['r', 'p', 'u'].includes(e.key.toLowerCase())))
      e.preventDefault();
    if (!items.length) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      close(true);
      return;
    }
    e.stopImmediatePropagation();
    if (e.key === 'Tab' || e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (!menu) return;
    const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('button:enabled'));
    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
  }
  onMount(() => {
    const controller = new AbortController();
    const opts = { signal: controller.signal };
    window.addEventListener('keydown', key, { ...opts, capture: true });
    window.addEventListener('contextmenu', context, opts);
    window.addEventListener(
      'text-context',
      (e) => {
        const { id, event } = (e as CustomEvent).detail;
        textMenu(id, event);
      },
      opts,
    );
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!menu?.contains(e.target as Node)) close();
        if (
          e.button === 2 &&
          (e.target as Element)?.closest?.('[data-editor-canvas]') &&
          !(studio.activeTool === 'select' && studio.showObjectOverlay)
        )
          e.stopPropagation();
      },
      { ...opts, capture: true },
    );
    for (const type of ['blur', 'resize', 'wheel']) window.addEventListener(type, () => close(), opts);
    return () => controller.abort();
  });
</script>

{#if items.length}
  <div bind:this={menu} role="menu" aria-label="Editor actions" style:left={x + 'px'} style:top={y + 'px'}>
    {#each items as [label, run, disabled]}
      <button
        type="button"
        role="menuitem"
        {disabled}
        onclick={() => {
          close(true);
          run();
        }}
      >
        {label}
      </button>
    {/each}
  </div>
{/if}

<style>
  div {
    position: fixed;
    z-index: 2147483647;
    min-width: 174px;
    padding: 4px;
    background: #1c1c1e;
    color: #eee;
    border: 1px solid #414145;
    box-shadow: 0 6px 22px #0008;
  }
  button {
    display: block;
    width: 100%;
    padding: 6px 12px;
    text-align: left;
    font-size: 12px;
    line-height: 16px;
    cursor: pointer;
  }
  button:enabled:hover,
  button:focus-visible {
    background: #2469bd;
    outline: none;
  }
  button:disabled {
    opacity: 0.42;
    cursor: default;
  }
</style>
