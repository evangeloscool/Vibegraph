<!--
  Presets & LUTs panel.
  - LUT looks: built-in looks plus imported .cube files, shown on a thumbnail of your photo.
    Click to apply (one LUT at a time); Strength slider; export / delete imported ones.
  - My presets: save the current edits (choose which parts), apply with an Amount, hover to
    preview, apply to every selected photo, folders, favourites, rename, update, import/export.
-->
<script lang="ts">
  import { studio } from '../../studio.svelte';
  import { SETTING_GROUPS, DEFAULT_COPY_GROUPS, filmstrip, type SettingGroup } from '../../batch/filmstrip.svelte';
  import {
    addLut,
    applyLut,
    builtInLuts,
    cubeText,
    listLuts,
    parseLutFile,
    removeLut,
    type CubeLut,
  } from '../../color/lut';
  import {
    applyPreset,
    deletePreset,
    endPresetPreview,
    importPresetFile,
    overwritePreset,
    presetFileJson,
    presets,
    previewPreset,
    savePreset,
    updatePreset,
    type UserPreset,
  } from '../../presets/presets.svelte';

  let amount = $state(100);
  let lutVersion = $state(0);
  let saving = $state(false);
  let newName = $state('');
  let newFolder = $state('');
  let newGroups = $state<SettingGroup[]>([...DEFAULT_COPY_GROUPS]);
  let query = $state('');
  let renaming = $state<string | null>(null);
  let menuFor = $state<string | null>(null);
  let lutInput = $state<HTMLInputElement | null>(null);
  let presetInput = $state<HTMLInputElement | null>(null);

  let lutInst = $derived(studio.filters.find((f) => f.tool === 'lut'));
  let builtins = builtInLuts();
  let imported = $derived.by(() => {
    void lutVersion;
    return listLuts();
  });
  let selCount = $derived(filmstrip.selected.length);

  let shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const list = presets.list.filter(
      (p) => !q || p.name.toLowerCase().includes(q) || p.group.toLowerCase().includes(q),
    );
    return [...list].sort(
      (a, b) =>
        Number(!!b.favourite) - Number(!!a.favourite) || a.group.localeCompare(b.group) || a.created - b.created,
    );
  });
  let folders = $derived([...new Set(shown.map((p) => p.group))]);
  let allFolders = $derived([...new Set(presets.list.map((p) => p.group).filter(Boolean))]);

  // --- LUT thumbnails: the open photo, small, through each LUT ------------
  let baseThumb = $state<ImageData | null>(null);
  const thumbCache = new Map<string, string>();
  $effect(() => {
    void studio.uploadedImageUrl;
    thumbCache.clear();
    const url = studio.uploadedImageUrl;
    if (!url) {
      baseThumb = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      const k = 72 / Math.max(img.naturalWidth, img.naturalHeight);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, c.width, c.height);
      baseThumb = ctx.getImageData(0, 0, c.width, c.height);
    };
    img.src = url;
  });
  function lutThumb(l: CubeLut): string | null {
    const b = baseThumb;
    if (!b) return null;
    const hit = thumbCache.get(l.id);
    if (hit) return hit;
    const out = applyLut(b.data, l);
    const c = document.createElement('canvas');
    c.width = b.width;
    c.height = b.height;
    c.getContext('2d')!.putImageData(new ImageData(out as Uint8ClampedArray<ArrayBuffer>, b.width, b.height), 0, 0);
    const url = c.toDataURL('image/jpeg', 0.8);
    thumbCache.set(l.id, url);
    return url;
  }

  async function importLuts(files: FileList | null) {
    if (!files) return;
    let ok = 0;
    let last: CubeLut | null = null;
    for (const f of Array.from(files)) {
      try {
        const l = parseLutFile(await f.text(), f.name);
        if (!addLut(l)) studio.showToast(`${l.name}: storage full, kept until you close Vibegraph`, 'info', 2600);
        last = l;
        ok++;
      } catch (err) {
        studio.showToast(`${f.name}: ${(err as Error).message}`, 'error', 3000);
      }
    }
    lutVersion++;
    if (last && studio.hasImage) studio.setLut(last.id, last.name);
    if (ok) studio.showToast(`Imported ${ok} LUT${ok > 1 ? 's' : ''}`, 'success', 1600);
  }

  function download(name: string, text: string, mime: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function pickLut(l: CubeLut) {
    if (!studio.hasImage) return;
    if (lutInst?.lutId === l.id) studio.setLut(null);
    else studio.setLut(l.id, l.name);
  }

  function doSave() {
    if (!newGroups.length) {
      studio.showToast('Choose at least one part to save', 'info', 1600);
      return;
    }
    if (savePreset(newName || `Preset ${presets.list.length + 1}`, newGroups, newFolder)) {
      saving = false;
      newName = '';
    }
  }

  async function importPresets(files: FileList | null) {
    if (!files) return;
    let n = 0;
    for (const f of Array.from(files)) {
      try {
        n += importPresetFile(await f.text());
      } catch {
        studio.showToast(`${f.name} is not a Vibegraph preset file`, 'error', 2400);
      }
    }
    lutVersion++;
    if (n) studio.showToast(`Imported ${n} preset${n > 1 ? 's' : ''}`, 'success', 1600);
  }

  const groupLabel = (p: UserPreset) =>
    p.groups.map((g) => SETTING_GROUPS.find((s) => s.id === g)?.label.split(' ')[0] ?? g).join(' · ');
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-4 text-[11px] text-[#cfcfcf]"
  onpointerleave={() => endPresetPreview()}
>
  {#if !studio.hasImage}
    <p class="text-[#8a8a8a]">Open a photo to use presets and LUTs.</p>
  {/if}

  <!-- LUT looks -->
  <section class="space-y-2">
    <div class="flex items-center justify-between">
      <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a8a]">LUT looks</h3>
      <button
        type="button"
        onclick={() => lutInput?.click()}
        class="rounded-none bg-[#26262a] px-2 py-0.5 text-[10px] hover:bg-[#303035] cursor-pointer"
      >
        Import .cube…
      </button>
      <input
        bind:this={lutInput}
        type="file"
        accept=".cube,.3dl,.look"
        multiple
        class="hidden"
        onchange={(e) => {
          void importLuts((e.currentTarget as HTMLInputElement).files);
          (e.currentTarget as HTMLInputElement).value = '';
        }}
      />
    </div>

    {#if lutInst}
      {@const cur = [...builtins, ...imported].find((l) => l.id === lutInst?.lutId)}
      <div class="rounded-none border border-[#3a3a3a] bg-[#1f1f1f] px-2 py-1.5 space-y-1">
        <div class="flex items-center gap-2">
          <span class="font-medium text-white truncate">{cur?.name ?? 'Missing LUT'}</span>
          <button
            type="button"
            onclick={() =>
              studio.updateTool('lut', { enabled: !lutInst!.enabled }, lutInst!.enabled ? 'Hide LUT' : 'Show LUT')}
            class="ml-auto text-[10px] {lutInst.enabled ? 'text-[#9cc8ff]' : 'text-[#6a6a6a]'} cursor-pointer"
          >
            {lutInst.enabled ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            onclick={() => studio.setLut(null)}
            class="text-[10px] text-[#9a9a9a] hover:text-red-200 cursor-pointer"
          >
            Remove
          </button>
        </div>
        <div class="flex items-center gap-2">
          <span class="w-14 text-[#9a9a9a]">Strength</span>
          <input
            type="range"
            class="studio-range flex-1"
            min="0"
            max="100"
            value={lutInst.opacity}
            oninput={(e) => studio.updateTool('lut', { opacity: Number((e.currentTarget as HTMLInputElement).value) })}
            onchange={() => studio.commitTool('lut')}
          />
          <span class="w-9 text-right font-mono text-[10px]">{Math.round(lutInst.opacity)}%</span>
        </div>
        {#if !cur}<p class="text-[10px] text-[#d8b26a]">
            This LUT isn't on this computer. Import the .cube file again.
          </p>{/if}
      </div>
    {/if}

    {#snippet lutTile(l: CubeLut, mine: boolean)}
      {@const thumb = lutThumb(l)}
      <div class="group relative">
        <button
          type="button"
          disabled={!studio.hasImage}
          onclick={() => pickLut(l)}
          title="{l.name} ({l.dim === 3 ? `${l.size}³` : `1D ${l.size}`})"
          class="block w-full overflow-hidden rounded-none border text-left cursor-pointer disabled:cursor-default {lutInst?.lutId ===
          l.id
            ? 'border-[#fff3b0]'
            : 'border-[#333] hover:border-[#666]'}"
        >
          <div class="aspect-[4/3] bg-[#141414]">
            {#if thumb}<img src={thumb} alt="" class="h-full w-full object-cover" />{/if}
          </div>
          <div class="truncate px-1 py-0.5 text-[10px] {lutInst?.lutId === l.id ? 'text-[#fff3b0]' : 'text-[#bdbdbd]'}">
            {l.name}
          </div>
        </button>
        {#if mine}
          <div class="absolute right-0.5 top-0.5 hidden gap-0.5 group-hover:flex">
            <button
              type="button"
              title="Save as .cube"
              onclick={() => download(`${l.name}.cube`, cubeText(l), 'text/plain')}
              class="rounded-none bg-black/70 px-1 text-[10px] cursor-pointer"
            >
              ⤓
            </button>
            <button
              type="button"
              title="Delete LUT"
              onclick={() => {
                if (lutInst?.lutId === l.id) studio.setLut(null);
                removeLut(l.id);
                lutVersion++;
              }}
              class="rounded-none bg-black/70 px-1 text-[10px] hover:text-red-300 cursor-pointer"
            >
              ✕
            </button>
          </div>
        {/if}
      </div>
    {/snippet}

    <div class="grid grid-cols-3 gap-1.5">
      {#each builtins as l (l.id)}{@render lutTile(l, false)}{/each}
      {#each imported as l (l.id)}{@render lutTile(l, true)}{/each}
    </div>
    <p class="text-[10px] text-[#7a7a7a]">
      Works with .cube LUTs from Resolve, Premiere, Photoshop and LUT packs. Imported LUTs are kept, and saved inside
      projects that use them.
    </p>
  </section>

  <!-- My presets -->
  <section class="space-y-2">
    <div class="flex items-center justify-between">
      <h3 class="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a8a]">My presets</h3>
      <div class="flex gap-1">
        <button
          type="button"
          onclick={() => presetInput?.click()}
          title="Import .vibegraphpreset"
          class="rounded-none bg-[#26262a] px-2 py-0.5 text-[10px] hover:bg-[#303035] cursor-pointer"
        >
          Import
        </button>
        <button
          type="button"
          disabled={!presets.list.length}
          onclick={() => download('my-presets.vibegraphpreset', presetFileJson(presets.list), 'application/json')}
          title="Export all presets"
          class="rounded-none bg-[#26262a] px-2 py-0.5 text-[10px] hover:bg-[#303035] disabled:opacity-40 cursor-pointer"
        >
          Export all
        </button>
        <input
          bind:this={presetInput}
          type="file"
          accept=".vibegraphpreset,.vibergraphpreset,.json"
          multiple
          class="hidden"
          onchange={(e) => {
            void importPresets((e.currentTarget as HTMLInputElement).files);
            (e.currentTarget as HTMLInputElement).value = '';
          }}
        />
      </div>
    </div>

    {#if !saving}
      <button
        type="button"
        disabled={!studio.hasImage}
        onclick={() => (saving = true)}
        class="w-full rounded-none bg-[#2680eb] px-2 py-1.5 font-medium text-white hover:bg-[#3b8ff5] disabled:opacity-40 cursor-pointer"
      >
        + Save current edits as preset
      </button>
    {:else}
      <div class="rounded-none border border-[#3a3a3a] bg-[#1f1f1f] p-2 space-y-1.5">
        <!-- svelte-ignore a11y_autofocus -->
        <input
          autofocus
          bind:value={newName}
          placeholder="Preset name"
          onkeydown={(e) => e.key === 'Enter' && doSave()}
          class="w-full rounded-none border border-[#3a3a3a] bg-[#151515] px-2 py-1 text-[11px] outline-none focus:border-[#2680eb]"
        />
        <input
          bind:value={newFolder}
          list="preset-folders"
          placeholder="Folder (optional)"
          class="w-full rounded-none border border-[#3a3a3a] bg-[#151515] px-2 py-1 text-[11px] outline-none focus:border-[#2680eb]"
        />
        <datalist id="preset-folders">
          {#each allFolders as f (f)}<option value={f}></option>{/each}
        </datalist>
        <div class="text-[10px] text-[#9a9a9a]">Include:</div>
        <div class="grid grid-cols-2 gap-x-2 gap-y-0.5">
          {#each SETTING_GROUPS as g (g.id)}
            <label class="flex items-center gap-1 text-[10px] cursor-pointer">
              <input
                type="checkbox"
                checked={newGroups.includes(g.id)}
                onchange={(e) =>
                  (newGroups = (e.currentTarget as HTMLInputElement).checked
                    ? [...newGroups, g.id]
                    : newGroups.filter((x) => x !== g.id))}
              />
              {g.label}
            </label>
          {/each}
        </div>
        <div class="flex gap-1 pt-0.5">
          <button
            type="button"
            onclick={doSave}
            class="flex-1 rounded-none bg-[#2680eb] px-2 py-1 text-white hover:bg-[#3b8ff5] cursor-pointer"
          >
            Save
          </button>
          <button
            type="button"
            onclick={() => (saving = false)}
            class="rounded-none bg-[#26262a] px-2 py-1 hover:bg-[#303035] cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    {/if}

    {#if presets.list.length}
      <div class="flex items-center gap-2">
        <span class="w-14 text-[#9a9a9a]" title="How strongly a preset is applied (sliders and effect strength)">
          Amount
        </span>
        <input type="range" class="studio-range flex-1" min="0" max="150" bind:value={amount} />
        <span class="w-9 text-right font-mono text-[10px]">{amount}%</span>
      </div>
      {#if presets.list.length > 6}
        <input
          bind:value={query}
          placeholder="Search presets"
          class="w-full rounded-none border border-[#333] bg-[#151515] px-2 py-1 text-[11px] outline-none focus:border-[#2680eb]"
        />
      {/if}
      <p class="text-[10px] text-[#7a7a7a]">
        Hover to preview, click to apply{selCount > 1 ? ` to the ${selCount} selected photos` : ''}.
      </p>

      {#each folders as folder (folder)}
        {#if folder}<div class="pt-1 text-[10px] font-semibold text-[#8a8a8a]">{folder}</div>{/if}
        {#each shown.filter((p) => p.group === folder) as p (p.id)}
          <div
            class="group relative flex items-center gap-2 rounded-none border border-[#2c2c2c] bg-[#1c1c1c] p-1 hover:border-[#555]"
          >
            <button
              type="button"
              disabled={!studio.hasImage}
              onpointerenter={() => previewPreset(p, amount / 100)}
              onpointerleave={() => endPresetPreview()}
              onclick={() => applyPreset(p, amount / 100)}
              class="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer disabled:cursor-default"
            >
              <div class="h-9 w-12 shrink-0 overflow-hidden rounded-none bg-[#141414]">
                {#if p.thumb}<img src={p.thumb} alt="" class="h-full w-full object-cover" />{/if}
              </div>
              <div class="min-w-0">
                {#if renaming === p.id}
                  <!-- svelte-ignore a11y_autofocus -->
                  <input
                    autofocus
                    value={p.name}
                    onclick={(e) => e.stopPropagation()}
                    onkeydown={(e) => {
                      if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
                      if (e.key === 'Escape') renaming = null;
                    }}
                    onblur={(e) => {
                      updatePreset(p.id, { name: (e.currentTarget as HTMLInputElement).value.trim() || p.name });
                      renaming = null;
                    }}
                    class="w-full rounded-none border border-[#2680eb] bg-[#151515] px-1 text-[11px] outline-none"
                  />
                {:else}
                  <div class="truncate text-[11px] text-white">{p.favourite ? '★ ' : ''}{p.name}</div>
                {/if}
                <div class="truncate text-[9px] text-[#7a7a7a]">{groupLabel(p)}</div>
              </div>
            </button>
            <button
              type="button"
              title="More"
              onclick={() => (menuFor = menuFor === p.id ? null : p.id)}
              class="rounded-none px-1.5 text-[#8a8a8a] hover:bg-[#2a2a2a] hover:text-white cursor-pointer"
            >
              ⋯
            </button>
            {#if menuFor === p.id}
              <div
                class="absolute right-1 top-full z-30 mt-0.5 w-44 rounded-none border border-[#3a3a3a] bg-[#202024] py-1 shadow-xl"
              >
                {#each [['Favourite', () => updatePreset( p.id, { favourite: !p.favourite } ), p.favourite ? 'Unfavourite' : 'Favourite'], ['Rename', () => (renaming = p.id), 'Rename'], ['Folder', () => {
                      const f = prompt('Folder name (empty for none)', p.group);
                      if (f !== null) updatePreset(p.id, { group: f.trim() });
                    }, 'Move to folder…'], ['Update', () => overwritePreset(p.id), 'Update with current edits'], ['Export', () => download(`${p.name}.vibegraphpreset`, presetFileJson( [p] ), 'application/json'), 'Export…'], ['Delete', () => {
                      if (confirm(`Delete preset "${p.name}"?`)) deletePreset(p.id);
                    }, 'Delete']] as [id, fn, label] (id)}
                  <button
                    type="button"
                    onclick={() => {
                      menuFor = null;
                      (fn as () => void)();
                    }}
                    class="block w-full px-2.5 py-1 text-left text-[11px] hover:bg-[#2c2c32] cursor-pointer {id ===
                    'Delete'
                      ? 'text-red-300'
                      : ''}"
                  >
                    {label}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      {/each}
    {:else}
      <p class="text-[10px] text-[#7a7a7a]">
        Edit a photo the way you like, then save it here as a one-click look. You choose which parts it carries
        (sliders, curves, effects, LUT, crop…).
      </p>
    {/if}
  </section>
</div>
