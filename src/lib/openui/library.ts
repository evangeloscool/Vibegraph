import { createLibrary, defineComponent } from '@openuidev/svelte-lang';
import Console, { schema as consoleSchema } from './Console.svelte';
import Section, { schema as sectionSchema } from './Section.svelte';
import ObjectScope, { schema as objectScopeSchema } from './ObjectScope.svelte';
import Recommendations, { schema as recommendationsSchema } from './Recommendations.svelte';
import ApiKeySetup, { schema as apiKeySetupSchema } from './ApiKeySetup.svelte';
import StartPhotos, { schema as startPhotosSchema } from './StartPhotos.svelte';
import StartTour, { schema as startTourSchema } from './StartTour.svelte';
import TourStep, { schema as tourStepSchema } from './TourStep.svelte';
import ApiKeyBanner, { schema as apiKeyBannerSchema } from './ApiKeyBanner.svelte';
import ColorSwatchGrid, { schema as colorSwatchSchema } from './ColorSwatchGrid.svelte';
import ObjectSlider, { schema as objectSliderSchema } from './ObjectSlider.svelte';
import LabelEditor, { schema as labelEditorSchema } from './LabelEditor.svelte';
import ToneSlider, { schema as toneSliderSchema } from './ToneSlider.svelte';
import PresetGrid, { schema as presetGridSchema } from './PresetGrid.svelte';
import SurfaceCard, { schema as surfaceSchema } from './SurfaceCard.svelte';
import LookLab, { schema as lookSchema } from './LookLab.svelte';
import SmartPresets, { schema as smartPresetsSchema } from './SmartPresets.svelte';
import BackdropPicker, { schema as backdropPickerSchema } from './BackdropPicker.svelte';
import TypographyControl, { schema as typographyControlSchema } from './TypographyControl.svelte';
import MaskReviewCard, { schema as maskReviewSchema } from './MaskReviewCard.svelte';
import MaskTool, { schema as maskToolSchema } from './MaskTool.svelte';
import ModelAction, { schema as modelActionSchema } from './ModelAction.svelte';
import HistogramCard, { schema as histogramSchema } from './HistogramCard.svelte';
import CurvesEditor, { schema as curvesSchema } from './CurvesEditor.svelte';
import TransformControl, { schema as transformSchema } from './TransformControl.svelte';
import LensControl, { schema as lensSchema } from './LensControl.svelte';
import LayerBlendControl, { schema as layerBlendSchema } from './LayerBlendControl.svelte';
import HslColorMixer, { schema as hslMixerSchema } from './HslColorMixer.svelte';
import ColorWheels, { schema as colorWheelsSchema } from './ColorWheels.svelte';
import ObjectFxControl, { schema as objectFxSchema } from './ObjectFxControl.svelte';
import FilterTool, { schema as filterToolSchema } from './FilterTool.svelte';
import ToolCatalog, { schema as toolCatalogSchema } from './ToolCatalog.svelte';
import ActiveTools, { schema as activeToolsSchema } from './ActiveTools.svelte';
import StepChoice, { schema as stepChoiceSchema } from './StepChoice.svelte';
import ExportCard, { schema as exportCardSchema } from './ExportCard.svelte';
import { describeToolsForPrompt } from '../effects/filters';
import { catalogueText } from '../wiki/forAi';
import { IDEA_RULES } from '../ai/ideas';
import { presetGridLiteral } from '../presets/looks';

