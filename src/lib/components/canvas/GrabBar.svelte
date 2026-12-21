<!--
  What you can do with the layer being moved, in the options strip above the photo: match it to the
  photo (AI), flip, lean in 3D, reset. Lifted objects also get Put back and Rotate with AI.
-->
<script lang="ts">
  import { defaultLayerTransform, studio, type LayerTransform } from '../../studio.svelte';
  import { homeFactor } from '../../grab/magicGrab';
  import { activeRelief, isRedrawn, original, SOLID_MAX, toggleSolid } from '../../object3d/solidLayer';
  import { movableLayer } from '../../grab/grabTool';

  let layer = $derived(movableLayer());
  let t = $derived(layer?.transform ?? defaultLayerTransform());
  let moved = $derived(homeFactor(t) < 1);
  let leaning = $derived(Math.abs(t.tiltY ?? 0) >= 3 || Math.abs(t.tiltX ?? 0) >= 3);
  let changed = $derived(
    moved || t.flipH || t.flipV || t.rotation !== 0 || t.scaleX !== 1 || t.scaleY !== 1 || !!t.tiltX || !!t.tiltY,
  );

  /** The middle of the sliders is always the picture shown: after a redraw, turning goes on from the redrawn one. */
  let redrawn = $derived(!!layer && isRedrawn(layer));
  let solid = $derived(!!layer && !!activeRelief(layer));

  function reset() {
    if (layer && redrawn) studio.updateLayer(layer.id, original(layer));
    patch({ ...defaultLayerTransform(), tiltX: 0, tiltY: 0 }, layer?.grabbed ? 'Put back' : 'Reset position');
  }

  function patch(p: Partial<LayerTransform>, label?: string) {
    if (!layer) return;
    studio.updateLayer(layer.id, { transform: { ...t, ...p } });
    if (label) studio.pushSnapshot(label);
  }
  const plain =
    'shrink-0 rounded-none px-1.5 py-1 text-[#9e9ea8] transition-colors hover:text-white disabled:opacity-35 cursor-pointer whitespace-nowrap';
  const ai =
    'shrink-0 rounded-none bg-[#fff3b0]/10 px-2 py-1 text-[#fff3b0] transition-colors hover:bg-[#fff3b0]/20 disabled:opacity-50 cursor-pointer whitespace-nowrap';
</script>

{#snippet lean(key: 'tiltX' | 'tiltY', name: string, title: string)}
  <label
    class="flex shrink-0 items-center gap-1.5 text-[#9e9ea8] whitespace-nowrap"
    title="{title} · double-click: back to the middle"
  >
    {name}
    <input
      type="range"
      min={solid ? -SOLID_MAX : -60}
      max={solid ? SOLID_MAX : 60}
      disabled={studio.grabAiState !== null}
      value={t[key] ?? 0}
      oninput={(e) => patch({ [key]: e.currentTarget.valueAsNumber })}
      onchange={() => studio.pushSnapshot(`${name} layer`)}
      ondblclick={() => {
        patch({ [key]: 0 });
        studio.pushSnapshot(`Reset ${name.toLowerCase()}`);
      }}
      class="w-16 accent-[#2680eb]"
    />
  </label>
{/snippet}

{#if layer}
  <button
    type="button"
    disabled={studio.grabAiState !== null}
    onclick={() => void studio.harmonizeGrabbed?.()}
    title="Match its light and colour to the photo, with a shadow where it fits (Gemini)"
    class={ai}
  >
    {studio.grabAiState === 'harmonize' ? 'Harmonizing…' : layer.tone ? '✦ Harmonized ✓' : '✦ Harmonize'}
  </button>
  {#if solid ? leaning : layer.grabbed && (leaning || layer.aiYaw || layer.aiPitch)}
    <button
      type="button"
      disabled={studio.grabAiState !== null}
      onclick={() => void studio.rotateGrabbedWithAi?.()}
      title={solid
        ? 'Redraw it sharply at this angle, with the 3D shape as the guide (Gemini, one image)'
        : 'Draw the object from this angle, with the sides it reveals (Gemini)'}
      class={ai}
    >
      {studio.grabAiState === 'rotate' ? (solid ? 'Redrawing…' : 'Rotating…') : solid ? '✦ Redraw' : '✦ Rotate with AI'}
    </button>
  {/if}
  <button
    type="button"
    onclick={() => patch({ flipH: !t.flipH }, 'Flip layer')}
    title="Flip left to right"
    aria-label="Flip left to right"
    class={plain}
  >
    ⇄
  </button>
  <button
    type="button"
    onclick={() => patch({ flipV: !t.flipV }, 'Flip layer')}
    title="Flip top to bottom"
    aria-label="Flip top to bottom"
    class={plain}
  >
    ⇅
  </button>
  <button
    type="button"
    disabled={studio.solidState !== null}
    aria-pressed={solid}
    onclick={() => layer && void toggleSolid(layer.id)}
    title="Give it real depth, so Turn and Tilt rotate it in 3D instead of leaning it flat. The first time downloads a 27–50 MB model; after that it works offline."
    class="shrink-0 rounded-none px-2 py-1 transition-colors cursor-pointer whitespace-nowrap {solid
      ? 'bg-[#2680eb]/20 text-white font-medium'
      : 'text-[#9e9ea8] hover:text-white'}"
  >
    {studio.solidState ?? '3D'}
  </button>
  {@render lean('tiltY', 'Turn', 'Turn left or right in 3D')}
  {@render lean('tiltX', 'Tilt', 'Tilt toward or away in 3D')}
  {#if layer.occluderUrl && !moved}
    <span class="shrink-0 text-emerald-300 whitespace-nowrap" title="The hair is drawn back over it">● In place</span>
  {/if}
  <button
    type="button"
    disabled={!changed && !redrawn}
    onclick={reset}
    title={(redrawn ? 'Back to the original picture, ' : 'Back to ') +
      (layer.grabbed ? 'where it came from' : 'how it was added')}
    class={plain}
  >
    {layer.grabbed ? 'Put back' : 'Reset'}
  </button>
{/if}
