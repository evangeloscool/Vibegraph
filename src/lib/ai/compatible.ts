import { isLuna } from './modelDefaults';
import { studio } from '../studio.svelte';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from './runtime';

export async function compatibleVision({
  req,
}: {
  req: {
    userPrompt: string;
    systemPrompt: string;
    imageDataUrl: string;
    model: string;
    baseUrl: string | null;
    apiKey: string | null;
    streamId: number;
    isLocator?: boolean;
    isMaskReview?: boolean;
  };
}) {
  if (isTauriRuntime()) return invoke<string>('stream_openui_panel', { req });
  if (!req.apiKey || !req.baseUrl) throw Error('Missing vision provider credentials');
  const res = await fetch(req.baseUrl.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + req.apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: req.model,
      ...(isLuna(req.model) ? { reasoning_effort: 'none' } : {}),
      messages: [
        { role: 'system', content: req.systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: req.userPrompt },
            { type: 'image_url', image_url: { url: req.imageDataUrl } },
          ],
        },
      ],
    }),
  });
  if (!res.ok) throw Error('Vision request failed (' + res.status + ')');
  return String((await res.json()).choices?.[0]?.message?.content ?? '');
}

export async function compatibleEdit(
  prompt: string,
  photo: string,
  mask: string | null,
  reference: string | null = null,
) {
  const { imageKey, imageModel, imageBaseUrl } = studio.settings;
  if (!imageKey.trim()) throw Error('Enter an image API key in Preferences');
  const base = imageBaseUrl.trim().replace(/\/+$/, '');
  if (base === 'https://openrouter.ai/api/v1') {
    const inputs = [photo];
    if (reference) inputs.push(reference);
    if (mask) inputs.push(mask);
    const res = await fetch(base + '/images', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + imageKey.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: imageModel,
        prompt: [
          prompt,
          'Edit the first image.',
          reference ? 'Use the second image as a reference.' : '',
          mask ? 'The last image is a mask. Edit only white areas. Preserve black areas.' : '',
        ]
          .filter(Boolean)
          .join('\n'),
        input_references: inputs.map((url) => ({ type: 'image_url', image_url: { url } })),
      }),
    });
    if (!res.ok)
      throw Error('OpenRouter image edit failed (' + res.status + '). Check your key and model reference limits.');
    const result = (await res.json()).data?.[0];
    if (!result?.b64_json) throw Error('OpenRouter returned no image');
    const mime = ['image/jpeg', 'image/webp', 'image/png'].includes(result.media_type)
      ? result.media_type
      : 'image/png';
    return { imageDataUrl: 'data:' + mime + ';base64,' + result.b64_json, providerNote: imageModel };
  }
  const form = new FormData();
  form.set('model', imageModel);
  form.set('prompt', prompt);
  const input = await (await fetch(photo)).blob();
  form.append(reference ? 'image[]' : 'image', input, input.type === 'image/jpeg' ? 'photo.jpg' : 'photo.png');
  if (reference) form.append('image[]', await (await fetch(reference)).blob(), 'reference.png');
  if (mask) {
    const src = new Image(),
      area = new Image();
    src.src = photo;
    area.src = mask;
    await Promise.all([src.decode(), area.decode()]);
    const c = document.createElement('canvas');
    c.width = src.width;
    c.height = src.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(area, 0, 0, c.width, c.height);
    const pixels = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = 255 - pixels.data[i];
    ctx.putImageData(pixels, 0, 0);
    form.append(
      'mask',
      await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(Error('Mask encoding failed'))))),
      'mask.png',
    );
  }
  const res = await fetch(base + '/images/edits', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + imageKey.trim() },
    body: form,
  });
  if (!res.ok) throw Error('Image edit failed (' + res.status + '). Check the image endpoint, key and model.');
  const result = (await res.json()).data?.[0]?.b64_json;
  if (!result) throw Error('Image provider must return b64_json');
  return { imageDataUrl: 'data:image/png;base64,' + result, providerNote: imageModel };
}