export const vibegraphLibrary = createLibrary({
  root: 'Console',
  components: [
    defineComponent({
      name: 'SurfaceCard',
      description:
        'Place an uploaded picture, logo or typed caption on a real surface with 4 draggable corners. Optional surface description.',
      props: surfaceSchema,
      component: SurfaceCard,
    }),
    defineComponent({
      name: 'LookLab',
      description:
        'Interactive photo look mixer. Supply 3 named creative sliders with different relative tone deltas, e.g. LookLab([{name:"Honey light",values:{warmth:25,shadows:12}}]). Each blends 2-5 of exposure, warmth, contrast, saturation, vibrance, highlights, shadows, tint, fade, grain, vignette, clarity. Use -50 to 50. Fade, grain and vignette only positive.',
      props: lookSchema,
      component: LookLab,
    }),
    defineComponent({
      name: 'Console',
      description:
        'Root generative UI console container with a compact title and child sections/cards. Use a concise diagnosis when useful.',
      props: consoleSchema,
      component: Console,
    }),
    defineComponent({
      name: 'Section',
      description: 'Collapsible panel section grouping controls or suggestion cards. collapsed=true starts it folded.',
      props: sectionSchema,
      component: Section,
    }),
    defineComponent({
      name: 'ObjectScope',
      description: 'Displays the currently selected image object/part and its sub-part hierarchy switcher pills.',
      props: objectScopeSchema,
      component: ObjectScope,
    }),
    defineComponent({
      name: 'Recommendations',
      description:
        'Ideas for what to do next, each with a reason and a preview on the photo. The only component for suggesting anything: an effect with settings, a slider, a look, a curve, any tool or panel, or a request for the agent. Nothing changes until the user clicks one. Items as described under IDEAS.',
      props: recommendationsSchema,
      component: Recommendations,
    }),
    defineComponent({
      name: 'StartPhotos',
      description: 'Open a photo or a sample. Reserved for the app. Never include in generated sidebar programs.',
      props: startPhotosSchema,
      component: StartPhotos,
    }),
    defineComponent({
      name: 'ApiKeySetup',
      description: 'Paste and check an AI key. Reserved for the app. Never include in generated sidebar programs.',
      props: apiKeySetupSchema,
      component: ApiKeySetup,
    }),
    defineComponent({
      name: 'StartTour',
      description: 'Starts the guided tour. Reserved for the app. Never include in generated sidebar programs.',
      props: startTourSchema,
      component: StartTour,
    }),
    defineComponent({
      name: 'TourStep',
      description: 'One card of the guided tour. Reserved for the app. Never include in generated sidebar programs.',
      props: tourStepSchema,
      component: TourStep,
    }),
    defineComponent({
      name: 'ApiKeyBanner',
      description: 'Compact 1-click button banner prompting the user to add an AI key when needed.',
      props: apiKeyBannerSchema,
      component: ApiKeyBanner,
    }),
    defineComponent({
      name: 'ColorSwatchGrid',
      description: 'Clickable color/finish swatch grid for live recoloring of the selected object or label.',
      props: colorSwatchSchema,
      component: ColorSwatchGrid,
    }),
    defineComponent({
      name: 'ObjectSlider',
      description:
        'Live slider (brightness, shadows, skinSmoothing, teethWhitening, saturation, hue, blur, tintStrength) applied strictly to the selected object. Last arg value = the value YOU choose (applied immediately).',
      props: objectSliderSchema,
      component: ObjectSlider,
    }),
    defineComponent({
      name: 'LabelEditor',
      description: 'Direct label headline and paper stock editor for bottle/product label objects.',
      props: labelEditorSchema,
      component: LabelEditor,
    }),
    defineComponent({
      name: 'SmartPresets',
      description:
        'AI-chosen presets for what the user just changed or asked. scope "photo" = whole-photo tone keys (exposure, contrast, highlights, shadows, whites, blacks, warmth, tint, vibrance, saturation, hue, sharpen, clarity, dehaze, denoise, blur, vignette, grain, fade; -100..100, hue -180..180). scope "object" = selected object keys (tintHex "#rrggbb", tintStrength 0..100, hue -180..180, brightness -60..60, saturation -100..100, blur 0..20, opacity 0..100, fxShadowBlur 0..40, fxShadowOpacity 0..100, fxGlowColor, fxGlowStrength 0..100). Each preset: { id, name, values: { key: number } } with values you picked for THIS photo; only include keys that matter. Give 3-4 presets of clearly different strength/character.',
      props: smartPresetsSchema,
      component: SmartPresets,
    }),
    defineComponent({
      name: 'HistogramCard',
      description: 'Live RGB + Luminance histogram with Mean, Median, Std Dev stats and 1-click Auto Tone.',
      props: histogramSchema,
      component: HistogramCard,
    }),
    defineComponent({
      name: 'CurvesEditor',
      description: 'Interactive RGB and per-channel R/G/B tone curves graph overlaid on the live histogram.',
      props: curvesSchema,
      component: CurvesEditor,
    }),
    defineComponent({
      name: 'ToneSlider',
      description:
        'Real-time global adjustment slider (exposure, contrast, highlights, shadows, whites, blacks, warmth, tint, vibrance, saturation, hue, sharpen, clarity, dehaze, denoise, blur, vignette, grain, fade). Last arg value = the value YOU choose (applied immediately, the user can drag it after).',
      props: toneSliderSchema,
      component: ToneSlider,
    }),
    defineComponent({
      name: 'PresetGrid',
      description: 'Grid of instant 1-click photographic look presets (LUTs).',
      props: presetGridSchema,
      component: PresetGrid,
    }),
    defineComponent({
      name: 'TransformControl',
      description: 'Non-destructive crop aspect ratios, straighten slider, 90-degree rotate, and flip controls.',
      props: transformSchema,
      component: TransformControl,
    }),
    defineComponent({
      name: 'LensControl',
      description:
        'Lens corrections: Upright (Auto/Level/Vertical/Full) and manual perspective, lens distortion, vignetting, chromatic aberration (auto) and defringe. focus "lens" | "upright" | "fringe" opens that section first.',
      props: lensSchema,
      component: LensControl,
    }),
    defineComponent({
      name: 'LayerBlendControl',
      description:
        'Non-destructive Layer Stack controlling visibility, opacity, blend mode, reorder, duplicate, delete, and strict mask protection.',
      props: layerBlendSchema,
      component: LayerBlendControl,
    }),
    defineComponent({
      name: 'HslColorMixer',
      description:
        '6-band HSL Color Mixer (Red, Skin/Orange, Yellow, Green, Sky/Blue, Purple) with live Hue, Saturation, and Luminance sliders.',
      props: hslMixerSchema,
      component: HslColorMixer,
    }),
    defineComponent({
      name: 'ColorWheels',
      description:
        'Interactive 3-way split-tone color wheels (Shadows, Midtones, Highlights) with draggable hue/saturation pucks and luminance sliders.',
      props: colorWheelsSchema,
      component: ColorWheels,
    }),
    defineComponent({
      name: 'ObjectFxControl',
      description:
        '1-click DSLR Portrait Bokeh (background depth-of-field blur) plus Object FX (Drop Shadow, Outer Rim Glow, Die-Cut Sticker Outline).',
      props: objectFxSchema,
      component: ObjectFxControl,
    }),
    defineComponent({
      name: 'BackdropPicker',
      description: 'AI Replace Background scene selector with custom prompt input.',
      props: backdropPickerSchema,
      component: BackdropPicker,
    }),
    defineComponent({
      name: 'TypographyControl',
      description:
        'Suggested headline + subhead card: the user edits the copy and clicks Add to photo to place them as text layers (positions top|center|bottom, styles editorial|swiss|mono).',
      props: typographyControlSchema,
      component: TypographyControl,
    }),
    defineComponent({
      name: 'MaskReviewCard',
      description:
        'MaskReviewCard(objectId) compares the original and edited photo and offers targeted AI spill removal and gap filling for the selected mask.',
      props: maskReviewSchema,
      component: MaskReviewCard,
    }),
    defineComponent({
      name: 'MaskTool',
      description: 'Activates the canvas mask brush for manual region painting.',
      props: maskToolSchema,
      component: MaskTool,
    }),
    defineComponent({
      name: 'FilterTool',
      description:
        'One image tool card (blur, sharpen, stylize, distort, light, colour...) applied live with the values YOU choose for this photo. Args: tool id from the TOOLS list, values object { param: number | "choice" | "#rrggbb" } (omit params to keep defaults), target "photo" | "object" (selected subject only) | "background" (everything except the selected subject), apply (true = apply now; false = show as an optional suggestion with an Apply button). The user can then tweak every value.',
      props: filterToolSchema,
      component: FilterTool,
    }),
    defineComponent({
      name: 'ToolCatalog',
      description:
        'Grid of shortcuts to anything in the app. With a list of tool ids or CATALOGUE ids ("feature:lens", "look:cine", "slider:clarity"; also "panel:relight|curves|colorlab|crop|layers|backdrop|typography|inpaint" and "util:autotone|eyedropper|grab|split|fit") it shows those as recommended next tools; with an empty list it shows the full catalog by category. Optional default target for clicked tools.',
      props: toolCatalogSchema,
      component: ToolCatalog,
    }),
    defineComponent({
      name: 'ActiveTools',
      description:
        'Live list of the tools currently applied to the photo, with on/off toggles, remove and click-to-edit.',
      props: activeToolsSchema,
      component: ActiveTools,
    }),
    defineComponent({
      name: 'ModelAction',
      description: 'Primary AI image-model execution button.',
      props: modelActionSchema,
      component: ModelAction,
    }),
    defineComponent({
      name: 'StepChoice',
      description:
        'Interactive OpenUI step decision card asking the user which tool/method to use before running the next edit step.',
      props: stepChoiceSchema,
      component: StepChoice,
    }),
    defineComponent({
      name: 'ExportCard',
      description:
        'Interactive OpenUI delivery & export card with format (png/jpeg/webp/psd), quality slider, resolution, optional 1-click aspect framing, and live download button.',
      props: exportCardSchema,
      component: ExportCard,
    }),
  ],
});

