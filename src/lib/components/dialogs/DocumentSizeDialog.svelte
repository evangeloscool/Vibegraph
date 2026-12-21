<script lang="ts">
  import { windowGrip } from '../windowGrip';
  /** Canvas Size (Ctrl+Alt+C) and Image Size (Ctrl+Alt+I). */
  import { studio } from '../../studio.svelte';
  import { sizeDialog } from '../../canvas/sizeDialog.svelte';
  import { applyCanvasSize, applyImageSize, type Anchor } from '../../canvas/documentResize';

  let W0 = $derived(studio.imageDimensions.width);
  let H0 = $derived(studio.imageDimensions.height);
  let w = $state(0);
  let h = $state(0);
  let relative = $state(false);
  let keep = $state(true);
  let anchor = $state<Anchor>([0.5, 0.5]);
  let fillKind = $state<'white' | 'black' | 'transparent' | 'fg' | 'custom'>('white');
  let custom = $state('#808080');
  let busy = $state(false);

  // fresh numbers each time it opens
  let lastOpen: string | null = null;
  $effect(() => {
    const o = sizeDialog.open;
    if (o && o !== lastOpen) {
      w = relative && o === 'canvas' ? 0 : W0;
      h = relative && o === 'canvas' ? 0 : H0;
    }
    lastOpen = o;
  });

  let mode = $derived(sizeDialog.open);
  let outW = $derived(mode === 'canvas' && relative ? W0 + w : w);
  let outH = $derived(mode === 'canvas' && relative ? H0 + h : h);
  let valid = $derived(outW >= 1 && outH >= 1 && outW <= 30000 && outH <= 30000 && outW * outH <= 268e6);

  function setRelative(on: boolean) {
    relative = on;
    if (on) {
      w = 0;
      h = 0;
    } else {
      w = W0;
      h = H0;
    }
  }
  function setW(v: number) {
    w = Math.round(v) || 0;
    if (mode === 'image' && keep && W0) h = Math.max(1, Math.round((w * H0) / W0));
  }
  function setH(v: number) {
    h = Math.round(v) || 0;
    if (mode === 'image' && keep && H0) w = Math.max(1, Math.round((h * W0) / H0));
  }
  function setPct(p: number) {
    w = Math.max(1, Math.round((W0 * p) / 100));
    h = Math.max(1, Math.round((H0 * p) / 100));
  }

  async function ok() {
    if (!valid || busy) return;
    busy = true;
    try {
      const fill =
        fillKind === 'transparent'
          ? null
          : fillKind === 'white'
            ? '#ffffff'
            : fillKind === 'black'
              ? '#000000'
              : fillKind === 'fg'
                ? studio.fgColor
                : custom;
      const done =
        mode === 'canvas' ? await applyCanvasSize(outW, outH, anchor, fill) : await applyImageSize(outW, outH);
      if (done)
        studio.showToast(`${mode === 'canvas' ? 'Canvas' : 'Image'} is now ${outW} × ${outH} px`, 'success', 1600);
      sizeDialog.open = null;
    } catch (e) {
      studio.showToast(`Couldn't change the size: ${e instanceof Error ? e.message : e}`, 'error', 2600);
    } finally {
      busy = false;
    }
  }
  function onKey(e: KeyboardEvent) {
    if (!sizeDialog.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      sizeDialog.open = null;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void ok();
    }
  }
  const A: [0 | 0.5 | 1, 0 | 0.5 | 1][] = [
    [0, 0],
    [0.5, 0],
    [1, 0],
    [0, 0.5],
    [0.5, 0.5],
    [1, 0.5],
    [0, 1],
    [0.5, 1],
    [1, 1],
  ];
</script>

<svelte:window onkeydown={onKey} />

