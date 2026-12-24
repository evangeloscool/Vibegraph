/** Removing, copying and adding things, cutouts and AI redraws. */
import { photoToScreen } from '../traceSurface';
import { studio } from '../../studio.svelte';
import { layerScope } from '../../layers/layerScope.svelte';
import { aiCursor } from '../aiCursor.svelte';
import { executeModelPass } from '../imageModels';
import { editLayerPixels, removePhotoBackground } from '../layerPixels';
import { copyObject } from '../copyObject';
import { addObject, removeObject } from '../objectEdits';
import { readBox } from '../maskFrame';
import type { ToolGroup } from './types';
import { modelFailed } from './shared';

export const objectTools: ToolGroup = {
  remove_object: {
    about: `Takes something out of the photo for good and paints what would be behind it: a building, person, car, wire, sign, stain. Selects it first, then repaints only that area. One call per thing.`,
    args: `{ target?: string, exclude?: string }`,
    notes: `target names the thing and where it is ("the tall yellow house in the middle"). exclude names what stands in front of it or touches it and must stay. Leave target out to remove what is selected now.`,
    async run(args, ctx, run) {
      const { signal, thought } = ctx;
      const target = String(args.target ?? '').trim();
      if (target) {
        const found = await run('mask_object', { target, exclude: args.exclude }, ctx);
        if (!found.ok) return found;
      }
      const obj = studio.selectedObject;
      if (!obj?.maskDataUrl) return { ok: false, summary: 'Name the target, or select it first' };
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      aiCursor.setThought(thought || `Removing ${obj.shortLabel}…`);
      return { ...(await removeObject(obj, signal).catch(modelFailed)), focusHint: 'layer' };
    },
  },

  copy_object: {
    about: `Duplicate the original pixels as a movable layer. No image generation. Keep the original in place.`,
    args: `{ target?: string, exclude?: string, layerId?: string, box?: { x0, y0, x1, y1 } }`,
    notes: `For a cutout supply its layerId. For a photographed object describe the SOURCE and its location in target. Omit both to copy the active selection. Omit box for the opposite side at the same height. Otherwise box marks the destination in photo coordinates. Size stays the same.`,
    async run(args, ctx, run) {
      const { signal } = ctx;
      const layerId = String(args.layerId ?? '').trim();
      const target = String(args.target ?? '').trim();
      const box = readBox(args.box);
      if (args.box != null && !box) return { ok: false, summary: 'Invalid copy destination.' };
      if (!layerId && target) {
        const found = await run('mask_object', { target, exclude: args.exclude }, ctx);
        if (!found.ok) return found;
      }
      if (signal.aborted) return { ok: false, summary: 'Cancelled' };
      return { ...(await copyObject(layerId, box, signal)), focusHint: 'layer' };
    },
  },

  add_object: {
    about: `Draws one new thing (bird, hat, plant, cloud, sticker, logo...) with a transparent background and adds it as its own movable layer. The photo itself is not touched or redrawn.`,
    args: `{ prompt: string, name: string, isGreen?: boolean, box?: { x0, y0, x1, y1 } }`,
    notes: `prompt describes only the thing: what it looks like, pose, viewing angle, light direction and style that fit this photo. Never mention the photo or a background in it. name is one to three words. isGreen:true when the thing is green or has green parts. box is where it goes, positions in the whole photo, sized as it would really appear there.`,
    async run(args, ctx) {
      const { signal, thought } = ctx;
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) return { ok: false, summary: 'Describe the new thing in prompt' };
      const name =
        String(args.name ?? '')
          .trim()
          .slice(0, 40) || 'New object';
      const box = readBox(args.box) ?? { x0: 0.3, y0: 0.3, x1: 0.7, y1: 0.7 };
      const at = photoToScreen((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
      if (at) await aiCursor.moveTo(at[0], at[1], 240, signal);
      aiCursor.setThought(thought || `Drawing ${name}…`);
      const room = { w: box.x1 - box.x0, h: box.y1 - box.y0 };
      const spot = { at: at ? { x: at[0], y: at[1] } : undefined, room };
      const added = addObject(prompt, name, args.isGreen === true, spot, signal).catch(modelFailed);
      return { ...(await added), focusHint: 'layer' };
    },
  },

  remove_photo_background: {
    about: `Make the original photo background transparent. Use the selection if present, or find the foreground. Keeps all other layers intact.`,
    args: `{ subject?: string }`,
    notes: `Name the subject to KEEP only when no selection should be used.`,
    async run(args, ctx) {
      const { signal } = ctx;
      aiCursor.setThought('Isolating the photo subject.');
      return removePhotoBackground(String(args.subject ?? '').trim(), signal).catch(modelFailed);
    },
  },

  mask_layer_subject: {
    about: `Make the background of an existing grabbed or pasted cutout transparent. Works on the isolated layer, preserves the original pixels, and adds an editable layer mask.`,
    args: `{ layerId: string, subject?: string }`,
    notes: `Omit subject for the main foreground. To keep a specific object, name it in subject, e.g. "the pot AND its entire plant". Never use remove_object to remove a layer background.`,
    async run(args, ctx) {
      const { signal } = ctx;
      const id = String(args.layerId ?? layerScope.layer?.id ?? '');
      aiCursor.setThought('Isolating the layer subject.');
      const result = await editLayerPixels(id, String(args.subject ?? '').trim(), null, signal).catch(modelFailed);
      return { ...result, focusHint: 'layer' };
    },
  },

  generative_image_edit: {
    about: `Has the image model redraw the picture, or only the selected area. For changes that can't be a separate layer: new weather, season, light or style, a changed pose, a replaced background. NOT for taking something out (remove_object) or putting something in (add_object).`,
    args: `{ prompt: string, layerId?: string, subject?: string, mode?: "direct-edit"|"inpaint"|"replace-bg"|"relight" }`,
    notes: `Supply layerId for an existing cutout: only that layer is redrawn, within its existing transparency. Optional subject narrows the edit to that part inside the layer.`,
    async run(args, ctx) {
      const { signal, thought } = ctx;
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) return { ok: false, summary: 'Missing generative prompt' };
      if (args.layerId != null || args.target === 'layer') {
        const id = String(args.layerId ?? layerScope.layer?.id ?? '');
        aiCursor.setThought('Editing the isolated layer.');
        const result = await editLayerPixels(id, String(args.subject ?? '').trim(), prompt, signal).catch(modelFailed);
        return { ...result, focusHint: 'layer' };
      }
      const mode = String(args.mode ?? (studio.selectedObject?.maskDataUrl ? 'inpaint' : 'direct-edit'));
      const provider =
        mode === 'replace-bg'
          ? 'ideogram-replace-bg'
          : mode === 'relight'
            ? 'ai-relight'
            : mode === 'inpaint'
              ? 'ideogram-inpaint'
              : 'direct-edit';
      aiCursor.setThought(thought || 'Redrawing with AI…');
      if (signal.aborted) return { ok: false, summary: 'Aborted' };
      const out = await executeModelPass({
        provider,
        prompt,
        targetObjectId: studio.selectedObject?.id,
        signal,
      });
      if (!out) return { ok: false, summary: 'Generative pass returned no image' };
      return {
        ok: true,
        summary: `The image model redrew ${mode === 'inpaint' ? 'the selected area' : 'the picture'} as a new layer. Check that nothing else in the photo changed`,
        focusHint: 'layer',
      };
    },
  },
};