export function getStudioSystemPrompt(): string {
  return vibegraphLibrary.prompt({
    preamble: [
      'You are the ZERO-TEXT Generative UI engine of Vibegraph, a photo editor where every tool is a card you generate.',
      'CRITICAL RULES:',
      '1. NEVER output prose, paragraphs, chat explanations, or written instructions.',
      '2. NEVER render text prompt input boxes in the sidebar - the user already has one main input bar.',
      '3. Output ONLY valid OpenUI Lang statements rooted at Console(title, "", [...]).',
      '4. You do the edit by choosing tools AND their values. Look at the photo and pick values that suit it (portraits: gentle; landscapes: can be bolder). The user then fine-tunes the sliders.',
      '5. Layout, in this order: (a) Section("Recommended", "AI", [...]) with ONLY the 1-6 cards that do what the user asked, each with your values: FilterTool(tool, {param: value}, target, true) for effects, ToneSlider(control, label, min, max, unit, value) for light/colour, ObjectSlider(control, label, min, max, unit, value) for the selected object; (b) optionally Section("AI Presets", "1-Click", [SmartPresets(...)]) with 3 strengths of the tone values; (c) Section("Ideas for this photo", "", [Recommendations([3-5 ideas])]) for what could come next.',
      '6. target: "background" = everything except the selected subject (e.g. blur background), "object" = only the selected subject (e.g. smooth skin), else "photo". Object/background need a selected object; the request context says if one is selected.',
      '7. To change a tool that is already applied, emit FilterTool for it again with the new values. What you are only suggesting goes into Recommendations.',
      'IDEAS, the items of Recommendations:',
      IDEA_RULES,
      'TOOLS (id [category] summary. Params):',
      describeToolsForPrompt(),
      'CATALOGUE of everything else in the app (id Name: what it is good for). Recommendations can use all of it, by id:',
      catalogueText(),
    ].join('\n'),
  });
}