{#if sizeDialog.open && studio.hasImage}
  <div
    class="fixed inset-0 z-50 grid place-items-center bg-transparent"
    role="presentation"
    onpointerdown={(e) => e.target === e.currentTarget && (sizeDialog.open = null)}
  >
    <div
      class="size-window w-[360px] max-w-[96vw] rounded-none border border-[#3a3a3a] bg-[#1f1f21] p-4 text-[11px] text-[#d6d6d6] shadow-2xl"
      role="dialog"
      aria-label={mode === 'canvas' ? 'Canvas Size' : 'Image Size'}
    >
      <header use:windowGrip class="panel-title">
        <h2>Resize</h2>
        <button aria-label="Close" disabled={busy} onclick={() => (sizeDialog.open = null)}>&times;</button>
      </header>
      <div class="panel-tabs" role="tablist">
        {#each [['canvas', 'Canvas Size'], ['image', 'Image Size']] as const as [k, label] (k)}
          <button
            type="button"
            role="tab"
            aria-selected={mode === k}
            onclick={() => {
              sizeDialog.open = k;
              relative = false;
              w = W0;
              h = H0;
            }}
            class="cursor-pointer"
          >
            {label}
          </button>
        {/each}
      </div>
      <div class="panel-meta">Original <b>{W0} &times; {H0} px</b></div>
      <p class="mb-3 text-[11px] text-[#aaaab5]">
        {mode === 'canvas'
          ? 'Add space or trim the canvas around the image.'
          : 'Resample the photo while keeping edits in place.'}
      </p>
      <div class="mb-2 grid grid-cols-2 gap-2">
        <label class="block">
          {relative ? 'Add width' : 'Width'}
          <input
            type="number"
            value={w}
            oninput={(e) => setW(+(e.currentTarget as HTMLInputElement).value)}
            class="mt-0.5 w-full rounded-none border border-[#3a3a3a] bg-[#262626] px-1.5 py-1 text-[#e2e2e2]"
          />
        </label>
        <label class="block">
          {relative ? 'Add height' : 'Height'}
          <input
            type="number"
            value={h}
            oninput={(e) => setH(+(e.currentTarget as HTMLInputElement).value)}
            class="mt-0.5 w-full rounded-none border border-[#3a3a3a] bg-[#262626] px-1.5 py-1 text-[#e2e2e2]"
          />
        </label>
      </div>
      {#if mode === 'canvas'}
        <label class="mb-3 flex items-center gap-1 cursor-pointer">
          <input
            type="checkbox"
            checked={relative}
            onchange={(e) => setRelative((e.currentTarget as HTMLInputElement).checked)}
          />Relative (pixels to add; negative cuts)
        </label>
        <div class="mb-3 flex items-start gap-3">
          <div>
            <div class="mb-1 text-[10px] text-[#9a9a9a]">Anchor</div>
            <div class="grid grid-cols-3 gap-0.5" role="radiogroup" aria-label="Where the photo sits">
              {#each A as a (a.join(','))}
                {@const on = anchor[0] === a[0] && anchor[1] === a[1]}
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label="Anchor {a[1] === 0 ? 'top' : a[1] === 1 ? 'bottom' : 'middle'} {a[0] === 0
                    ? 'left'
                    : a[0] === 1
                      ? 'right'
                      : 'centre'}"
                  onclick={() => (anchor = a)}
                  class="h-6 w-6 rounded-none border cursor-pointer {on
                    ? 'border-[#2680eb] bg-[#2680eb]'
                    : 'border-[#444] bg-[#262626] hover:border-[#777]'}"
                ></button>
              {/each}
            </div>
          </div>
          <label class="block flex-1">
            New space
            <select
              bind:value={fillKind}
              class="mt-0.5 w-full rounded-none border border-[#3a3a3a] bg-[#262626] px-1 py-1 text-[#e2e2e2]"
            >
              <option value="white">White</option><option value="black">Black</option><option value="transparent">
                See-through
              </option>
              <option value="fg">Foreground colour</option><option value="custom">Other colour…</option>
            </select>
            {#if fillKind === 'custom'}<input
                type="color"
                bind:value={custom}
                class="mt-1 h-6 w-full cursor-pointer rounded-none border border-[#444] bg-transparent"
              />{/if}
          </label>
        </div>
      {:else}
        <div class="mb-3 flex items-center justify-between">
          <label class="flex items-center gap-1 cursor-pointer">
            <input type="checkbox" bind:checked={keep} />Keep proportions
          </label>
          <div class="flex gap-1">
            {#each [25, 50, 200] as p (p)}
              <button
                type="button"
                onclick={() => setPct(p)}
                class="rounded-none border border-[#3a3a3a] px-1.5 py-0.5 hover:bg-[#333] cursor-pointer"
              >
                {p}%
              </button>
            {/each}
          </div>
        </div>
      {/if}
      <p class="mb-3 text-[10px] {valid ? 'text-[#9a9a9a]' : 'text-red-300'}">
        {valid ? `New size: ${outW} × ${outH} px` : 'That size is too small or too big'}
      </p>
      <div class="panel-actions">
        <button
          type="button"
          onclick={() => (sizeDialog.open = null)}
          class="rounded-none px-2 py-1 text-[#ccc] hover:bg-[#333] cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!valid || busy}
          onclick={() => void ok()}
          class="rounded-none bg-[#2680eb] px-3 py-1 text-white disabled:opacity-50 cursor-pointer"
        >
          {busy ? 'Working…' : 'OK'}
        </button>
      </div>
    </div>
  </div>
{/if}
