<script lang="ts">
  import { windowGrip } from '../windowGrip';
  import { saveFile } from '../../io/saveFile';
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  import { studio } from '../../studio.svelte';
  import { COLOR_PROFILES, formatSupportsProfile, type ColorProfileId } from '../../color/iccProfiles';
  import { convertRgb16, encodePng16, encodeTiff16 } from '../../color/encode16';

  type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/tiff';
  type ExportScaleMode = 'native' | '2k' | 'half';
  type ExportScope = 'full' | 'cutout';

  let format = $state<ExportFormat>('image/png');
  let quality = $state<number>(92);
  let scaleMode = $state<ExportScaleMode>('native');
  let scope = $state<ExportScope>('full');
  let profile = $state<ColorProfileId>((localStorage.getItem('vibegraph.exportProfile') as ColorProfileId) || 'srgb');
  $effect(() => localStorage.setItem('vibegraph.exportProfile', profile));
  let filename = $state<string>('vibegraph-edit');
  let matte = $state('checker');
  let previewUrl = $state<string>('');
  let outWidth = $state<number>(960);
  let outHeight = $state<number>(640);
  let estimatedBytes = $state<number>(0);
  /** PNG: 8 or 16 bits per channel. TIFF is always 16. */
  let pngBits = $state<8 | 16>(Number(localStorage.getItem('vibegraph.exportPngBits')) === 16 ? 16 : 8);
  $effect(() => localStorage.setItem('vibegraph.exportPngBits', String(pngBits)));
  let tiffCompress = $state(true);
  let exporting = $state(false);
  let is16 = $derived(scope === 'full' && (format === 'image/tiff' || (format === 'image/png' && pngBits === 16)));

  let canCutout = $derived(Boolean(studio.selectedObject?.maskDataUrl));

  $effect(() => {
    if (!studio.exportOpen) return;
    if (!canCutout) scope = 'full';
    const stem = studio.documentName?.replace(/\.[a-z0-9]+$/i, '').trim() || 'Untitled';
    filename = stem + (scope === 'cutout' ? '-cutout' : '-edited');
  });

  $effect(() => {
    if (!studio.exportOpen || !studio.exportReady()) {
      previewUrl = '';
      return;
    }
    // TIFF / 16-bit PNG: preview with an 8-bit PNG; the real file is made on Export
    const mime = scope === 'cutout' || format === 'image/tiff' ? 'image/png' : format;
    previewUrl = '';
    if (scope === 'cutout' && !canCutout) return;
    const opts = {
      mime,
      quality: quality / 100,
      scaleMode,
      cutoutObjectId: scope === 'cutout' ? studio.selectedObjectId : null,
      profile,
    };
    const [sixteen, plainTiff] = [is16, format === 'image/tiff' && !tiffCompress];
    let stale = false;
    // A moment's pause, so dragging the quality slider doesn't make a file for every step
    const timer = setTimeout(async () => {
      const res = await studio.exportImage?.(opts);
      if (stale || !res?.dataUrl) return;
      previewUrl = res.dataUrl;
      outWidth = res.width;
      outHeight = res.height;
      const b64Len = res.dataUrl.length - (res.dataUrl.indexOf('base64,') + 7);
      let bytes = Math.max(0, Math.round((b64Len * 3) / 4));
      // 16-bit files are roughly twice an 8-bit PNG (uncompressed TIFF: 6 bytes a pixel)
      if (sixteen) bytes = plainTiff ? res.width * res.height * 6 : bytes * 2;
      estimatedBytes = bytes;
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  const formats = [
    ['image/png', 'PNG'],
    ['image/jpeg', 'JPEG'],
    ['image/webp', 'WebP'],
    ['image/tiff', 'TIFF'],
  ] as const;
  const scales = [
    ['native', '100%'],
    ['2k', 'Fit 2K'],
    ['half', '50%'],
  ] as const;
  const profiles = COLOR_PROFILES.map((p) => [p.id, p.label.replace(' (1998)', ''), p.hint] as const);

  async function downloadFile() {
    if (exporting || !studio.exportReady() || !previewUrl) return;
    exporting = true;
    try {
      const ext =
        scope === 'cutout'
          ? 'png'
          : format === 'image/tiff'
            ? 'tif'
            : format === 'image/jpeg'
              ? 'jpg'
              : format.split('/')[1];
      let data: Blob | string = previewUrl;
      let reduced = false;
      if (is16) {
        const res = await studio.exportImage?.({ scaleMode, profile, bits16: true });
        if (!res?.rgb16) throw new Error('Nothing to export');
        convertRgb16(res.rgb16, profile);
        reduced = !res.precise;
        data =
          format === 'image/tiff'
            ? await encodeTiff16(res.rgb16, res.width, res.height, profile, tiffCompress)
            : await encodePng16(res.rgb16, res.width, res.height, profile);
      }
      const saved = await saveFile(filename + '.' + ext, data);
      if (!saved) return;
      studio.exportOpen = false;
      studio.showToast('Exported ' + saved + (reduced ? ' (8-bit colour grade)' : ''), 'success', 2500);
    } catch (err) {
      studio.showToast('Export failed: ' + String(err), 'error', 3200);
    } finally {
      exporting = false;
    }
  }
</script>

{#if studio.exportOpen}
  <div class="fixed inset-0 z-50 grid place-items-center" role="dialog" aria-modal="true" aria-label="Export">
    <div class="export studio-dialog">
      <header use:windowGrip>
        <h2>Export</h2>
        <button aria-label="Close" disabled={exporting} onclick={() => (studio.exportOpen = false)}>&times;</button>
      </header>
      <div class="body">
        <div class="preview">
          <div class="canvas-checker">
            {#if previewUrl}
              <img
                src={previewUrl}
                alt="Export preview"
                style:background-color={scope === 'cutout' && matte !== 'checker' ? matte : 'transparent'}
              />
            {:else}
              <span role="status">Making the preview…</span>
            {/if}
          </div>
          <div class="meta">
            <span>{outWidth} &times; {outHeight} px</span><span>{is16 ? '~' : ''}{formatBytes(estimatedBytes)}</span>
          </div>
          {#if scope === 'cutout'}
            <PanelSwitch
              label="Preview background"
              options={[
                ['checker', 'Grid'],
                ['black', 'Black'],
                ['white', 'White'],
              ]}
              value={matte}
              choose={(v) => (matte = v)}
            />
          {/if}
        </div>
        <fieldset disabled={exporting}>
          {#if canCutout}
            <PanelSwitch
              label="Export area"
              options={[
                ['full', 'Full photo'],
                ['cutout', 'Cutout PNG'],
              ] as const}
              value={scope}
              choose={(v) => (scope = v)}
            />
          {/if}
          {#if scope === 'full'}
            <div>Format</div>
            <PanelSwitch label="Format" options={formats} value={format} choose={(v) => (format = v)} />
            {#if format === 'image/png'}
              <div>Bit depth</div>
              <PanelSwitch
                label="Bit depth"
                options={[
                  [8, '8-bit'],
                  [16, '16-bit'],
                ] as const}
                value={pngBits}
                choose={(v) => (pngBits = v)}
              />
            {:else if format === 'image/tiff'}
              <label><input type="checkbox" bind:checked={tiffCompress} /> Compress TIFF (16-bit)</label>
            {:else}
              <div class="meta">Quality <span>{quality}%</span></div>
              <input
                aria-label="Quality"
                type="range"
                min="15"
                max="100"
                bind:value={quality}
                class="studio-range w-full"
              />
            {/if}
          {/if}
          <div>Resolution</div>
          <PanelSwitch label="Resolution" options={scales} value={scaleMode} choose={(v) => (scaleMode = v)} />
          {#if formatSupportsProfile(scope === 'cutout' ? 'image/png' : format) || format === 'image/tiff'}
            <div>Colour profile</div>
            <PanelSwitch label="Colour profile" options={profiles} value={profile} choose={(v) => (profile = v)} />
          {:else}
            <div class="meta">Colour profile <span>sRGB</span></div>
          {/if}
        </fieldset>
      </div>
      <footer>
        <button disabled={exporting} onclick={() => (studio.exportOpen = false)}>Cancel</button>
        <button class="primary" onclick={downloadFile} disabled={exporting || !previewUrl || !studio.exportReady()}>
          {exporting ? 'Exporting\u2026' : 'Export\u2026'}
        </button>
      </footer>
    </div>
  </div>
{/if}

<style>
  .export {
    width: min(720px, 96vw);
  }
  .body {
    display: grid;
    grid-template-columns: 1.35fr 1fr;
  }
  .preview {
    padding: 14px;
    background: #101012;
    border-right: 1px solid #28282d;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .canvas-checker {
    display: grid;
    place-items: center;
    min-height: 246px;
    flex: 1;
    padding: 12px;
    border: 1px solid #27272c;
  }
  img {
    max-width: 100%;
    max-height: min(350px, 50vh);
    object-fit: contain;
  }
  .meta {
    display: flex;
    justify-content: space-between;
    font-variant-numeric: tabular-nums;
  }
  .meta span:last-child {
    color: #90c2ff;
  }
  fieldset {
    padding: 14px;
    min-width: 0;
  }
  fieldset > div {
    margin-bottom: 5px;
  }
  fieldset > div:not(:first-child),
  label {
    margin-top: 14px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  @media (max-width: 600px) {
    .body {
      grid-template-columns: 1fr;
    }
    .canvas-checker {
      min-height: 110px;
    }
    img {
      max-height: 24vh;
    }
  }
</style>