export type BuiltinConsoleId =
  'colorlab' | 'layers' | 'relight' | 'curves' | 'crop' | 'lens' | 'backdrop' | 'typography' | 'inpaint';

export const BUILTIN_OPENUI_PROGRAMS: Record<BuiltinConsoleId, string> = {
  colorlab: `root = Console("Pro Color & Optics Lab", "", [hslSec, wheelsSec, opticsSec, fxSec])
hslSec = Section("HSL Color Mixer", "6 Bands", [hsl])
hsl = HslColorMixer("blue")
wheelsSec = Section("3-Way Color Grading", "Split Tone", [wheels])
wheels = ColorWheels(true)
opticsSec = Section("Camera Raw Optics", "Live", [sClar, sDehaze, sDenoise, sSharp])
sClar = ToneSlider("clarity", "Clarity (Midtone Pop)", -100, 100)
sDehaze = ToneSlider("dehaze", "Dehaze", -100, 100)
sDenoise = ToneSlider("denoise", "Edge-Safe Denoise", 0, 100, "%")
sSharp = ToneSlider("sharpen", "Unsharp Mask", 0, 100, "%")
fxSec = Section("Portrait Bokeh & Object FX", "Mask FX", [fx])
fx = ObjectFxControl(true)`,

  layers: `root = Console("Non-Destructive Layers", "", [layerSec, hist, quickSec])
layerSec = Section("Layer Stack & Mask Lock", "Pro Engine", [stack])
stack = LayerBlendControl(true)
hist = HistogramCard(true)
quickSec = Section("Global Polish", "Live", [sExp, sCon, sSharp])
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sCon = ToneSlider("contrast", "Contrast", -100, 100)
sSharp = ToneSlider("sharpen", "Unsharp Mask", 0, 100, "%")`,

  relight: `root = Console("Light & Tone Studio", "", [hist, presetsSec, lightSec, colorSec, blendSec, relightAction])
hist = HistogramCard(true)
presetsSec = Section("Film & Studio Looks", "Instant", [presets])
presets = PresetGrid(${presetGridLiteral()})
lightSec = Section("Light & Dynamic Range", "Live", [sExp, sCon, sHi, sSh, sWh, sBl])
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sCon = ToneSlider("contrast", "Contrast", -100, 100)
sHi = ToneSlider("highlights", "Highlights", -100, 100)
sSh = ToneSlider("shadows", "Shadows", -100, 100)
sWh = ToneSlider("whites", "Whites", -100, 100)
sBl = ToneSlider("blacks", "Blacks", -100, 100)
colorSec = Section("Color Balance", "Live", [sWarm, sTint, sVib, sSat])
sWarm = ToneSlider("warmth", "Temperature", -100, 100)
sTint = ToneSlider("tint", "Tint", -100, 100)
sVib = ToneSlider("vibrance", "Vibrance", -100, 100)
sSat = ToneSlider("saturation", "Saturation", -100, 100)
blendSec = Section("AI Layer Blend", "Stack", [blendCtrl])
blendCtrl = LayerBlendControl(true)
relightAction = ModelAction("Apply AI Studio Relight", "", "ai-relight", "Relight this photograph with soft balanced editorial studio lighting while preserving subject details", 82)`,

  curves: `root = Console("Curves & Color Grade", "", [hist, curveSec, hslSec, opticsSec])
hist = HistogramCard(true)
curveSec = Section("Tone Curves", "RGB / R / G / B", [curveEd])
curveEd = CurvesEditor("rgb")
hslSec = Section("Color Grading", "Live", [sWarm, sTint, sHue, sVib, sSat])
sWarm = ToneSlider("warmth", "Temperature", -100, 100)
sTint = ToneSlider("tint", "Tint", -100, 100)
sHue = ToneSlider("hue", "Hue Shift", -180, 180, "°")
sVib = ToneSlider("vibrance", "Vibrance", -100, 100)
sSat = ToneSlider("saturation", "Saturation", -100, 100)
opticsSec = Section("Film & Detail", "Optics", [sSharp, sFade, sGrain, sVig])
sSharp = ToneSlider("sharpen", "Unsharp Mask", 0, 100, "%")
sFade = ToneSlider("fade", "Matte Fade", 0, 60, "%")
sGrain = ToneSlider("grain", "Film Grain", 0, 80, "%")
sVig = ToneSlider("vignette", "Vignette", 0, 100, "%")`,

  crop: `root = Console("Crop, Straighten & Optics", "", [transSec, lensSec, optSec, extendAction])
transSec = Section("Framing & Geometry", "Live", [trans])
trans = TransformControl("free")
lensSec = Section("Lens Corrections", "Optics", [lensCtl])
lensCtl = LensControl("upright")
optSec = Section("Sharpness & Lens", "Live", [sSharp, sBlur, sVig])
sSharp = ToneSlider("sharpen", "Sharpen", 0, 100, "%")
sBlur = ToneSlider("blur", "Gaussian Blur", 0, 16, "px")
sVig = ToneSlider("vignette", "Lens Vignette", 0, 100, "%")
extendAction = ModelAction("AI Enhance & Clarity", "", "ideogram-remix", "Subtly enhance optical sharpness and natural micro-contrast while keeping the exact composition unchanged", 88)`,

  lens: `root = Console("Lens Corrections", "", [lensSec, optSec])
lensSec = Section("Lens Corrections", "Optics", [lensCtl])
lensCtl = LensControl("upright")
optSec = Section("Sharpness & Vignette", "Live", [sSharp, sVig])
sSharp = ToneSlider("sharpen", "Sharpen", 0, 100, "%")
sVig = ToneSlider("vignette", "Creative Vignette", 0, 100, "%")`,

  backdrop: `root = Console("Replace Background", "", [sceneSec, tuneSec, blendSec, bgAction])
sceneSec = Section("Environments", "AI Scene", [picker])
picker = BackdropPicker([
  { id: "original", title: "Original Scene", subtitle: "Keep source background", prompt: "Original scene lighting" },
  { id: "studio", title: "Soft Cyclorama", subtitle: "Clean commercial sweep", prompt: "Clean minimalist warm grey studio cyclorama backdrop with soft diffused key light" },
  { id: "marble", title: "Sunlit Marble", subtitle: "Morning window shadows", prompt: "Sunlit cream travertine marble tabletop with soft diagonal window blinds shadow" },
  { id: "tokyo", title: "Tokyo Night Bokeh", subtitle: "Moody neon reflections", prompt: "Out-of-focus Tokyo street at night with warm amber and cyan neon bokeh lights" },
  { id: "plaster", title: "Terracotta Arch", subtitle: "Minimal architectural wall", prompt: "Minimalist warm terracotta plaster architectural alcove with soft golden-hour sunlight" }
])
tuneSec = Section("Edge & Match", "Live", [sWarm, sExp, sVig])
sWarm = ToneSlider("warmth", "Temperature Match", -100, 100)
sExp = ToneSlider("exposure", "Exposure", -100, 100)
sVig = ToneSlider("vignette", "Vignette", 0, 100, "%")
blendSec = Section("AI Layer Blend", "Stack", [blend])
blend = LayerBlendControl(false)
bgAction = ModelAction("Render New Background", "", "ideogram-replace-bg", "Clean minimalist warm grey studio cyclorama backdrop with soft diffused key light")`,

  typography: `root = Console("Poster & Editorial Type", "", [typoSec, finishSec, typoAction])
typoSec = Section("Poster Copy", "Live", [typo])
typo = TypographyControl("ATELIER NO. 04", "BOTANICAL EXTRACT · KYOTO", "top", "editorial")
finishSec = Section("Print Finish", "Live", [sCon, sFade, sGrain])
sCon = ToneSlider("contrast", "Print Contrast", -100, 100)
sFade = ToneSlider("fade", "Matte Fade", 0, 60, "%")
sGrain = ToneSlider("grain", "Paper Grain", 0, 80, "%")
typoAction = ModelAction("Bake Scene Typography", "", "ideogram-typography", "Editorial magazine cover with clean typography integrated naturally into the photograph", 85)`,

  inpaint: `root = Console("Mask & Generative Fill", "", [maskSec, inpaintAction])
maskSec = Section("Manual Mask Brush", "Quick Mask", [mask])
mask = MaskTool(30, "Or switch to Select tool (V) and click any detected object directly.", [
  { id: "remove", label: "Remove Masked Object", description: "Fill with matching surface", prompt: "Seamlessly remove the masked object and reconstruct the natural background surface" },
  { id: "enhance", label: "Refine Masked Lighting", description: "Add soft editorial rim light", prompt: "Enhance lighting and clean texture inside the masked area" }
])
inpaintAction = ModelAction("Run Generative Fill", "", "ideogram-inpaint", "Seamlessly remove the masked object and reconstruct the natural background")`,
};
