import { compatibleVision } from './compatible';
/**
 * Names a clicked object with Gemini vision ("Jeans", "Headphones") and says whether it is
 * clothing someone is wearing (Magic Grab uses that).
 */
import { invoke } from '@tauri-apps/api/core';
import { buildObjectConsole } from '../openui/objectConsoles';
import type { DecodedMask } from '../selection/maskOverlay';
import type { NormBox, SceneObject } from '../selection/sceneObjects';
import { studio } from '../studio.svelte';
import { streamProgram } from './panels';
import { isTauriRuntime, stripDataUrlPrefix } from './runtime';

let autoLabelSeq = 0;

/**
 * Sends a small crop with the clicked object outlined and asks for its name. Runs after the click, so
 * selecting stays instant.
 */
// A quick Grab immediately after a click should share the outstanding label request.
let pending:
  | { source: HTMLImageElement; id: string; mask: DecodedMask; box: NormBox; result: ReturnType<typeof labelObject> }
  | undefined;
export function autoLabelClickedObject(
  source: HTMLImageElement,
  id: string,
  box: NormBox,
  mask: DecodedMask,
  rect: NormBox,
) {
  if (
    pending &&
    pending.source === source &&
    pending.id === id &&
    pending.mask === mask &&
    pending.box.x === box.x &&
    pending.box.y === box.y &&
    pending.box.w === box.w &&
    pending.box.h === box.h
  )
    return pending.result;
  const result = labelObject(source, id, box, mask, rect);
  pending = { source, id, box, mask, result };
  const release = () => {
    if (pending?.result === result) pending = undefined;
  };
  void result.then(release, release);
  return result;
}

async function labelObject(
  sourceImg: HTMLImageElement,
  objId: string,
  objBox: NormBox,
  decoded: DecodedMask,
  contentRect: NormBox,
): Promise<{ label: string; worn: boolean | null } | null> {
  if (!studio.hasLlmConfigured) return null;
  const seq = ++autoLabelSeq;

  try {
    const natW = Math.max(1, sourceImg.naturalWidth || sourceImg.width);
    const natH = Math.max(1, sourceImg.naturalHeight || sourceImg.height);
    const scale = Math.min(1, 384 / Math.max(natW, natH));
    const w = Math.max(64, Math.round(natW * scale));
    const h = Math.max(64, Math.round(natH * scale));

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(sourceImg, 0, 0, w, h);

    const rx = ((objBox.x - contentRect.x) / Math.max(1e-4, contentRect.w)) * w;
    const ry = ((objBox.y - contentRect.y) / Math.max(1e-4, contentRect.h)) * h;
    const rw = (objBox.w / Math.max(1e-4, contentRect.w)) * w;
    const rh = (objBox.h / Math.max(1e-4, contentRect.h)) * h;
    ctx.drawImage(decoded.outlineCanvas, rx, ry, rw, rh);

    const thumbUrl = c.toDataURL('image/jpeg', 0.78);
    const model = studio.settings.geminiVisionModel.trim() || 'gemini-3.8-flash';

    let label = '';
    let categoryRaw = 'subject';
    let worn: boolean | null = null;

    if (studio.settings.mainEngine === 'compatible') {
      const raw = await compatibleVision({
        req: {
          systemPrompt:
            'Describe the outlined object. Return JSON only with label (short name), category (subject, background or distraction) and worn (boolean).',
          userPrompt: 'Label the outlined area.',
          imageDataUrl: thumbUrl,
          model: studio.settings.llmModel,
          apiKey: studio.settings.llmKey || null,
          baseUrl: studio.settings.llmBaseUrl,
          streamId: Date.now() % 1000000,
        },
      });
      const info = JSON.parse(raw);
      label = String(info.label ?? '');
      categoryRaw = String(info.category ?? 'subject');
      worn = info.worn === true;
    } else if (isTauriRuntime()) {
      const res = await invoke<{ label: string; category: string; worn?: boolean | null }>('gemini_label_object', {
        req: {
          imageBase64: thumbUrl,
          apiKey: studio.settings.geminiKey.trim() || null,
          model,
        },
      });
      label = res.label;
      categoryRaw = res.category;
      worn = typeof res.worn === 'boolean' ? res.worn : null;
    } else {
      const apiKey = studio.settings.geminiKey.trim();
      if (!apiKey) return null;
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { inlineData: { mimeType: 'image/jpeg', data: stripDataUrlPrefix(thumbUrl) } },
                {
                  text: 'The magenta outline highlights one selected part or object in this photo. Return ONLY strict JSON: {"label":"1-3 word name","category":"subject|part|person|background|sky|surface|distraction","worn":true|false}. worn = true only if it is clothing a person is wearing on their body (trousers, jeans, skirt, top, shirt, dress, jacket, underwear, swimwear...), false for accessories (headphones, hat, glasses, bag, jewellery), shoes and everything else. Example: {"label":"Pinstriped Jacket","category":"part","worn":true}.',
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) {
        console.warn('[auto-label] Gemini HTTP', res.status);
        return null;
      }
      const json = await res.json();
      const rawText = String(json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
      const s = rawText.indexOf('{');
      const e = rawText.lastIndexOf('}');
      if (s < 0 || e <= s) return null;
      const parsed = JSON.parse(rawText.slice(s, e + 1)) as { label?: string; category?: string; worn?: boolean };
      worn = typeof parsed.worn === 'boolean' ? parsed.worn : null;
      label = String(parsed.label ?? '').trim();
      categoryRaw = String(parsed.category ?? 'subject')
        .trim()
        .toLowerCase();
    }

    if (!label) return null;
    // Remember the clothing answer even if a newer click took over the name
    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === objId ? { ...o, wornClothing: worn ?? undefined } : o,
    );
    if (seq !== autoLabelSeq) return { label, worn };

    const validCats = new Set(['subject', 'part', 'distraction', 'background', 'surface', 'sky', 'person']);
    const category = (validCats.has(categoryRaw) ? categoryRaw : 'subject') as SceneObject['category'];
    const cleanLabel = label.slice(0, 26);
    const shortLabel = cleanLabel.slice(0, 18);

    const exists = studio.sceneObjects.some((o) => o.id === objId);
    if (!exists) return { label, worn };

    studio.sceneObjects = studio.sceneObjects.map((o) =>
      o.id === objId ? { ...o, label: cleanLabel, shortLabel, category } : o,
    );
    studio.maskVersion += 1;

    if (studio.selectedObjectId === objId) {
      const updated = studio.sceneObjects.find((o) => o.id === objId);
      const turn = studio.aiTurns.find((t) => t.id === studio.aiTurnId);
      if (updated && turn && turn.label.startsWith('Selected ')) turn.label = `Selected ${updated.shortLabel}`;
      // The AI panel already looked at the photo; only the built-in one needs the new name
      if (updated && !studio.isStreamingUI && turn?.source === 'offline') {
        await streamProgram(buildObjectConsole(updated), 8, turn);
      }
    }
    return { label, worn };
  } catch (err) {
    // Keeps the "Object N" name
    console.warn('[auto-label] failed:', err);
    return null;
  }
}
