import { GEMINI_IMAGE } from './modelDefaults';
import { alphaToMask } from '../util/canvas';
import { aiErrorText } from './aiError';
import { compatibleEdit } from './compatible';
import { inpaintAlpha } from './inpaintAlpha';
/**
 * Image-generating AI calls: Nano Banana (Gemini image edit) in the desktop app and the browser,
 * and the generic model pass used by inpainting/backdrop tools.
 */
import { invoke } from '@tauri-apps/api/core';
import { buildObjectBinaryMask } from '../render/canvasEngine';
import { getDecodedMaskForObject } from '../selection/maskOverlay';
import { buildSoftProtectionMaskUrl } from '../selection/maskOps';
import { defaultLayerTransform, studio, type StudioLayer } from '../studio.svelte';
import { isTauriRuntime, stripDataUrlPrefix } from './runtime';
import { locateTargetWithVision } from './visionLocate';
import { commitSelection, maskDims, type ContentMask } from '../selection/classicSelect';
import { releaseMask } from '../selection/masks';

/** The opened photo without layers or text, and its transparency as a mask if it has any. */
async function buildCleanBasePhoto(): Promise<{
  imageBase64: string;
  baseAlphaMaskUrl: string | null;
} | null> {
  const url = studio.uploadedImageUrl;
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const maxSide = 1024;
    const k = Math.min(1, maxSide / Math.max(1, img.naturalWidth, img.naturalHeight));
    const w = Math.max(32, Math.round(img.naturalWidth * k));
    const h = Math.max(32, Math.round(img.naturalHeight * k));

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    let transparentCount = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 245) transparentCount++;
    }
    const hasAlpha = transparentCount > w * h * 0.01;

    let baseAlphaMaskUrl: string | null = null;
    if (hasAlpha) {
      const mc = document.createElement('canvas');
      mc.width = w;
      mc.height = h;
      const mctx = mc.getContext('2d')!;
      const md = mctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const o = i * 4;
        md.data[o] = 255;
        md.data[o + 1] = 255;
        md.data[o + 2] = 255;
        md.data[o + 3] = data[o + 3];
      }
      mctx.putImageData(md, 0, 0);
      baseAlphaMaskUrl = mc.toDataURL('image/png');
    }

    return {
      imageBase64: c.toDataURL('image/png'),
      baseAlphaMaskUrl,
    };
  } catch {
    return null;
  }
}

