import { escapeText } from './escapeText';
import type { SceneObject } from '../selection/sceneObjects';
import { recommendToolsFor } from './toolConsoles';

export type EditCategory = 'color' | 'addition' | 'label' | 'removal' | 'backdrop' | 'atmosphere' | 'general';

interface FollowUpOptions {
  editSummary: string;
  category: EditCategory;
  colorName?: string;
  colorHex?: string;
  selectedObj: SceneObject | null;
  usedLiveAi: boolean;
  needsApiKey?: boolean;
}

function getShadePalette(
  colorName?: string,
  colorHex?: string,
): { id: string; name: string; hex: string; strength: number }[] {
  const c = (colorName ?? '').toLowerCase();
  if (/(red|crimson|ruby|scarlet|rose|pink)/.test(c)) {
    return [
      { id: 'crimson', name: 'Crimson', hex: '#dc2626', strength: 82 },
      { id: 'ruby', name: 'Deep Ruby', hex: '#9f1239', strength: 86 },
      { id: 'burgundy', name: 'Burgundy', hex: '#7f1d1d', strength: 88 },
      { id: 'coral', name: 'Coral Red', hex: '#f43f5e', strength: 74 },
      { id: 'terracotta', name: 'Terracotta', hex: '#c2410c', strength: 78 },
      { id: 'rose', name: 'Soft Rose', hex: '#fb7185', strength: 68 },
    ];
  }
  if (/(blue|cobalt|navy|sky|cyan|teal)/.test(c)) {
    return [
      { id: 'cobalt', name: 'Cobalt', hex: '#2563eb', strength: 84 },
      { id: 'navy', name: 'Deep Navy', hex: '#1e3a8a', strength: 88 },
      { id: 'cerulean', name: 'Cerulean', hex: '#0284c7', strength: 78 },
      { id: 'ice', name: 'Ice Blue', hex: '#38bdf8', strength: 68 },
      { id: 'teal', name: 'Deep Teal', hex: '#0d9488', strength: 80 },
      { id: 'slate', name: 'Steel Blue', hex: '#475569', strength: 78 },
    ];
  }
  if (/(green|emerald|sage|olive)/.test(c)) {
    return [
      { id: 'emerald', name: 'Emerald', hex: '#10b981', strength: 82 },
      { id: 'forest', name: 'Forest', hex: '#15803d', strength: 86 },
      { id: 'jade', name: 'Deep Jade', hex: '#047857', strength: 85 },
      { id: 'sage', name: 'Muted Sage', hex: '#65a30d', strength: 72 },
      { id: 'olive', name: 'Olive', hex: '#4d7c0f', strength: 78 },
      { id: 'mint', name: 'Frosted Mint', hex: '#34d399', strength: 68 },
    ];
  }
  if (/(gold|yellow|amber|orange|brown|walnut|copper)/.test(c)) {
    return [
      { id: 'amber', name: 'Warm Amber', hex: '#d97706', strength: 80 },
      { id: 'gold', name: 'Brushed Gold', hex: '#eab308', strength: 78 },
      { id: 'copper', name: 'Copper', hex: '#c26d42', strength: 82 },
      { id: 'walnut', name: 'Walnut', hex: '#78350f', strength: 86 },
      { id: 'honey', name: 'Honey Glow', hex: '#f59e0b', strength: 72 },
      { id: 'ochre', name: 'Raw Ochre', hex: '#b45309', strength: 84 },
    ];
  }
  if (/(purple|violet|lavender|magenta)/.test(c)) {
    return [
      { id: 'violet', name: 'Amethyst', hex: '#8b5cf6', strength: 80 },
      { id: 'plum', name: 'Deep Plum', hex: '#6b21a8', strength: 86 },
      { id: 'lavender', name: 'Lavender', hex: '#a78bfa', strength: 70 },
      { id: 'orchid', name: 'Orchid', hex: '#c026d3', strength: 78 },
      { id: 'indigo', name: 'Indigo', hex: '#4f46e5', strength: 82 },
      { id: 'mauve', name: 'Dusty Mauve', hex: '#9333ea', strength: 74 },
    ];
  }
  return [
    { id: 'picked', name: colorName || 'Selected', hex: colorHex || '#dc2626', strength: 82 },
    { id: 'ruby', name: 'Deep Ruby', hex: '#9f1239', strength: 84 },
    { id: 'cobalt', name: 'Cobalt', hex: '#2563eb', strength: 82 },
    { id: 'emerald', name: 'Emerald', hex: '#10b981', strength: 80 },
    { id: 'amber', name: 'Amber', hex: '#d97706', strength: 76 },
    { id: 'ink', name: 'Charcoal', hex: '#27272a', strength: 86 },
  ];
}

