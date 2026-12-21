/**
 * Magic Grab's actions (wired to studio.magicGrabSelected / rotateGrabbedWithAi / harmonizeGrabbed):
 * - Magic Grab: lifts the selected object onto its own layer. With AI it rebuilds the whole object
 *   and repaints what was behind it (both fall back to the offline versions on their own).
 * - Rotate with AI: draws the grabbed object from the Turn/Tilt angle.
 * - Harmonize: matches its light and colour to the photo, adds its shadow and a grip.
 * The AI work itself is in lib/grab/magicGrab.ts; this file decides what to do with the results.
 */
import { boxForeground, maskPatch } from '../ai/foreground';
import { grabUsesBox } from '../selection/boxSubject';
import { registerAlphaMask } from '../selection/maskOverlay';
import { aiErrorText } from '../ai/aiError';
import { rePivot } from '../object3d/pivot';
import { activeRelief, flattened, photoAspect, reliefFor } from '../object3d/solidLayer';
import { autoLabelClickedObject } from '../ai';
import { compositeStudioLayer } from '../render/canvasEngine';
import { CLOTHING_GRAB_NOTE } from './grabPolicy';
import { cutHole, aiCompleteObject, aiFillHole, aiHarmonize, aiRotateObject, grabGeometry } from './magicGrab';
import type { DecodedMask } from '../selection/maskOverlay';
import { buildNativeCutoutPng, runContentAwareRemove } from '../selection/maskOps';
import type { SceneObject } from '../selection/sceneObjects';
import { layerScope } from '../layers/layerScope.svelte';
import { defaultLayerTransform, studio, type StudioLayer } from '../studio.svelte';

/** What the canvas shares with these actions. */
interface GrabContext {
  /** The open photo. */
  source(): HTMLImageElement | null;
  /** The clicked object. */
  selected(): SceneObject | null;
  /** The layer the move tool is on. */
  movableLayer(): StudioLayer | null;
  maskOf(obj: SceneObject): DecodedMask | undefined;
  /** A loaded layer image, by URL. */
  layerImage(url: string): HTMLImageElement | undefined;
  /** Decode final layers before hiding the preview. */
  prime?(urls: string[], stale: () => boolean): Promise<void>;
  /** Another long AI/fill job is running. */
  busy(): boolean;
  setBusy(on: boolean): void;
  /** Busy label on the Magic Grab bar. */
  setAiState(state: 'rotate' | 'harmonize' | null): void;
}