/** Overlap of two masks. */
async function intersectMaskUrls(urlA: string, urlB: string): Promise<string> {
  const [imgA, imgB] = await Promise.all(
    [urlA, urlB].map(async (u) => {
      const img = new Image();
      img.src = u;
      await img.decode();
      return img;
    }),
  );
  const w = Math.max(imgA.naturalWidth, imgB.naturalWidth, 64);
  const h = Math.max(imgA.naturalHeight, imgB.naturalHeight, 64);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(imgA, 0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(imgB, 0, 0, w, h);
  return c.toDataURL('image/png');
}

/**
 * Compares the photo before and after an image model added something. If only part of it changed, that
 * part is returned as a mask, so the new thing becomes a layer that can be moved.
 */
async function extractDiffCutoutMask(
  beforeUrl: string,
  afterUrl: string,
): Promise<{ maskDataUrl: string; bounds: { x: number; y: number; w: number; h: number } } | null> {
  try {
    const [imgA, imgB] = await Promise.all(
      [beforeUrl, afterUrl].map(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        return img;
      }),
    );
    const maxSide = 768;
    const k = Math.min(1, maxSide / Math.max(1, imgA.naturalWidth, imgA.naturalHeight));
    const w = Math.max(64, Math.round(imgA.naturalWidth * k));
    const h = Math.max(64, Math.round(imgA.naturalHeight * k));

    const cA = document.createElement('canvas');
    cA.width = w;
    cA.height = h;
    const ctxA = cA.getContext('2d', { willReadFrequently: true })!;
    ctxA.drawImage(imgA, 0, 0, w, h);
    const dA = ctxA.getImageData(0, 0, w, h).data;

    const cB = document.createElement('canvas');
    cB.width = w;
    cB.height = h;
    const ctxB = cB.getContext('2d', { willReadFrequently: true })!;
    ctxB.drawImage(imgB, 0, 0, w, h);
    const dB = ctxB.getImageData(0, 0, w, h).data;

    const rawMask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const p = row + x;
        const o = p * 4;
        const dr = Math.abs(dB[o] - dA[o]);
        const dg = Math.abs(dB[o + 1] - dA[o + 1]);
        const db = Math.abs(dB[o + 2] - dA[o + 2]);
        const diff = dr * 0.3 + dg * 0.59 + db * 0.11 + Math.max(dr, dg, db) * 0.35;
        if (diff > 36) rawMask[p] = 1;
      }
    }

    // Erode by 2 px: recompression shifts edges everywhere
    const eroded = new Uint8Array(w * h);
    for (let y = 2; y < h - 2; y++) {
      const row = y * w;
      for (let x = 2; x < w - 2; x++) {
        const p = row + x;
        if (!rawMask[p]) continue;
        if (
          rawMask[p - 1] &&
          rawMask[p + 1] &&
          rawMask[p - w] &&
          rawMask[p + w] &&
          rawMask[p - 2] &&
          rawMask[p + 2] &&
          rawMask[p - 2 * w] &&
          rawMask[p + 2 * w]
        ) {
          eroded[p] = 1;
        }
      }
    }

    // Keep the largest piece, the thing that was added
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let bestPixels: number[] = [];
    for (let i = 0; i < w * h; i++) {
      if (!eroded[i] || visited[i]) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      const comp: number[] = [];
      while (head < tail) {
        const cur = queue[head++];
        comp.push(cur);
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx > 0 && eroded[cur - 1] && !visited[cur - 1]) {
          visited[cur - 1] = 1;
          queue[tail++] = cur - 1;
        }
        if (cx + 1 < w && eroded[cur + 1] && !visited[cur + 1]) {
          visited[cur + 1] = 1;
          queue[tail++] = cur + 1;
        }
        if (cy > 0 && eroded[cur - w] && !visited[cur - w]) {
          visited[cur - w] = 1;
          queue[tail++] = cur - w;
        }
        if (cy + 1 < h && eroded[cur + w] && !visited[cur + w]) {
          visited[cur + w] = 1;
          queue[tail++] = cur + w;
        }
      }
      if (comp.length > bestPixels.length) bestPixels = comp;
    }

    const ratio = bestPixels.length / (w * h);
    if (ratio < 0.004 || ratio > 0.45) return null;

    // Grow it back by 3 px
    const core = new Uint8Array(w * h);
    for (let i = 0; i < bestPixels.length; i++) core[bestPixels[i]] = 1;

    const alpha = new Uint8Array(w * h);
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 3; y < h - 3; y++) {
      const row = y * w;
      for (let x = 3; x < w - 3; x++) {
        const p = row + x;
        let hit = core[p];
        if (!hit) {
          outer: for (let dy = -3; dy <= 3; dy++) {
            const rr = (y + dy) * w;
            for (let dx = -3; dx <= 3; dx++) {
              if (core[rr + x + dx]) {
                hit = 1;
                break outer;
              }
            }
          }
        }
        if (hit) {
          alpha[p] = 255;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return null;

    return alphaToMask(alpha, w, h, 1.5);
  } catch {
    return null;
  }
}

/**
 * Where a generated layer goes: backdrops at the bottom, the rest just below the adjustment and effect
 * layers, so those still apply to it.
 */
function smartLayerInsertIndex(kind: StudioLayer['kind']): number | undefined {
  if (kind === 'backdrop') return 0;
  if (kind === 'ai-edit' || kind === 'inpaint') {
    const firstAdjustIdx = studio.layers.findIndex((l) => l.kind === 'adjust' && !l.groupId);
    if (firstAdjustIdx >= 0) return firstAdjustIdx;
  }
  return undefined;
}

/** The surface in requests like "engrave it as a logo on the jacket", when there is text to put on it. */
function detectTextSurfaceRequest(prompt: string): { surface: string; text: string } | null {
  const visibleTexts = studio.textLayers.filter((t) => t.visible && t.text.trim());
  if (visibleTexts.length === 0) return null;
  const q = prompt.trim();
  const wantsIntegrate =
    /\b(natural|engrave|engraved|emboss|print|printed|logo|blend|integrate|stitch|embroider|put it|place it|feel)\b/i.test(
      q,
    );
  if (!wantsIntegrate) return null;
  const surfMatch = q.match(
    /\b(?:in|on|onto|into)\s+(?:the\s+|his\s+|her\s+|their\s+|this\s+|that\s+)?([a-z][a-z\s]{1,22}?)(?=\s*(?:like\b|as\b|so\b|,|\.|$))/i,
  );
  if (!surfMatch?.[1]) return null;
  const surface = surfMatch[1].trim();
  if (/^(image|photo|picture|background|canvas)$/i.test(surface)) return null;
  const text = visibleTexts.map((t) => t.text.trim()).join(' ');
  return { surface, text };
}

/**
 * One Nano Banana call with a fully written instruction (no built-in wrapper):
 * the image, plus an optional second image (a mask or guide). Returns a data URL.
 */
export async function nanoBananaRaw(
  instruction: string,
  imageDataUrl: string,
  secondImageDataUrl: string | null = null,
): Promise<string> {
  if (studio.settings.imageEngine === 'compatible')
    return (await compatibleEdit(instruction, imageDataUrl, null, secondImageDataUrl)).imageDataUrl;
  if (studio.settings.imageEngine !== 'gemini' || !studio.hasImageModelConfigured)
    throw Error('Making pictures is off. Turn on an image model in Preferences.');
  const model = studio.settings.geminiImageModel.trim() || GEMINI_IMAGE;
  const result = isTauriRuntime()
    ? await invoke<{ imageDataUrl: string; providerNote: string }>('gemini_image_edit', {
        req: {
          action: 'raw',
          prompt: instruction,
          imageBase64: imageDataUrl,
          maskBase64: secondImageDataUrl,
          apiKey: studio.imageApiKey || null,
          model,
        },
      })
    : await runGeminiImageEditBrowser({
        action: 'raw',
        prompt: instruction,
        imageBase64: imageDataUrl,
        maskBase64: secondImageDataUrl,
        apiKey: studio.imageApiKey.trim(),
        model,
      });
  return result.imageDataUrl;
}

async function runGeminiImageEditBrowser(params: {
  action: string;
  prompt: string;
  imageBase64: string;
  maskBase64: string | null;
  apiKey: string;
  model: string;
}): Promise<{ imageDataUrl: string; providerNote: string }> {
  const { action, prompt, imageBase64, maskBase64, apiKey, model } = params;
  const instruction =
    action === 'raw'
      ? prompt
      : action === 'inpaint' && maskBase64
        ? `STRICT MASKED IN-PLACE EDIT. Modify ONLY the white region of the second mask image while keeping every pixel in the black region 100% identical to the first image (same art style, same camera angle, same background). Match the exact art style, linework, lighting, and perspective of the original image. Edit: ${prompt}`
        : action === 'replace-background'
          ? `Keep the foreground subject's exact art style, pose, edges, and identity identical, and replace only the background with: ${prompt}, matching the original image's exact art style and camera perspective.`
          : `STRICT IN-PLACE IMAGE EDIT — PRESERVE ORIGINAL EXACTLY. Keep 100% of the original image's exact art style (anime, manga, cel-shaded illustration, painting, or photo), exact camera tilt / Dutch angle, exact framing, exact background architecture, walls, floor, lighting, and unchanged regions identical. Do NOT straighten the camera angle, do NOT change the art style, and do NOT redraw or replace the background. Apply ONLY this requested edit blended seamlessly into the original image's exact perspective, lighting, and art style: ${prompt}`;

  const parts: Record<string, unknown>[] = [
    { text: instruction },
    {
      inlineData: {
        mimeType: 'image/png',
        data: stripDataUrlPrefix(imageBase64),
      },
    },
  ];

  if ((action === 'inpaint' || action === 'raw') && maskBase64) {
    parts.push({
      inlineData: {
        mimeType: 'image/png',
        data: stripDataUrlPrefix(maskBase64),
      },
    });
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ['IMAGE', 'TEXT'],
        temperature: 0.4,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Nano Banana API error (${res.status}): ${errText.slice(0, 260)}`);
  }

  const json = await res.json();
  const candParts = json?.candidates?.[0]?.content?.parts;
  if (Array.isArray(candParts)) {
    for (const part of candParts) {
      const inline = part?.inlineData ?? part?.inline_data;
      if (inline?.data) {
        const mime = inline.mimeType ?? inline.mime_type ?? 'image/png';
        return {
          imageDataUrl: `data:${mime};base64,${inline.data}`,
          providerNote: `Nano Banana (${model})`,
        };
      }
    }
    const textReply = candParts
      .map((p: { text?: string }) => p?.text)
      .filter(Boolean)
      .join(' ');
    throw new Error(`Nano Banana returned no image${textReply ? `: ${textReply}` : ''}`);
  }

  throw new Error('Nano Banana returned an unexpected empty response');
}

export async function executeModelPass(payload: {
  provider: string;
  prompt: string;
  imageWeight?: number;
  targetObjectId?: string;
  signal?: { readonly aborted: boolean };
}): Promise<string | null> {
  studio.isRunningModel = true;

  try {
    const actionMap: Record<string, string> = {
      'ideogram-replace-bg': 'replace-background',
      'ideogram-inpaint': 'inpaint',
      'ideogram-remix': 'remix',
      'ideogram-typography': 'typography',
      'ai-relight': 'relight',
      'direct-edit': 'direct-edit',
    };
    let action = actionMap[payload.provider] ?? 'remix';
    let effectivePrompt = payload.prompt;
    let shouldHideText = action === 'typography';
    let targetObj =
      studio.sceneObjects.find((o) => o.id === (payload.targetObjectId ?? studio.selectedObjectId)) ?? null;

    // Only the surface is sent for repainting when text is to go onto it
    const textSurface = action !== 'replace-background' ? detectTextSurfaceRequest(payload.prompt) : null;
    if (textSurface) {
      shouldHideText = true;
      effectivePrompt = `Print/engrave the exact text "${textSurface.text}" naturally onto the ${textSurface.surface} like a real printed logo or graphic that follows the exact fabric folds, lines, shading, perspective, and art style. Keep everything outside the ${textSurface.surface} 100% untouched. Do NOT place the text anywhere else.`;
      if (!targetObj && studio.segmentPrompt) {
        studio.showToast(`Locating ${textSurface.surface} for natural text placement…`, 'info', 4000);
        const located = await locateTargetWithVision(textSurface.surface, 'face, head, hair, background');
        if (located && located.points.length > 0) {
          const pts = [
            ...located.points.map((p) => ({ x: p.x, y: p.y, label: 1 as const })),
            ...located.negativePoints.map((p) => ({ x: p.x, y: p.y, label: 0 as const })),
          ];
          const cands = await studio.segmentPrompt({ points: pts });
          const best = cands?.filter((c) => c.pixelCount > 0 && c.nw * c.nh < 0.85).sort((a, b) => b.iou - a.iou)[0];
          if (best) {
            const { w, h } = maskDims();
            const m: ContentMask = { w, h, a: new Uint8Array(w * h) };
            const x0 = Math.max(0, Math.floor(best.nx * w));
            const y0 = Math.max(0, Math.floor(best.ny * h));
            const x1 = Math.min(w, Math.ceil((best.nx + best.nw) * w));
            const y1 = Math.min(h, Math.ceil((best.ny + best.nh) * h));
            const spanX = Math.max(1, x1 - x0);
            const spanY = Math.max(1, y1 - y0);
            for (let y = y0; y < y1; y++) {
              const sy = Math.min(best.height - 1, Math.floor(((y - y0) / spanY) * best.height));
              for (let x = x0; x < x1; x++) {
                const sx = Math.min(best.width - 1, Math.floor(((x - x0) / spanX) * best.width));
                if (best.alpha[sy * best.width + sx] >= 128) m.a[y * w + x] = 255;
              }
            }
            if (payload.signal?.aborted) return null;
            if (commitSelection(m, 'new', textSurface.surface)) {
              targetObj = studio.selectedObject;
              action = 'inpaint';
            }
          }
        }
      } else if (targetObj) {
        action = 'inpaint';
      }
    }

    if (payload.targetObjectId && !targetObj) {
      studio.showToast('Selection unavailable. Select the area again.', 'info');
      return null;
    }
    const source = studio.uploadedImageUrl;
    const version = studio.maskVersion;
    const selection = studio.selectedObjectId;
    const selectedMask = studio.selectedObject?.maskDataUrl;
    const stale = () =>
      payload.signal?.aborted ||
      source !== studio.uploadedImageUrl ||
      version !== studio.maskVersion ||
      selection !== studio.selectedObjectId ||
      selectedMask !== studio.selectedObject?.maskDataUrl;
    if (targetObj?.maskDataUrl && !getDecodedMaskForObject(targetObj)) {
      studio.showToast('Wait for the selection to load and try again.', 'info');
      return null;
    }
    const maskBase64 =
      action === 'inpaint' && targetObj
        ? buildObjectBinaryMask(targetObj, getDecodedMaskForObject(targetObj), studio.contentRect)
        : null;
    if (action === 'inpaint' && !maskBase64) {
      studio.showToast('Select an object or paint a mask first.', 'info');
      return null;
    }
    const clip = maskBase64 ? await inpaintClip(maskBase64) : null;
    if (stale()) return null;

    // Gemini. It gets the photo without text layers and effects, which are drawn on top again afterwards.
    if (payload.signal?.aborted) return null;
    const cleanBase = await buildCleanBasePhoto();
    if (stale()) return null;
    const fallbackImageFn = studio.getCleanImageDataUrl ?? studio.getCanvasDataUrl;
    if (
      studio.settings.imageEngine !== 'ideogram' &&
      studio.hasImageModelConfigured &&
      (cleanBase || fallbackImageFn)
    ) {
      const imageBase64 = cleanBase?.imageBase64 ?? fallbackImageFn!('image/png', 1);

      const model = studio.settings.geminiImageModel.trim() || GEMINI_IMAGE;
      studio.showToast(`Running ${studio.activeImageEngineLabel}…`, 'info', 20000);

      const result =
        studio.settings.imageEngine === 'compatible'
          ? await compatibleEdit(effectivePrompt, imageBase64, maskBase64)
          : isTauriRuntime()
            ? await invoke<{ imageDataUrl: string; providerNote: string }>('gemini_image_edit', {
                req: {
                  action,
                  prompt: effectivePrompt,
                  imageBase64,
                  maskBase64,
                  apiKey: studio.imageApiKey || null,
                  model,
                },
              })
            : await runGeminiImageEditBrowser({
                action,
                prompt: effectivePrompt,
                imageBase64,
                maskBase64,
                apiKey: studio.imageApiKey.trim(),
                model,
              });

      let protectedMaskUrl: string | null =
        clip ??
        (targetObj && action !== 'replace-background'
          ? buildSoftProtectionMaskUrl(
              targetObj,
              getDecodedMaskForObject(targetObj),
              studio.contentRect,
              768,
              Math.max(128, Math.round(768 * (studio.contentRect.h / Math.max(0.1, studio.contentRect.w)))),
              0,
            )
          : null);

      let diffCutout: { maskDataUrl: string; bounds: { x: number; y: number; w: number; h: number } } | null = null;
      if (!protectedMaskUrl && cleanBase && action !== 'replace-background' && action !== 'relight') {
        diffCutout = await extractDiffCutoutMask(cleanBase.imageBase64, result.imageDataUrl);
        if (diffCutout) {
          protectedMaskUrl = diffCutout.maskDataUrl;
        }
      }

      // Image models return opaque pictures: give a cut-out its transparency back
      if (cleanBase?.baseAlphaMaskUrl && action !== 'replace-background') {
        protectedMaskUrl = protectedMaskUrl
          ? await intersectMaskUrls(protectedMaskUrl, cleanBase.baseAlphaMaskUrl)
          : cleanBase.baseAlphaMaskUrl;
      }

      const layerKind: StudioLayer['kind'] =
        action === 'replace-background'
          ? 'backdrop'
          : diffCutout
            ? 'cutout'
            : action === 'inpaint'
              ? 'inpaint'
              : 'ai-edit';
      const insertIdx = smartLayerInsertIndex(layerKind);

      if (stale()) return null;
      studio.addLayer(
        {
          name: textSurface
            ? `${textSurface.text} on ${textSurface.surface}`
            : diffCutout
              ? 'AI edit'
              : targetObj
                ? `AI edit · ${targetObj.shortLabel}`
                : action === 'replace-background'
                  ? 'AI background'
                  : 'AI edit',
          kind: layerKind,
          imageUrl: result.imageDataUrl,
          maskDataUrl: protectedMaskUrl,
          maskEnabled: Boolean(protectedMaskUrl),
          bounds: diffCutout?.bounds,
          transform: diffCutout ? defaultLayerTransform() : undefined,
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        result.providerNote,
        insertIdx,
      );
      if (shouldHideText) hideBakedText();
      if (action === 'inpaint') {
        releaseMask(selection);
        if (studio.maskMode) studio.maskMode = false;
      }
      studio.showToast(
        protectedMaskUrl
          ? `Added masked layer${targetObj ? ` (${targetObj.shortLabel})` : ' (transparency preserved)'}`
          : `Added layer: ${result.providerNote}`,
        'success',
        2600,
      );
      return result.imageDataUrl;
    }

    // Ideogram (desktop app only)
    if (
      studio.settings.imageEngine === 'ideogram' &&
      isTauriRuntime() &&
      studio.hasIdeogramConfigured &&
      studio.getCanvasDataUrl
    ) {
      const ideogramAction = action === 'replace-background' || action === 'inpaint' ? action : 'remix';
      const imageBase64 = studio.getCanvasDataUrl();

      studio.showToast(`Running Ideogram (${ideogramAction})…`, 'info', 20000);
      const result = await invoke<{ imageDataUrl: string; providerNote: string }>('ideogram_edit', {
        req: {
          action: ideogramAction,
          prompt: payload.prompt,
          imageBase64,
          maskBase64,
          imageWeight: payload.imageWeight ?? 78,
          renderingSpeed: 'default',
          apiKey: studio.settings.ideogramKey || null,
          model: studio.settings.ideogramModel || 'ideogram-3',
        },
      });

      const protectedMaskUrl =
        clip ??
        (targetObj && ideogramAction !== 'replace-background'
          ? buildSoftProtectionMaskUrl(
              targetObj,
              getDecodedMaskForObject(targetObj),
              studio.contentRect,
              768,
              Math.max(128, Math.round(768 * (studio.contentRect.h / Math.max(0.1, studio.contentRect.w)))),
              0,
            )
          : null);

      if (stale()) return null;
      studio.addLayer(
        {
          name: targetObj ? `${result.providerNote} · ${targetObj.shortLabel}` : result.providerNote,
          kind:
            ideogramAction === 'replace-background' ? 'backdrop' : ideogramAction === 'inpaint' ? 'inpaint' : 'ai-edit',
          imageUrl: result.imageDataUrl,
          maskDataUrl: protectedMaskUrl,
          maskEnabled: Boolean(protectedMaskUrl),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        result.providerNote,
      );
      if (action === 'typography') hideBakedText();
      if (ideogramAction === 'inpaint') {
        releaseMask(selection);
        if (studio.maskMode) studio.maskMode = false;
      }
      studio.showToast(
        protectedMaskUrl
          ? `Applied ${result.providerNote} (strictly masked to ${targetObj?.shortLabel})`
          : `Applied ${result.providerNote}`,
        'success',
        2600,
      );
      return result.imageDataUrl;
    }

    // Without a key: a preview made on this computer
    if (payload.signal?.aborted) return null;
    if (targetObj && action !== 'replace-background') {
      studio.showToast('Configure an image provider to edit this area.', 'info');
      return null;
    }
    await new Promise((r) => setTimeout(r, 360));
    if (payload.signal?.aborted) return null;

    if (payload.provider === 'ai-relight') {
      studio.adjustments = {
        ...studio.adjustments,
        exposure: 12,
        contrast: 16,
        warmth: 10,
        vignette: 24,
        presetId: 'studio',
      };
      studio.pushSnapshot('AI Relight');
      studio.showToast('Applied Studio Relight preview (add an image AI key for the real edit)', 'success', 2600);
    } else if (payload.provider === 'ideogram-replace-bg') {
      const q = payload.prompt.toLowerCase();
      if (q.includes('marble') || q.includes('obsidian')) studio.backdropId = 'marble';
      else if (q.includes('tokyo') || q.includes('neon')) studio.backdropId = 'tokyo';
      else if (q.includes('terracotta') || q.includes('plaster')) studio.backdropId = 'plaster';
      else if (studio.backdropId === 'original') studio.backdropId = 'studio';
      studio.pushSnapshot(`BG: ${studio.backdropId}`);
      studio.showToast('Backdrop preview applied (add an image AI key for the real one)', 'success', 2600);
    } else if (payload.provider === 'ideogram-typography') {
      if (!studio.textLayers.some((t) => t.visible)) studio.addTextLayer(0.5, 0.15, { text: 'YOUR TITLE' });
      studio.openSidePanel?.('text');
      studio.showToast(
        'Add an image AI key to paint text into the photo; your text layers stay editable meanwhile',
        'info',
        3200,
      );
    } else if (payload.provider === 'ideogram-inpaint') {
      if (targetObj) {
        const p = payload.prompt.toLowerCase();
        if (p.includes('remove') || p.includes('erase')) {
          studio.updateObjectEdit(targetObj.id, { removed: true }, `Remove ${targetObj.shortLabel}`);
        } else if (p.includes('frosted') || p.includes('matte')) {
          studio.updateObjectEdit(
            targetObj.id,
            { brightness: 18, saturation: -45, blur: 1 },
            `Matte ${targetObj.shortLabel}`,
          );
        } else if (p.includes('walnut') || p.includes('wood')) {
          studio.updateObjectEdit(
            targetObj.id,
            { tintHex: '#8b5a2b', tintStrength: 82 },
            `Walnut ${targetObj.shortLabel}`,
          );
        } else if (p.includes('gold') || p.includes('brass')) {
          studio.updateObjectEdit(
            targetObj.id,
            { tintHex: '#eab308', tintStrength: 80, brightness: 10 },
            `Gold ${targetObj.shortLabel}`,
          );
        } else {
          studio.updateObjectEdit(targetObj.id, { brightness: 14, saturation: 18 }, `Enhance ${targetObj.shortLabel}`);
        }
        studio.showToast(
          `Applied preview edit to ${targetObj.shortLabel} (add an image AI key for the real edit)`,
          'success',
          2600,
        );
      } else {
        studio.inpaintRemoved = true;
        releaseMask(selection);
        if (studio.maskMode) studio.maskMode = false;
        studio.pushSnapshot('Generative Fill');
        studio.showToast('Generative Fill preview applied', 'success', 2400);
      }
    }
    return null;
  } catch (err) {
    if (payload.signal?.aborted) return null;
    studio.showToast(aiErrorText(err), 'error', 4800);
    return null;
  } finally {
    studio.isRunningModel = false;
  }
}

/** After the AI painted the text into the photo, the text layers it copied would show twice. */
function hideBakedText() {
  if (!studio.textLayers.some((t) => t.visible)) return;
  studio.textLayers = studio.textLayers.map((t) => ({ ...t, visible: false }));
  studio.showToast(
    'Text layers hidden: the AI painted them into the photo (show them again in the Text panel)',
    'info',
    3200,
  );
}

// Provider masks use black/white pixels. Layer compositing reads alpha instead.
async function inpaintClip(url: string): Promise<string> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const surface = document.createElement('canvas');
  surface.width = img.naturalWidth;
  surface.height = img.naturalHeight;
  const ctx = surface.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, surface.width, surface.height);
  inpaintAlpha(pixels.data);
  ctx.putImageData(pixels, 0, 0);
  return surface.toDataURL('image/png');
}