/** No photo yet: ways to start. */
function buildEmptyWorkspaceConsole(hasKey = false): string {
  return `root = Console("Start with a photo", "Vibegraph makes the controls to fit it.", [photos, ${hasKey ? '' : 'key, '}guide])
photos = StartPhotos("Open a photo", "Or try one of these")
key = ApiKeySetup("Turn on the AI", "With a key, the controls are made for each photo and you can edit by asking. You can start without one.")
guide = StartTour("Take the tour", "One minute, on the real thing")`.replace(
    hasKey ? /\nkey = .*/ : /$^/,
    '',
  );
}

/** The user asked for something only the AI can do: offers to add a key above what works without it. */
export function withKeySetup(program: string): string {
  const asked = program.replace(/^(root\s*=\s*Console\(.*,\s*\[)/m, '$1needsKey, ');
  return asked === program
    ? program
    : `${asked}\nneedsKey = ApiKeySetup("Asking needs an AI key", "Add one and your request runs. Until then, these controls work without it.")`;
}

export function buildWholeSceneConsole(
  objects: SceneObject[],
  hasImage = true,
  hasKey = false,
  recTools: string[] = recommendToolsFor(null),
): string {
  if (!hasImage) {
    return buildEmptyWorkspaceConsole(hasKey);
  }
  const hasDistraction = objects.some((o) => o.category === 'distraction' && !o.localEdit.removed);
  const distractionItem = objects.find((o) => o.category === 'distraction' && !o.localEdit.removed);

  const cards = [
    `{ id: "auto", title: "Auto Balance Tone", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "Auto balance tonal range" }`,
    ...(hasDistraction && distractionItem
      ? [
          `{ id: "clean-dist", title: "Remove ${escapeText(distractionItem.shortLabel)}", tag: "AI Clean", accent: "#ef4444", actionType: "restyle-ai", prompt: "Seamlessly remove ${escapeText(distractionItem.label)} and match the surrounding surface" }`,
        ]
      : []),
    `{ id: "studio-relight", title: "Editorial Studio Relight", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Relight this photograph with soft balanced editorial studio lighting while preserving subject details" }`,
    `{ id: "marble-bg", title: "Sunlit Marble Backdrop", tag: "Scene", accent: "#e8dfd3", actionType: "replace-bg", prompt: "Sunlit cream travertine marble tabletop with soft diagonal window shadows" }`,
    `{ id: "open-curves", title: "Open Tone Curves", tag: "Grade", actionType: "open-curves", prompt: "curves" }`,
    `{ id: "open-crop", title: "Crop & Aspect Ratio", tag: "Frame", actionType: "open-crop", prompt: "crop" }`,
  ];

  // Calm default: the light sliders up front, ideas tucked away; browsing tools and looks
  // lives in the Effects browser, and everything applied lives in "Your edits".
  void recTools;
  return `root = Console("Light & Colour", "", [lightSec, hist, sugSec])
sugSec = Section("Ideas for this photo", "${cards.length}", [sugDeck], true)
sugDeck = SuggestionDeck(1, [
  ${cards.join(',\n  ')}
])
hist = HistogramCard(true)
lightSec = Section("Basic", "", [sExp, sCon, sHi, sSh, sWarm, sVib])
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sCon = ToneSlider("contrast", "Contrast", -100, 100)
sHi = ToneSlider("highlights", "Highlights", -100, 100)
sSh = ToneSlider("shadows", "Shadows", -100, 100)
sWarm = ToneSlider("warmth", "Temperature", -100, 100)
sVib = ToneSlider("vibrance", "Vibrance", -100, 100)`;
}

export function buildObjectConsole(obj: SceneObject): string {
  const title = escapeText(obj.label);
  const short = escapeText(obj.shortLabel);
  const id = escapeText(obj.id);

  if (obj.category === 'background' || obj.category === 'sky') {
    return `root = Console("${title}", "", [scope, bgSec, optSec, aiAct])
scope = ObjectScope("${id}", "${title}", "Scene")
bgSec = Section("Environments", "Replace", [picker])
picker = BackdropPicker([
  { id: "original", title: "Original Scene", subtitle: "Keep source backdrop", prompt: "Original scene lighting" },
  { id: "studio", title: "Soft Cyclorama", subtitle: "Clean commercial studio", prompt: "Clean minimalist warm grey studio cyclorama backdrop with soft diffused key light" },
  { id: "marble", title: "Sunlit Marble", subtitle: "Morning window shadows", prompt: "Sunlit cream travertine marble tabletop with soft diagonal window blinds shadow" },
  { id: "tokyo", title: "Tokyo Night Bokeh", subtitle: "Moody neon depth", prompt: "Out-of-focus Tokyo street at night with warm amber and cyan neon bokeh lights" },
  { id: "plaster", title: "Terracotta Arch", subtitle: "Minimal architectural wall", prompt: "Minimalist warm terracotta plaster architectural alcove with soft golden-hour sunlight" }
])
optSec = Section("Depth & Atmosphere", "Live", [oBlur, oBri, oHue])
oBlur = ObjectSlider("blur", "Background Bokeh Blur", 0, 18, "px")
oBri = ObjectSlider("brightness", "Backdrop Exposure", -50, 50)
oHue = ObjectSlider("hue", "Color Shift", -180, 180, "°")
aiAct = ModelAction("Render Backdrop with AI", "", "ideogram-replace-bg", "Clean minimalist warm grey studio cyclorama backdrop with soft diffused key light")`;
  }

  if (obj.category === 'distraction') {
    return `root = Console("${title}", "", [scope, sugSec, tuneSec, aiAct])
scope = ObjectScope("${id}", "${title}", "Distraction")
sugSec = Section("Cleanup & Swap", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "rm-dist", title: "Remove ${short}", tag: "Remove", accent: "#ef4444", actionType: "remove-object", prompt: "Seamlessly remove ${short} and reconstruct the natural table and background surface behind it" },
  { id: "blur-dist", title: "Soften into Bokeh", tag: "Instant", accent: "#2680eb", actionType: "blur-object", prompt: "Blur ${short} softly", blurPx: 10 },
  { id: "olive", title: "Swap: Olive Branch", tag: "AI Swap", accent: "#84cc16", actionType: "restyle-ai", prompt: "Replace ${short} with a subtle minimalist ceramic bud vase holding a single dried olive branch" },
  { id: "candle", title: "Swap: Amber Candle", tag: "AI Swap", accent: "#f59e0b", actionType: "restyle-ai", prompt: "Replace ${short} with a warm softly glowing minimalist glass votive candle" }
])
tuneSec = Section("Local Isolation", "Live", [oBlur, oBri])
oBlur = ObjectSlider("blur", "Local Blur", 0, 18, "px")
oBri = ObjectSlider("brightness", "Local Brightness", -50, 50)
aiAct = ModelAction("Remove ${short} with AI", "", "remove", "Seamlessly remove ${short} and fill with matching surface lighting and grain")`;
  }

  return `root = Console("${title}", "", [scope, tuneSec, fxSec, swatchSec, sugSec, objToolSec, bgToolSec, aiAct])
scope = ObjectScope("${id}", "${title}", "${escapeText(obj.category)}")
objToolSec = Section("Effects for ${short}", "", [objTools], true)
objTools = ToolCatalog(["surfaceBlur", "unsharpMask", "bloom", "spotlight"], "object")
bgToolSec = Section("Effects for the background", "", [bgTools], true)
bgTools = ToolCatalog(["gaussianBlur", "blackWhite", "fog", "vibranceBoost"], "background")
sugSec = Section("AI ideas", "", [deck], true)
deck = SuggestionDeck(2, [
  { id: "relight-obj", title: "Sculpt Rim Light", tag: "AI Light", accent: "#f59e0b", actionType: "restyle-ai", prompt: "Add crisp editorial rim lighting and specular highlights to ${short} while keeping the rest of the scene identical" },
  { id: "matte-obj", title: "Matte Editorial Finish", tag: "AI Style", accent: "#94a3b8", actionType: "restyle-ai", prompt: "Give ${short} a refined matte tactile finish matching the scene lighting" },
  { id: "blur-obj", title: "Soft Focus Depth", tag: "Instant", accent: "#2680eb", actionType: "blur-object", prompt: "Soften ${short}", blurPx: 8 },
  { id: "rm-obj", title: "Remove ${short}", tag: "Remove", accent: "#ef4444", actionType: "remove-object", prompt: "Seamlessly remove ${short} and reconstruct the natural background behind it" }
])
fxSec = Section("Shadow, glow & outline", "", [objFx], true)
objFx = ObjectFxControl(true)
swatchSec = Section("Tint", "", [swatches], true)
swatches = ColorSwatchGrid("Tint ${short}", "object", [
  { id: "red", name: "Crimson Red", hex: "#dc2626", strength: 78 },
  { id: "warm", name: "Warm Gold", hex: "#f59e0b", strength: 68 },
  { id: "cool", name: "Cobalt Blue", hex: "#2563eb", strength: 75 },
  { id: "emerald", name: "Emerald", hex: "#10b981", strength: 75 },
  { id: "violet", name: "Violet", hex: "#8b5cf6", strength: 72 },
  { id: "mono", name: "Neutral", hex: "#a1a1aa", strength: 85 }
])
tuneSec = Section("Adjust ${short}", "", [oBri, oShadows, oSkin, oTeeth, oSat, oHue, oBlur])
oShadows = ObjectSlider("shadows", "Shadows", -100, 100)
oSkin = ObjectSlider("skinSmoothing", "Skin smoothing", 0, 100, "%")
oTeeth = ObjectSlider("teethWhitening", "Reduce tooth yellow", 0, 100, "%")
oBri = ObjectSlider("brightness", "Brightness", -50, 50)
oSat = ObjectSlider("saturation", "Saturation", -100, 100)
oHue = ObjectSlider("hue", "Hue Shift", -180, 180, "°")
oBlur = ObjectSlider("blur", "Blur", 0, 18, "px")
aiAct = ModelAction("Apply AI Edit to ${short}", "", "ideogram-inpaint", "Enhance ${short} with clean studio detail and natural lighting while keeping everything else untouched")`;
}

/** Keyless fallback presets: three strengths of a sensible whole-photo polish for the edit type. */
function photoPresetBlock(kind: 'atmosphere' | 'general'): string {
  return kind === 'atmosphere'
    ? `presetSec = Section("AI Presets", "1-Click", [presets])
presets = SmartPresets("photo", [
  { id: "atmo-soft", name: "Soft Glow", values: { warmth: 10, highlights: -10, shadows: 12, vignette: 14 } },
  { id: "atmo-golden", name: "Golden Hour", values: { warmth: 26, tint: 4, highlights: -18, shadows: 16, vibrance: 14, vignette: 22 } },
  { id: "atmo-drama", name: "Dramatic", values: { contrast: 22, highlights: -22, shadows: -10, warmth: 14, vignette: 34 } }
])
`
    : `presetSec = Section("AI Presets", "1-Click", [presets])
presets = SmartPresets("photo", [
  { id: "pol-subtle", name: "Subtle", values: { contrast: 6, shadows: 8, vibrance: 8 } },
  { id: "pol-balanced", name: "Balanced", values: { exposure: 4, contrast: 12, highlights: -10, shadows: 14, vibrance: 14, clarity: 8 } },
  { id: "pol-bold", name: "Bold", values: { exposure: 6, contrast: 24, highlights: -18, shadows: 20, vibrance: 24, clarity: 16, vignette: 20 } }
])
`;
}

/** Controls for an edit that was just made, and ideas for the next one. */
export function buildContextualFollowUpConsole(opts: FollowUpOptions): string {
  const safeTitle = escapeText(opts.editSummary.slice(0, 30));

  if (opts.needsApiKey) {
    return `root = Console("Live AI Required · ${safeTitle}", "", [banner, sugSec])
banner = ApiKeyBanner("Add an AI key to generate and blend new things into the scene", "Add an AI key")
sugSec = Section("Instant Keyless Options", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "keyless-auto", title: "Auto Balance Tone", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "auto-tone" },
  { id: "keyless-curves", title: "Open Tone Curves", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" },
  { id: "keyless-crop", title: "Crop & Aspect Ratio", tag: "Frame", accent: "#94a3b8", actionType: "open-crop", prompt: "crop" },
  { id: "keyless-typo", title: "Add Poster Type", tag: "Type", accent: "#f59e0b", actionType: "open-typo", prompt: "typography" }
])`;
  }

  if (opts.category === 'color') {
    const shades = getShadePalette(opts.colorName, opts.colorHex);
    const swatchItems = shades
      .map((s) => `{ id: "${s.id}", name: "${escapeText(s.name)}", hex: "${s.hex}", strength: ${s.strength} }`)
      .join(',\n  ');
    const obj = opts.selectedObj;
    const scopeBlock = obj
      ? `scope = ObjectScope("${escapeText(obj.id)}", "${escapeText(obj.label)}", "Color Target")\n`
      : '';
    const blendBlock = opts.usedLiveAi
      ? `blendSec = Section("AI Layer Blend", "Live", [blend])\nblend = LayerBlendControl(false)\n`
      : '';
    const sections = [
      obj ? 'scope' : null,
      'shadeSec',
      'tweakSec',
      'presetSec',
      opts.usedLiveAi ? 'blendSec' : null,
      'sugSec',
    ]
      .filter(Boolean)
      .join(', ');

    const targetName = obj ? escapeText(obj.shortLabel) : 'Subject';

    return `root = Console("Tweaking Color · ${safeTitle}", "", [${sections}])
${scopeBlock}shadeSec = Section("Refine ${escapeText(opts.colorName || 'Color')} Shade", "Live", [shades])
shades = ColorSwatchGrid("Curated Shades", "object", [
  ${swatchItems}
])
tweakSec = Section("Fine Color Tweak", "60fps Live", [oStr, oHue, oSat, oBri])
oStr = ObjectSlider("tintStrength", "Tint Intensity", 0, 100, "%")
oHue = ObjectSlider("hue", "Hue Fine-Tune", -180, 180, "°")
oSat = ObjectSlider("saturation", "Saturation", -100, 100)
oBri = ObjectSlider("brightness", "Brightness", -60, 60)
presetSec = Section("AI Presets", "1-Click", [objPresets])
objPresets = SmartPresets("object", [
  { id: "col-subtle", name: "Subtle", values: { tintHex: "${opts.colorHex || '#dc2626'}", tintStrength: 38, saturation: 0 } },
  { id: "col-natural", name: "Natural", values: { tintHex: "${opts.colorHex || '#dc2626'}", tintStrength: 62, saturation: 8 } },
  { id: "col-bold", name: "Bold", values: { tintHex: "${opts.colorHex || '#dc2626'}", tintStrength: 86, saturation: 22, brightness: -4 } }
])
${blendBlock}sugSec = Section("Improve Scene Around ${targetName}", "Next Step", [deck])
deck = SuggestionDeck(2, [
  { id: "col-rim", title: "Add Matching Rim Glow", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Add a subtle specular rim highlight matching the new ${escapeText(opts.colorName || '')} tone on ${targetName} across the scene" },
  { id: "col-bg", title: "Contrast Backdrop Tone", tag: "Scene", accent: "#1e293b", actionType: "replace-bg", prompt: "Clean moody neutral editorial studio backdrop that makes the ${escapeText(opts.colorName || '')} ${targetName} pop with soft contact shadow" },
  { id: "col-auto", title: "Auto Balance Contrast", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "auto-tone" },
  { id: "col-curves", title: "Open Tone Curves", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" }
])`;
  }

  if (opts.category === 'addition') {
    const q = opts.editSummary.toLowerCase();
    const isSunWalk = /(sun|walk|sunset|beach|coast|horizon|silhouette|character)/.test(q);
    const cards = isSunWalk
      ? [
          `{ id: "add-shadow", title: "Cast Long Golden Shadow", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Enhance warm golden hour sun rays and cast a long natural silhouette shadow stretching from the walking character toward the viewer" }`,
          `{ id: "add-haze", title: "Atmospheric Sun Haze", tag: "AI Mood", accent: "#fb923c", actionType: "restyle-ai", prompt: "Add subtle warm volumetric sunset haze and soft lens flare wrapping naturally around the character silhouette" }`,
          `{ id: "add-grade", title: "Teal & Gold Cinema Grade", tag: "Instant", accent: "#2680eb", actionType: "open-curves", prompt: "curves" }`,
          `{ id: "add-crop", title: "Cinematic 16:9 Reframe", tag: "Frame", accent: "#94a3b8", actionType: "open-crop", prompt: "crop" }`,
        ]
      : [
          `{ id: "add-match", title: "Match Rim & Key Light", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Unify the lighting, shadow falloff, and color temperature between the added element (${safeTitle}) and the surrounding scene" }`,
          `{ id: "add-depth", title: "Shallow Depth Bokeh", tag: "AI Optics", accent: "#2680eb", actionType: "restyle-ai", prompt: "Add natural shallow depth of field background blur so the edited subject stands out crisply" }`,
          `{ id: "add-auto", title: "Auto Balance Tone", tag: "Instant", accent: "#10b981", actionType: "auto-tone", prompt: "auto-tone" }`,
          `{ id: "add-curves", title: "Fine-Tune Tone Curves", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" }`,
        ];

    const blendBlock = opts.usedLiveAi
      ? `blendSec = Section("Added Element Blend", "Live", [blend])\nblend = LayerBlendControl(false)\n`
      : '';
    const sections = [opts.usedLiveAi ? 'blendSec' : null, 'atmoSec', 'presetSec', 'sugSec'].filter(Boolean).join(', ');

    return `root = Console("Scene Updated · ${safeTitle}", "", [${sections}])
${blendBlock}sugSec = Section("Relative Scene Suggestions", "1-Click", [deck])
deck = SuggestionDeck(2, [
  ${cards.join(',\n  ')}
])
atmoSec = Section("Atmosphere & Light", "60fps Live", [sWarm, sHi, sSh, sVig])
sWarm = ToneSlider("warmth", "Sun Warmth", -100, 100)
sHi = ToneSlider("highlights", "Highlights", -100, 100)
sSh = ToneSlider("shadows", "Shadows", -100, 100)
sVig = ToneSlider("vignette", "Vignette", 0, 100, "%")
${photoPresetBlock('atmosphere')}`;
  }

  if (opts.category === 'label') {
    const obj = opts.selectedObj;
    const scopeBlock = obj
      ? `scope = ObjectScope("${escapeText(obj.id)}", "${escapeText(obj.label)}", "Text / Label")\n`
      : '';
    const sections = [obj ? 'scope' : null, 'lblSec', 'sugSec'].filter(Boolean).join(', ');
    return `root = Console("Text Updated · ${safeTitle}", "", [${sections}])
${scopeBlock}lblSec = Section("Poster & Overlay Copy", "Live", [lblEd])
lblEd = LabelEditor("VIBEGRAPH", "Title headline...")
sugSec = Section("Next Refinements", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "lbl-foil", title: "Crisp Gold Accent", tag: "AI Style", accent: "#eab308", actionType: "restyle-ai", prompt: "Refine the typography and graphic surface texture with subtle metallic gold detail while keeping the rest of the image identical" },
  { id: "lbl-relight", title: "Soft Key Light", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Add soft directional studio lighting highlighting the surface texture naturally" },
  { id: "lbl-auto", title: "Auto Balance Contrast", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "auto-tone" },
  { id: "lbl-curves", title: "Open Tone Curves", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" }
])`;
  }

  // Removal / Backdrop / Atmosphere / General
  const blendBlock = opts.usedLiveAi
    ? `blendSec = Section("AI Layer Blend", "Live", [blend])\nblend = LayerBlendControl(false)\n`
    : '';
  const sections = [opts.usedLiveAi ? 'blendSec' : null, 'tuneSec', 'presetSec', 'sugSec'].filter(Boolean).join(', ');

  return `root = Console("Applied · ${safeTitle}", "", [${sections}])
${blendBlock}sugSec = Section("Next Scene Improvements", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "gen-relight", title: "Studio Rim Relight", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Balance key and rim studio lighting across the scene naturally" },
  { id: "gen-auto", title: "Auto Balance Tone", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "auto-tone" },
  { id: "gen-curves", title: "Fine-Tune Curves", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" },
  { id: "gen-crop", title: "Crop & Reframe", tag: "Frame", accent: "#94a3b8", actionType: "open-crop", prompt: "crop" }
])
tuneSec = Section("Tone Polish", "60fps Live", [sExp, sCon, sWarm, sVib])
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sCon = ToneSlider("contrast", "Contrast", -100, 100)
sWarm = ToneSlider("warmth", "Temperature", -100, 100)
sVib = ToneSlider("vibrance", "Vibrance", -100, 100)
${photoPresetBlock(opts.category === 'atmosphere' ? 'atmosphere' : 'general')}`;
}

export function buildIntentSuggestionConsole(intent: string, selectedObj: SceneObject | null): string {
  const q = intent.toLowerCase();
  const targetLabel = selectedObj ? escapeText(selectedObj.shortLabel) : 'Photo';

  if (/(luxury|dark|ad|moody|cinematic|dramatic)/.test(q)) {
    return `root = Console("Luxury Dark Suggestions", "", [sugSec, lookSec])
sugSec = Section("Generated Directions", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "lux-bg", title: "Obsidian Marble Set", tag: "AI Scene", accent: "#18181b", actionType: "replace-bg", prompt: "Dark moody black Nero Marquina marble surface with dramatic low-key rim lighting and soft reflections" },
  { id: "lux-light", title: "Chiaroscuro Key Light", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Transform lighting into high-contrast luxury fragrance campaign chiaroscuro studio lighting" },
  { id: "lux-typo", title: "Add Editorial Masthead", tag: "Type", accent: "#e2e8f0", actionType: "open-typo", prompt: "typography" },
  { id: "lux-curves", title: "Deep Matte Curve", tag: "Curves", accent: "#2680eb", actionType: "open-curves", prompt: "curves" }
])
lookSec = Section("Instant Looks", "60fps", [presets])
presets = PresetGrid([
  { id: "cine", name: "Noir Contrast", exposure: -12, contrast: 28, highlights: -14, shadows: -16, warmth: 6, saturation: -12, vignette: 42, grain: 14 },
  { id: "bw", name: "Silver Gelatin", exposure: 2, contrast: 32, highlights: -8, shadows: -14, warmth: 0, saturation: -100, vignette: 36, grain: 24, grayscale: true }
])`;
  }

  return `root = Console("AI Suggestions · ${escapeText(intent.slice(0, 26))}", "", [sugSec, tuneSec])
sugSec = Section("Recommended Actions", "1-Click", [deck])
deck = SuggestionDeck(2, [
  { id: "custom-relight", title: "Relight ${targetLabel}", tag: "AI Light", accent: "#f59e0b", actionType: "relight-ai", prompt: "Relight ${targetLabel} with crisp balanced editorial studio lighting" },
  { id: "custom-bg", title: "Sunlit Marble Backdrop", tag: "Scene", accent: "#e8dfd3", actionType: "replace-bg", prompt: "Sunlit cream travertine marble tabletop with soft window shadows" },
  { id: "custom-tone", title: "Auto Tone & Balance", tag: "Instant", accent: "#2680eb", actionType: "auto-tone", prompt: "auto-tone" },
  { id: "custom-curves", title: "Tune Curves & Color", tag: "Grade", accent: "#a855f7", actionType: "open-curves", prompt: "curves" }
])
tuneSec = Section("Quick Sliders", "60fps Live", [sExp, sCon, sWarm, sVib])
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sCon = ToneSlider("contrast", "Contrast", -100, 100)
sWarm = ToneSlider("warmth", "Temperature", -100, 100)
sVib = ToneSlider("vibrance", "Vibrance", -100, 100)`;
}
