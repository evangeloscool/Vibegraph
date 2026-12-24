# Effects

Every effect in Vibegraph (Gaussian Blur, VHS, Color Balance, …) is **one file**, in a folder named
after its category:

```
effects/
  index.ts            the list of all effects (order = order in the app)
  _shared/
    kit.ts            slider helpers (n, choice, color), the FilterDef type, fast image kernels
    proKit.ts         extra helpers: HSL conversion, value noise, bokeh, palettes, dithering
  blur/               gaussian-blur.ts, lens-blur.ts, motion-blur.ts, …
  sharpen/            unsharp-mask.ts, deblur.ts, …
  noise/  artistic/  stylize/  pixelate/  distort/  color/  light/  retouch/
```

To find an effect, open the folder for its category and the file named after it
(Color Balance → `color/color-balance.ts`).

## What's in an effect file

```ts
const effect: FilterDef = {
  id: 'gaussianBlur',          // internal name; saved in projects, so don't rename it
  name: 'Gaussian Blur',       // shown in the app
  category: 'blur',            // matches the folder
  summary: '…',                // one line, shown in the app and given to the AI
  keywords: ['blur', '…'],     // words people (and the AI) search for
  related: ['tiltShift', '…'], // ids of effects that go well with it
  params: [n('radius', 'Radius', 0, 60, 6, { unit: 'px' })],   // the sliders
  wiki: { goodFor: '…' },      // optional: Effects Wiki page extras
  run: (s, w, h, p, e) => …,   // the pixel code: takes RGBA pixels, returns new RGBA pixels
};
```

- **Sliders:** `n(key, label, min, max, default)` is a number slider, `choice(...)` a dropdown,
  `color(...)` a colour picker. Read them in `run` with `num(p, 'key', default)`, `str(...)`.
- **`e.scale`:** multiply pixel sizes (radius, distance) by it, so the preview and the full-size
  export look the same.
- **`wiki`** (all optional): `goodFor` text; `preview` settings and caption when the defaults show
  nothing; `previewBefore` to start the preview from a damaged photo (repair effects); `closeUp`
  for fine-detail effects.

## Changing an effect

Edit its file. Nothing else needs to change: the sliders panel, the AI's tool list, the
"Your edits" row and the Wiki page all read from it.

## Adding an effect

1. Copy a similar effect file into the right category folder and give it a new `id` and `name`.
2. Add one import line and one list entry in `index.ts`.

## Where the rest lives

- `../filters.ts`: the engine (looks effects up by id, runs your stack of effects, caching).
- `../stackWorker.ts`: runs the same stack in the background, for exports and big layers. So `run` can only use what it is
  given: no `document`, `window` or app state.
- `../canvasEngine.ts`: the basic sliders (exposure, curves, HSL, colour wheels) and drawing layers.
- `../looks.ts`: preset looks.
- `../wiki/`: the Effects Wiki browser (sliders, looks and curves pages, and preview rendering).
- `../openui/FilterTool.svelte`: the generic panel every effect gets in the sidebar.