export function installGrabActions(ctx: GrabContext) {
  studio.magicGrabSelected = async () => {
    const uploadedImgEl = ctx.source();
    const selectedObj = ctx.selected();
    if (!uploadedImgEl || !selectedObj || studio.grabJob || ctx.busy()) {
      if (!selectedObj) {
        studio.showToast('Click any subject on the photo first to Magic Grab it', 'info', 2000);
      }
      return;
    }
    let obj = selectedObj;
    const src = uploadedImgEl;
    const initialMask = obj.maskDataUrl;
    const initialBox = { ...obj.box };
    const history = studio.history;
    const revision = studio.historyRevision;
    const url = studio.uploadedImageUrl;
    const tool = studio.activeTool;
    const stale = (): boolean => {
      const current = ctx.selected();
      return (
        studio.grabJob !== job ||
        ctx.source() !== src ||
        url !== studio.uploadedImageUrl ||
        current?.id !== selectedObj.id ||
        current.maskDataUrl !== initialMask ||
        current.box.x !== initialBox.x ||
        current.box.y !== initialBox.y ||
        current.box.w !== initialBox.w ||
        current.box.h !== initialBox.h ||
        history !== studio.history ||
        revision !== studio.historyRevision ||
        studio.activeTool !== tool
      );
    };
    function release() {
      if (studio.grabJob !== job) return;
      job.onDrop?.();
      studio.grabJob = null;
      ctx.setBusy(false);
    }
    ctx.setBusy(true);
    studio.grabJob = {
      message: 'Finding subject',
      preview: null,
      x: 0,
      y: 0,
      dragging: false,
      onDrop: null,
      stale,
      cancel: release,
    };
    const job = studio.grabJob;
    const progress = (message: string) => {
      if (!stale()) job.message = message;
    };
    try {
      let decoded = ctx.maskOf(obj);
      if (!decoded) {
        studio.showToast('Wait for the selection to load.', 'info');
        return;
      }
      if (obj.wornClothing === undefined && /^object\s*\d*$/i.test(obj.label.trim()) && studio.hasGeminiConfigured) {
        await autoLabelClickedObject(src, obj.id, obj.box, decoded, studio.contentRect);
        if (stale()) return;
        obj = ctx.selected()!;
      }
      if (!studio.canMagicGrabSelected) {
        studio.showToast(CLOTHING_GRAB_NOTE, 'info', 3200);
        return;
      }
      const marquee = grabUsesBox(obj, decoded.alpha);
      const label = marquee ? 'subject' : obj.label || obj.shortLabel;
      const useAi = studio.canMakePictures;
      const cr = studio.contentRect;
      if (marquee) {
        const box = {
          x0: (obj.box.x - cr.x) / cr.w,
          y0: (obj.box.y - cr.y) / cr.h,
          x1: (obj.box.x + obj.box.w - cr.x) / cr.w,
          y1: (obj.box.y + obj.box.h - cr.y) / cr.h,
        };
        const cut = await boxForeground(
          src,
          box,
          stale,
          (local) => {
            job.preview = {
              mask: maskPatch(local),
              box: { x: cr.x + local.nx * cr.w, y: cr.y + local.ny * cr.h, w: local.nw * cr.w, h: local.nh * cr.h },
            };
          },
          progress,
        );
        if (stale()) return;
        if (!cut) {
          studio.showToast('Could not isolate a subject. Click it with Object Select and try again.', 'info', 3800);
          return;
        }
        const mask = registerAlphaMask(cut.width, cut.height, cut.alpha, cut.displayScale);
        decoded = mask.decoded;
        obj = {
          ...obj,
          label,
          shortLabel: 'Subject',
          maskDataUrl: mask.maskDataUrl,
          box: { x: cr.x + cut.nx * cr.w, y: cr.y + cut.ny * cr.h, w: cut.nw * cr.w, h: cut.nh * cr.h },
        };
      }
      job.preview = { mask: decoded.binaryCanvas, box: obj.box };
      progress('Filling background');
      // Let the overlay paint before the full-resolution canvas work.
      if (typeof requestAnimationFrame === 'function')
        await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (stale()) return;
      const plainBounds = {
        x: Math.max(0, Math.min(1, (obj.box.x - cr.x) / Math.max(1e-4, cr.w))),
        y: Math.max(0, Math.min(1, (obj.box.y - cr.y) / Math.max(1e-4, cr.h))),
        w: Math.max(0.02, Math.min(1, obj.box.w / Math.max(1e-4, cr.w))),
        h: Math.max(0.02, Math.min(1, obj.box.h / Math.max(1e-4, cr.h))),
      };
      const geo = grabGeometry(src, obj, decoded, cr);

      // Nothing behind it on a see-through photo: cut it out instead of paying an AI to paint a black patch
      const hole = cutHole(src, geo);

      // Both AI passes run at the same time; each falls back on its own
      const requests = Promise.allSettled([
        hole
          ? Promise.reject(new Error('see-through'))
          : useAi
            ? aiFillHole(src, geo, label)
            : Promise.reject(new Error('offline')),
        useAi && !marquee ? aiCompleteObject(src, geo, label) : Promise.reject(new Error('offline')),
      ]);
      // A box grab always keeps the original pixels. Prepare them during the network wait.
      const native = marquee ? buildNativeCutoutPng(src, obj, decoded, cr, false).dataUrl : null;
      const [fillRes, objRes] = await requests;
      if (stale()) return;
      if (useAi && !hole && fillRes.status === 'rejected') console.warn('[Magic Grab] AI fill failed:', fillRes.reason);
      if (useAi && !marquee && objRes.status === 'rejected')
        console.warn('[Magic Grab] AI completion failed:', objRes.reason);

      // Prepare both before committing either layer.
      const completed = objRes.status === 'fulfilled' ? objRes.value : null;
      const cutoutUrl = completed?.imageUrl ?? native ?? buildNativeCutoutPng(src, obj, decoded, cr, false).dataUrl;
      const bgFill =
        !hole && fillRes.status === 'rejected'
          ? await runContentAwareRemove({ sourceImg: src, obj, decoded, contentRect: cr })
          : null;
      if (stale()) return;
      const behind = hole ?? (fillRes.status === 'fulfilled' ? fillRes.value : bgFill?.imageDataUrl);
      if (!behind) throw Error('Could not fill behind the subject.');
      if (ctx.prime)
        await ctx.prime(
          [cutoutUrl, behind, bgFill?.maskDataUrl, completed?.occluderUrl].filter((v): v is string => !!v),
          stale,
        );
      if (stale()) return;
      if (job.dragging) {
        job.message = 'Release to place';
        await new Promise<void>((resolve) => {
          job.onDrop = resolve;
        });
        if (stale()) return;
      }
      // Commit the pair in one history step, never a draft or an incomplete drag.
      if (hole) {
        studio.addLayer({
          name: `Hole · ${obj.shortLabel}`,
          kind: 'inpaint',
          imageUrl: hole,
          maskDataUrl: null,
          maskEnabled: false,
          visible: true,
          opacity: 100,
          blendMode: 'destination-out',
        });
      } else if (fillRes.status === 'fulfilled') {
        studio.addLayer({
          name: `Behind ${obj.shortLabel} (AI)`,
          kind: 'inpaint',
          imageUrl: fillRes.value,
          maskDataUrl: null,
          maskEnabled: false,
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        });
      } else {
        if (!bgFill) throw Error('Could not fill behind the subject.');
        studio.addLayer({
          name: `BG Fill · ${obj.shortLabel}`,
          kind: 'inpaint',
          imageUrl: bgFill.imageDataUrl,
          maskDataUrl: bgFill.maskDataUrl,
          maskEnabled: Boolean(bgFill.maskDataUrl),
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        });
      }

      studio.addLayer(
        {
          name: `${obj.shortLabel}${completed ? ' (complete)' : ' (Grabbed)'}`,
          kind: 'cutout',
          imageUrl: cutoutUrl,
          maskDataUrl: null,
          maskEnabled: false,
          bounds: completed?.bounds ?? plainBounds,
          transform: { ...defaultLayerTransform(), x: job.x, y: job.y },
          occluderUrl: completed?.occluderUrl ?? null,
          grabbed: true,
          visible: true,
          opacity: 100,
          blendMode: 'source-over',
        },
        `Magic Grab ${obj.shortLabel}`,
      );

      studio.selectedObjectId = null;
      studio.hoveredObjectId = null;
      layerScope.use(studio.activeLayerId);
      studio.activeTool = 'move';
      studio.showToast(
        useAi && !hole && fillRes.status === 'rejected' ? 'Grabbed with local fill.' : 'Magic Grab ready.',
        'success',
        1800,
      );
    } catch (err) {
      if (!stale()) studio.showToast('Magic Grab failed: ' + aiErrorText(err), 'error', 3500);
    } finally {
      release();
    }
  };

  let grabAiBusy = false;

  /** Rotate Object (AI): turns the Turn/Tilt preview into a real view from that angle. */
  studio.rotateGrabbedWithAi = async () => {
    let layer = ctx.movableLayer();
    if (!layer || grabAiBusy || !(layer.grabbed || activeRelief(layer))) return;
    if (!studio.canMakePictures) {
      studio.showToast('Rotate with AI needs an image model (Preferences)', 'info', 2600);
      return;
    }
    const t = layer.transform ?? defaultLayerTransform();
    grabAiBusy = true;
    ctx.setAiState('rotate');
    try {
      const flat = await flattened(layer);
      if (flat.imageUrl) layer = { ...layer, ...flat };
      // a live 3D shape always belongs to the picture shown
      const relief = activeRelief(layer);
      const baseUrl = relief ? layer.imageUrl : (layer.baseImageUrl ?? layer.imageUrl);
      const baseBounds = (relief ? layer.bounds : (layer.baseBounds ?? layer.bounds)) ?? { x: 0, y: 0, w: 1, h: 1 };
      const id = layer.id;
      // In 3D each turn goes on from the picture shown, so it can go all the way round in steps.
      // Without a shape the AI starts from the original every time.
      const yaw = relief ? (t.tiltY ?? 0) : Math.max(-80, Math.min(80, (layer.aiYaw ?? 0) + (t.tiltY ?? 0)));
      const pitch = relief ? (t.tiltX ?? 0) : Math.max(-60, Math.min(60, (layer.aiPitch ?? 0) + (t.tiltX ?? 0)));
      if (Math.abs(yaw) < 2 && Math.abs(pitch) < 2) {
        studio.updateLayer(id, {
          ...flat,
          imageUrl: baseUrl,
          bounds: baseBounds,
          aiYaw: 0,
          aiPitch: 0,
          transform: { ...t, tiltX: 0, tiltY: 0 },
        });
      } else {
        const label = layer.name.replace(/\s*\((complete|Grabbed)\)\s*$/i, '');
        const res = await aiRotateObject(baseUrl, baseBounds, yaw, pitch, label, relief, () =>
          studio.showToast('Gemini kept the old angle. Trying once more, from the 3D version only…', 'info', 20000),
        );
        const shape = relief ? await reliefFor(res.imageUrl, res.bounds) : undefined;
        // Keep the object's centre where the user had it
        const cur = studio.layers.find((l) => l.id === id);
        if (!cur) return;
        const ob = cur.bounds ?? baseBounds;
        const ct = cur.transform ?? defaultLayerTransform();
        // one drawn over its 3D preview is already in place
        const back = (a: { x: number; w: number }, b: { x: number; w: number }) => a.x + a.w / 2 - b.x - b.w / 2;
        const meant = relief ? rePivot(ct, baseBounds, res.spot, photoAspect()) : null;
        const place = meant
          ? {
              x: meant.x + back(res.spot, res.bounds),
              y: meant.y + res.spot.y + res.spot.h / 2 - res.bounds.y - res.bounds.h / 2,
              scaleX: ct.scaleX / res.fit,
              scaleY: ct.scaleY / res.fit,
            }
          : {
              x: ct.x + ob.x + ob.w / 2 - (res.bounds.x + res.bounds.w / 2),
              y: ct.y + ob.y + ob.h / 2 - (res.bounds.y + res.bounds.h / 2),
            };
        studio.updateLayer(id, {
          ...flat,
          imageUrl: res.imageUrl,
          bounds: res.bounds,
          baseImageUrl: layer.baseImageUrl ?? baseUrl,
          baseBounds: layer.baseImageUrl ? layer.baseBounds : baseBounds,
          ...(relief ? { relief: shape, baseRelief: layer.baseImageUrl ? layer.baseRelief : layer.relief } : {}),
          aiYaw: relief ? (layer.aiYaw ?? 0) + yaw : yaw,
          aiPitch: relief ? (layer.aiPitch ?? 0) + pitch : pitch,
          // Harmonize's colours fit the redraw too: it is made from the uncoloured original
          tone: relief ? cur.tone : null,
          shadowUrl: null,
          frontUrl: null,
          harmonizedAt: null,
          transform: { ...ct, ...place, tiltX: 0, tiltY: 0 },
        });
      }
      studio.pushSnapshot('Rotate object (AI)');
      studio.showToast(
        `${relief ? 'Redrawn' : 'Rotated with AI'} (${Math.round(yaw)}° turn${pitch ? `, ${Math.round(pitch)}° tilt` : ''})`,
        'success',
        1800,
      );
    } catch (err) {
      console.warn('[Rotate Object] failed:', err);
      const why = aiErrorText(err);
      studio.showToast(
        /^Gemini kept/.test(why)
          ? `${why} A smaller turn or a stronger image model can help.`
          : `Could not redraw it: ${why}`,
        'error',
        5000,
      );
    } finally {
      grabAiBusy = false;
      ctx.setAiState(null);
    }
  };

  /** Harmonize (AI): match the object's light and colour to the scene, plus its cast shadow. */
  studio.harmonizeGrabbed = async () => {
    const layer = ctx.movableLayer();
    if (!layer || grabAiBusy || !studio.getNativeExportDataUrl) return;
    if (!studio.canMakePictures) {
      studio.showToast('Harmonize needs an image model (Preferences)', 'info', 2600);
      return;
    }
    const img = ctx.layerImage(layer.imageUrl);
    if (!img) return;
    grabAiBusy = true;
    ctx.setAiState('harmonize');
    try {
      // Clear an earlier harmonize so the AI sees the raw object
      const plain = { ...layer, tone: null, shadowUrl: null, frontUrl: null };
      studio.updateLayer(layer.id, { tone: null, shadowUrl: null, frontUrl: null });
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const exp = studio.getNativeExportDataUrl({ noCrop: true, mime: 'image/png' });
      const sceneImg = new Image();
      sceneImg.src = exp.dataUrl;
      await sceneImg.decode();
      const scene = document.createElement('canvas');
      scene.width = exp.width;
      scene.height = exp.height;
      scene.getContext('2d')!.drawImage(sceneImg, 0, 0);

      // Where the object is, as placed
      const only = document.createElement('canvas');
      only.width = exp.width;
      only.height = exp.height;
      const octx = only.getContext('2d', { willReadFrequently: true })!;
      compositeStudioLayer(
        octx,
        img,
        null,
        { x: 0, y: 0, w: exp.width, h: exp.height },
        100,
        'source-over',
        plain.transform,
        plain.bounds,
        { key: plain.id, relief: activeRelief(plain) },
      );
      const od = octx.getImageData(0, 0, exp.width, exp.height).data;
      const alpha = new Uint8Array(exp.width * exp.height);
      for (let i = 0; i < alpha.length; i++) alpha[i] = od[i * 4 + 3];

      const label = layer.name.replace(/\s*\((complete|Grabbed)\)\s*$/i, '');
      const res = await aiHarmonize(scene, alpha, label);
      studio.updateLayer(layer.id, {
        tone: res.tone,
        shadowUrl: res.shadowUrl,
        frontUrl: res.frontUrl,
        harmonizedAt: { ...(layer.transform ?? defaultLayerTransform()) },
      });
      studio.pushSnapshot('Harmonize (AI)');
      studio.showToast(
        res.frontUrl
          ? 'Harmonized: matched the light, and she now holds it'
          : res.shadowUrl
            ? 'Harmonized: light, colour and shadow matched'
            : 'Harmonized: light and colour matched',
        'success',
        2400,
      );
    } catch (err) {
      console.warn('[Harmonize] failed:', err);
      studio.showToast(`Harmonize failed: ${aiErrorText(err)}`, 'error', 3000);
    } finally {
      grabAiBusy = false;
      ctx.setAiState(null);
    }
  };
}
