<script lang="ts">
  /**
   * Active effects in the Effects browser.
   * Each row can be shown/hidden, opened for tweaking, or reset/removed.
   */
  import { textLabel } from '../../text/textLayers';
  import {
    studio,
    defaultAdjustments,
    defaultColorWheels,
    defaultCurves,
    defaultHslMixer,
    defaultTransform,
  } from '../../studio.svelte';
  import { CATEGORY_META, getFilterDef } from '../../effects/filters';
  import { defaultObjectEdit } from '../../selection/sceneObjects';
  import { FILL_LABEL } from '../../layers/layerStack';
  import { adjustLabel } from '../../layers/adjustLayers';
  import { LOCAL_SLIDERS, zeroLocalAdj } from '../../local/localAdjustments';
  import { activateMask } from '../../selection/masks';
  import { LOOK_PRESETS } from '../../presets/looks';

  import { reviewControls, reviewObject, showTurn } from '../../ai/panels';
  import { BUILTIN_OPENUI_PROGRAMS } from '../../openui/library';
  import { buildToolConsole } from '../../openui/toolConsoles';

  let { onLayer }: { onLayer: (id: string) => void } = $props();

  interface EditRow {
    key: string;
    name: string;
    detail: string;
    accent: string;
    visible?: boolean;
    earlier?: () => void;
    later?: () => void;
    toggle?: () => void;
    open?: () => void;
    remove: () => void;
    removeLabel: string;
  }

  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const LAYER_LABEL: Record<string, string> = {
    'ai-edit': 'AI image',
    inpaint: 'AI fill',
    cutout: 'Cutout',
    backdrop: 'Backdrop',
    group: 'Group',
    shape: 'Shape',
    fill: 'Fill',
    adjust: 'Adjustment',
  };
  const signed = (v: number) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`);
  const TARGET_LABEL = { photo: 'Photo', object: 'Subject', background: 'Background' } as const;
  const ADJ_LABEL: Record<string, string> = {
    exposure: 'Exposure',
    contrast: 'Contrast',
    highlights: 'Highlights',
    shadows: 'Shadows',
    whites: 'Whites',
    blacks: 'Blacks',
    warmth: 'Temp',
    tint: 'Tint',
    vibrance: 'Vibrance',
    saturation: 'Saturation',
    hue: 'Hue',
    sharpen: 'Sharpen',
    clarity: 'Clarity',
    dehaze: 'Dehaze',
    denoise: 'Denoise',
    blur: 'Blur',
    vignette: 'Vignette',
    grain: 'Grain',
    fade: 'Fade',
  };

  function openTones() {
    const keys = Object.keys(ADJ_LABEL);
    reviewControls(
      [
        'root = Console("Light & Colour", "", [' + keys.join(', ') + '])',
        ...keys.map((k) => {
          const max = k === 'hue' ? 180 : 100;
          const min = ['grain', 'fade', 'vignette', 'blur', 'denoise', 'sharpen'].includes(k) ? 0 : -max;
          return k + ' = ToneSlider("' + k + '", "' + ADJ_LABEL[k] + '", ' + min + ', ' + max + ')';
        }),
      ].join('\n'),
    );
  }

  function moveEffect(uid: string, delta: number) {
    const stack = [...studio.filters];
    const i = stack.findIndex((f) => f.uid === uid);
    if (i < 0 || stack[i].tool === 'lensCorrection') return;
    let j = i + delta;
    if (stack[j]?.tool === 'lensCorrection') j += delta;
    if (!stack[j]) return;
    [stack[i], stack[j]] = [stack[j], stack[i]];
    studio.filters = stack;
    studio.pushSnapshot('Reorder effects');
  }

  let rows = $derived.by((): EditRow[] => {
    const out: EditRow[] = [];
    const adj = studio.adjustments;
    const def = defaultAdjustments();

    // Light & colour sliders (and the chosen look) as one row
    const changed = Object.keys(ADJ_LABEL).filter((k) => (adj as any)[k] !== (def as any)[k]);
    const look = adj.presetId !== def.presetId ? LOOK_PRESETS.find((p) => p.id === adj.presetId)?.name : null;
    const flags = [adj.grayscale && 'B&W', adj.invert && 'Invert'].filter(Boolean) as string[];
    if (changed.length || look || flags.length) {
      const parts = changed.map((k) => `${ADJ_LABEL[k]} ${signed((adj as any)[k])}`);
      out.push({
        key: 'adjust',
        name: look ? `Look: ${look}` : 'Light & Colour',
        detail: [...flags, ...parts].slice(0, 4).join(' · ') + (changed.length + flags.length > 4 ? ' …' : ''),
        accent: '#fbbf24',
        open: openTones,
        remove: () => {
          studio.adjustments = defaultAdjustments();
          studio.pushSnapshot('Reset light & colour');
        },
        removeLabel: 'Reset',
      });
    }
    if (!same(studio.curves, defaultCurves())) {
      out.push({
        key: 'curves',
        name: 'Tone Curve',
        detail: 'Custom curve',
        accent: '#a3a3a3',
        open: () => {
          reviewControls(BUILTIN_OPENUI_PROGRAMS.curves);
        },
        remove: () => {
          studio.curves = defaultCurves();
          studio.pushSnapshot('Reset curves');
        },
        removeLabel: 'Reset',
      });
    }
    if (!same(studio.hslMixer, defaultHslMixer())) {
      out.push({
        key: 'hsl',
        name: 'Colour Mixer',
        detail: 'Hue / saturation / luminance by colour',
        accent: '#f472b6',
        open: () => {
          reviewControls(BUILTIN_OPENUI_PROGRAMS.colorlab);
        },
        remove: () => {
          studio.hslMixer = defaultHslMixer();
          studio.pushSnapshot('Reset colour mixer');
        },
        removeLabel: 'Reset',
      });
    }
    if (!same(studio.colorWheels, defaultColorWheels())) {
      out.push({
        key: 'wheels',
        name: 'Colour Grading',
        detail: 'Shadows / midtones / highlights',
        accent: '#818cf8',
        open: () => {
          reviewControls(BUILTIN_OPENUI_PROGRAMS.colorlab);
        },
        remove: () => {
          studio.colorWheels = defaultColorWheels();
          studio.pushSnapshot('Reset colour grading');
        },
        removeLabel: 'Reset',
      });
    }
    const t = studio.transform;
    if (!same(t, defaultTransform())) {
      const bits = [
        (t.w < 1 || t.h < 1) && 'cropped',
        t.straighten && `${t.straighten > 0 ? '+' : ''}${t.straighten}°`,
        t.rotation90 && `rotated ${t.rotation90 * 90}°`,
        t.flipH && 'flipped',
        t.flipV && 'flipped vertically',
      ].filter(Boolean);
      out.push({
        key: 'crop',
        name: 'Crop & Rotate',
        detail: bits.join(' · ') || 'changed',
        accent: '#38bdf8',
        open: () => {
          reviewControls(BUILTIN_OPENUI_PROGRAMS.crop);
          studio.activeTool = 'crop';
        },
        remove: () => {
          studio.transform = defaultTransform();
          studio.pushSnapshot('Reset crop');
        },
        removeLabel: 'Reset',
      });
    }

    // Effects & tools, in stack order
    const effects = studio.filters.filter((f) => f.tool !== 'lensCorrection');
    for (const f of [...studio.filters.filter((f) => f.tool === 'lensCorrection'), ...effects]) {
      const index = effects.findIndex((e) => e.uid === f.uid);
      const d = getFilterDef(f.tool);
      if (!d) continue;
      out.push({
        key: `tool:${f.uid}`,
        name: d.name,
        detail: [
          f.target === 'object'
            ? (studio.sceneObjects.find((o) => o.id === f.objectId)?.shortLabel ?? TARGET_LABEL.object)
            : TARGET_LABEL[f.target],
          ...d.params
            .filter((p) => !(p.type === 'number' && p.hidden))
            .slice(0, 3)
            .map((p) => {
              const v = f.params[p.key] ?? p.def;
              return `${p.label} ${p.type === 'number' ? `${Math.round(Number(v) * 100) / 100}${p.unit ?? ''}` : p.type === 'choice' ? (p.options.find((o) => o.value === v)?.label ?? v) : v}`;
            }),
          f.opacity < 100 && `${Math.round(f.opacity)}%`,
        ]
          .filter(Boolean)
          .join(' · '),
        accent: CATEGORY_META[d.category].accent,
        visible: f.enabled,
        earlier: index > 0 ? () => moveEffect(f.uid, -1) : undefined,
        later: index >= 0 && index < effects.length - 1 ? () => moveEffect(f.uid, 1) : undefined,
        toggle: () => studio.updateTool(f.tool, { enabled: !f.enabled }, `${f.enabled ? 'Hide' : 'Show'} ${d.name}`),
        open: () => {
          const id = f.target === 'photo' ? null : f.objectId;
          if (id && !studio.sceneObjects.some((o) => o.id === id)) {
            studio.showToast('This selection no longer exists', 'info', 2000);
            return;
          }
          reviewControls(
            f.tool === 'lensCorrection'
              ? BUILTIN_OPENUI_PROGRAMS.lens
              : buildToolConsole(f.tool, f.target, f.params as Record<string, number | string>),
            id ?? null,
          );
        },
        remove: () => studio.removeTool(f.tool),
        removeLabel: 'Remove',
      });
    }

    // Per-object edits
    const blank = defaultObjectEdit();
    for (const o of studio.sceneObjects) {
      if (same(o.localEdit, blank)) continue;
      const e = o.localEdit;
      const bits = [
        e.removed && 'removed',
        e.tintHex && e.tintStrength > 0 && 'tinted',
        (e.brightness || e.saturation || e.hue) && 'adjusted',
        e.shadows && 'shadows',
        e.skinSmoothing && 'skin softened',
        e.teethWhitening && 'teeth whitened',
        e.blur > 0 && 'blurred',
        (e.fxShadowOpacity ?? 0) > 0 && 'shadow',
        (e.fxGlowStrength ?? 0) > 0 && 'glow',
        (e.fxStrokeWidth ?? 0) > 0 && 'outline',
      ].filter(Boolean);
      out.push({
        key: `obj:${o.id}`,
        name: o.shortLabel,
        detail: bits.join(' · ') || 'edited',
        accent: '#34d399',
        open: () => reviewObject(o.id),
        remove: () => studio.updateObjectEdit(o.id, defaultObjectEdit(), `Reset ${o.shortLabel}`),
        removeLabel: 'Reset',
      });
    }

    // Sliders set on a mask
    for (const a of studio.localAdjustments) {
      const set = LOCAL_SLIDERS.filter((s) => a.adj[s.key] !== 0);
      if (!set.length) continue;
      const mask = a.objectId;
      out.push({
        key: `mask:${a.id}`,
        name: `${a.name} mask`,
        detail:
          set
            .slice(0, 4)
            .map((s) => `${s.label} ${signed(a.adj[s.key])}`)
            .join(' · ') + (set.length > 4 ? ' …' : ''),
        accent: '#f472b6',
        visible: a.visible,
        toggle: () =>
          studio.updateLocalAdjustment(a.id, { visible: !a.visible }, `${a.visible ? 'Hide' : 'Show'} ${a.name}`),
        open: () => {
          if (mask) activateMask(mask);
          studio.openSidePanel?.('masks');
        },
        remove: () => studio.updateLocalAdjustment(a.id, { adj: zeroLocalAdj() }, `Reset ${a.name}`),
        removeLabel: 'Reset',
      });
    }
    if (studio.retouchSpots.length) {
      const n = studio.retouchSpots.length;
      out.push({
        key: 'retouch',
        name: 'Retouch',
        detail: `${n} ${n === 1 ? 'spot' : 'spots'}`,
        accent: '#fca5a5',
        open: () => studio.openSidePanel?.('retouch'),
        remove: () => {
          studio.retouchSpots = [];
          studio.pushSnapshot('Remove retouching');
        },
        removeLabel: 'Remove',
      });
    }
    if (studio.liquify) {
      out.push({
        key: 'liquify',
        name: 'Liquify',
        detail: 'Pushed and reshaped',
        accent: '#67e8f9',
        open: () => {
          studio.activeTool = 'liquify';
        },
        remove: () => {
          studio.liquify = null;
          studio.pushSnapshot('Remove liquify');
        },
        removeLabel: 'Remove',
      });
    }

    // Layers, top first as in the Layers panel. Their values are edited there.
    for (const l of [...studio.layers].reverse()) {
      const what =
        l.kind === 'fill' && l.fill
          ? [
              FILL_LABEL[l.fill.type],
              l.fill.type === 'solid' ? l.fill.color : `${l.fill.color} → ${l.fill.color2}`,
            ].join(' ')
          : l.kind === 'adjust' && l.adjust
            ? `${adjustLabel(l.adjust.kind)} adjustment`
            : (LAYER_LABEL[l.kind] ?? 'Layer');
      const filters = (l.smartFilters ?? []).filter((f) => f.on).length;
      out.push({
        key: `layer:${l.id}`,
        name: l.name,
        detail: [
          what,
          l.maskDataUrl && l.maskEnabled && 'masked',
          `${Math.round(l.opacity)}%`,
          l.blendMode !== 'source-over' && l.blendMode,
          filters && `${filters} filter${filters > 1 ? 's' : ''}`,
        ]
          .filter(Boolean)
          .join(' · '),
        accent: '#a78bfa',
        visible: l.visible,
        toggle: () => {
          studio.updateLayer(l.id, { visible: !l.visible });
          studio.pushSnapshot(`${l.visible ? 'Hide' : 'Show'} ${l.name}`);
        },
        open: () => onLayer(l.id),
        remove: () => studio.deleteLayer(l.id),
        removeLabel: 'Delete',
      });
    }

    for (const t of studio.textLayers) {
      out.push({
        key: `txt:${t.id}`,
        name: 'Text',
        detail: (t.visible ? '' : 'hidden · ') + textLabel(t),
        accent: '#f5f5f4',
        open: () => {
          studio.activeTextId = t.id;
          studio.openSidePanel?.('text');
        },
        remove: () => studio.removeTextLayer(t.id),
        removeLabel: 'Delete',
      });
    }

    return out;
  });

  let open = $state(false);
</script>

<section class="flex max-h-[42%] shrink-0 flex-col border-y border-[#28282d]" aria-label="Active effects">
  <button
    type="button"
    aria-expanded={open}
    onclick={() => (open = !open)}
    class="flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-left hover:bg-[#222228] transition-colors cursor-pointer"
  >
    <span class="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[#c8c8d2]">Active effects</span>
    <svg
      class="h-2.5 w-2.5 text-[#7e7e8c] transition-transform duration-150 {open ? '' : '-rotate-90'}"
      viewBox="0 0 10 10"
      fill="currentColor"
    >
      <path d="M2 3l3 4 3-4H2z" />
    </svg>
    <span class="ml-auto font-mono text-[10px] {rows.length ? 'text-[#90c2ff]' : 'text-[#83838d]'}">{rows.length}</span>
  </button>

  {#if open}
    <div class="min-h-0 overflow-y-auto px-2 pb-2.5">
      {#if studio.aiTurns.some((t) => t.program)}
        <details class="mb-2 text-[11px]">
          <summary class="cursor-pointer py-2 text-[#96c8ff]">Previous AI panels</summary>
          {#each [...studio.aiTurns].reverse().filter((t) => t.program) as turn (turn.id)}
            <button
              type="button"
              class="block w-full truncate text-left px-2 py-1.5 hover:bg-white/10 cursor-pointer"
              title={turn.label}
              onclick={() => {
                studio.wikiEntryId = null;
                showTurn(turn.id);
              }}
            >
              {turn.title || turn.label}
            </button>
          {/each}
        </details>
      {/if}
      {#if rows.length === 0}
        <p class="px-1 text-[11px] text-[#9696a0]">No active effects</p>
      {:else}
        <ul class="space-y-1">
          {#each rows as r (r.key)}
            <li class="group flex items-center gap-2 rounded-none bg-[#1d1d20] pl-1.5 pr-1 py-1 hover:bg-[#232327]">
              {#if r.toggle}
                <button
                  type="button"
                  onclick={r.toggle}
                  title={r.visible ? 'Hide' : 'Show'}
                  aria-label={r.visible ? `Hide ${r.name}` : `Show ${r.name}`}
                  class="grid h-6 w-6 shrink-0 place-items-center rounded-none cursor-pointer {r.visible
                    ? 'text-[#e6e6e6]'
                    : 'text-[#5c5c62]'} hover:bg-white/5"
                >
                  <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                    <path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" />
                    {#if r.visible}<circle cx="8" cy="8" r="2" />{:else}<path
                        d="M2.5 13.5l11-11"
                        stroke-linecap="round"
                      />{/if}
                  </svg>
                </button>
              {:else}
                <span class="grid h-6 w-6 shrink-0 place-items-center">
                  <span class="h-2 w-2 rounded-full" style="background: {r.accent}"></span>
                </span>
              {/if}
              <button
                type="button"
                onclick={() => {
                  studio.wikiEntryId = null;
                  r.open?.();
                }}
                class="min-w-0 flex-1 text-left cursor-pointer"
              >
                <span
                  class="block truncate text-[11px] {r.visible === false
                    ? 'text-[#76767c] line-through'
                    : 'text-[#ececec]'}"
                >
                  {r.name}
                </span>
                <span class="block truncate text-[10px] text-[#86868c]">{r.detail}</span>
              </button>
              {#if r.earlier || r.later}
                <button
                  type="button"
                  title="Apply earlier"
                  aria-label="Apply {r.name} earlier"
                  disabled={!r.earlier}
                  class="h-6 w-5 cursor-pointer disabled:opacity-20 hover:bg-white/10"
                  onclick={r.earlier}
                >
                  &uarr;
                </button>
                <button
                  type="button"
                  title="Apply later"
                  aria-label="Apply {r.name} later"
                  disabled={!r.later}
                  class="h-6 w-5 cursor-pointer disabled:opacity-20 hover:bg-white/10"
                  onclick={r.later}
                >
                  &darr;
                </button>
              {/if}
              <button
                type="button"
                onclick={r.remove}
                title={r.removeLabel}
                aria-label="{r.removeLabel} {r.name}"
                class="h-6 shrink-0 rounded-none w-5 text-[15px] text-[#9999a4] hover:bg-[#3a2323] hover:text-red-200 cursor-pointer"
              >
                &times;
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</section>
