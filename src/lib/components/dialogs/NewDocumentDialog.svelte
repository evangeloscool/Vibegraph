<script lang="ts">
  import { windowGrip } from '../windowGrip';
  /** New document (Ctrl+N): size presets, background. */
  import { studio } from '../../studio.svelte';
  import { filmstrip, newDocument } from '../../batch/filmstrip.svelte';

  const PRESETS: [string, number, number][] = [
    ['Full HD 1920 × 1080', 1920, 1080],
    ['4K 3840 × 2160', 3840, 2160],
    ['Square post 1080 × 1080', 1080, 1080],
    ['Portrait post 1080 × 1350', 1080, 1350],
    ['Story 1080 × 1920', 1080, 1920],
    ['A4 print 2480 × 3508 (300 dpi)', 2480, 3508],
    ['Letter print 2550 × 3300 (300 dpi)', 2550, 3300],
    ['Thumbnail 1280 × 720', 1280, 720],
  ];
  const MAX = 16000;

  let name = $state('Untitled');
  let w = $state(1920);
  let h = $state(1080);
  let bg = $state<'white' | 'black' | 'transparent' | 'fg' | 'bg'>('white');
  let n = 1;

  // the open photo's size is offered first
  let current = $derived(
    studio.hasImage
      ? ([
          `Same as ${studio.documentName ?? 'this photo'}`,
          studio.imageDimensions.width,
          studio.imageDimensions.height,
        ] as [string, number, number])
      : null,
  );

  $effect(() => {
    if (filmstrip.newOpen) name = `Untitled-${n}`;
  });

  let tooBig = $derived(
    !Number.isInteger(w) || !Number.isInteger(h) || !(w >= 1 && h >= 1 && w <= MAX && h <= MAX && w * h <= 200_000_000),
  );

  async function create() {
    if (tooBig) return;
    const fill =
      bg === 'transparent'
        ? null
        : bg === 'white'
          ? '#ffffff'
          : bg === 'black'
            ? '#000000'
            : bg === 'fg'
              ? studio.fgColor
              : studio.bgColor;
    filmstrip.newOpen = false;
    n++;
    await newDocument(name, w, h, fill);
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') filmstrip.newOpen = false;
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') void create();
  }
</script>

{#if filmstrip.newOpen}
  <div
    class="fixed inset-0 z-[90] grid place-items-center bg-transparent"
    role="presentation"
    onclick={() => (filmstrip.newOpen = false)}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-doc-title"
      tabindex="-1"
      onclick={(e) => e.stopPropagation()}
      onkeydown={key}
      class="size-window w-[396px] max-w-[96vw] p-4 text-[11px]"
    >
      <header use:windowGrip class="panel-title">
        <h2 id="new-doc-title">New document</h2>
        <button aria-label="Close" onclick={() => (filmstrip.newOpen = false)}>&times;</button>
      </header>
      <label class="doc-row">
        Name
        <!-- svelte-ignore a11y_autofocus -->
        <input bind:value={name} autofocus />
      </label>
      <label class="doc-row">
        Preset
        <select
          value={PRESETS.findIndex((p) => p[1] === w && p[2] === h)}
          onchange={(e) => {
            const i = Number(e.currentTarget.value);
            const preset = i === -2 ? current : PRESETS[i];
            if (preset) {
              w = preset[1];
              h = preset[2];
            }
          }}
        >
          <option value={-1} disabled>Custom dimensions</option>
          {#if current}<option value={-2}>Match photo ({current[1]} &times; {current[2]})</option>{/if}
          {#each PRESETS as preset, i}<option value={i}>{preset[0]}</option>{/each}
        </select>
      </label>
      <div class="dimensions">
        <label>Width (px)<input type="number" min="1" max={MAX} bind:value={w} /></label>
        <button
          type="button"
          title="Swap dimensions"
          aria-label="Swap width and height"
          onclick={() => ([w, h] = [h, w])}
        >
          &#8646;
        </button>
        <label>Height (px)<input type="number" min="1" max={MAX} bind:value={h} /></label>
      </div>
      <label class="doc-row">
        Background
        <select bind:value={bg}>
          <option value="white">White</option><option value="black">Black</option>
          <option value="transparent">Transparent</option><option value="fg">Foreground colour</option>
          <option value="bg">Background colour</option>
        </select>
      </label>
      {#if tooBig}<p class="mb-2 text-[#f08080]">
          Pick a size from 1 to {MAX} pixels a side (up to 200 megapixels).
        </p>{/if}
      <div class="panel-actions">
        <button
          type="button"
          onclick={() => (filmstrip.newOpen = false)}
          class="rounded-none px-3 py-1 text-[#ccc] hover:bg-[#333] cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={tooBig}
          onclick={() => void create()}
          class="rounded-none bg-[#2680eb] px-3 py-1 font-medium text-white hover:bg-[#3b8ff0] disabled:opacity-40 cursor-pointer"
        >
          Create
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .doc-row {
    display: grid;
    grid-template-columns: 86px minmax(0, 1fr);
    align-items: center;
    margin-bottom: 12px;
  }
  .dimensions {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 30px minmax(0, 1fr);
    gap: 8px;
    align-items: end;
    margin: 14px 0;
  }
  .dimensions button {
    height: 28px;
    cursor: pointer;
    font-size: 16px;
    background: #232329;
  }
  .dimensions input {
    margin-top: 5px;
  }
</style>
