# Where things are

| Folder | What is in it |
| --- | --- |
| `studio.svelte.ts` | The open document and all app state: photo, layers, adjustments, selection, history, settings |
| `ai/` | The editing agent, its tools, the generated sidebar panels, and requests to AI providers |
| `openui/` | The components the AI builds panels from. `library.ts` describes them to the model |
| `effects/` | One file per effect, see [effects/README.md](effects/README.md). `filters.ts` runs the stack |
| `render/` | Drawing the photo: light and colour on the GPU, with a CPU fallback |
| `selection/` | Object selection (EdgeTAM), lasso and wand, pen paths, masks and their edges |
| `layers/` | The layer stack: blending, adjustment layers, styles, shapes, smart objects, free transform |
| `local/` | Adjustments that apply to a mask |
| `grab/`, `object3d/` | Magic Grab: lifting an object out, filling the gap, turning it in 3D |
| `retouch/`, `paint/`, `text/` | Healing and liquify, brushes, text layers |
| `color/`, `lens/`, `merge/` | LUTs and colour profiles, lens corrections, panorama / HDR / focus stacking |
| `canvas/` | Geometry of the view: rulers, snapping, cropping, resizing |
| `batch/`, `actions/`, `presets/` | Several photos at once, recorded actions, presets and looks |
| `io/` | Opening and saving: projects, PSD, camera RAW |
| `wiki/` | The Effects browser and its before / after previews |
| `tour/` | The guided tour |
| `components/` | The interface, grouped by where it sits: `shell`, `canvas`, `panels`, `dialogs`, `controls`, `ai`, `wiki` |

## Good places to start

- **How a panel is generated:** `ai/panels.ts` sends the photo and the component library to the model and
  streams the answer into `components/ai/AiThread.svelte`.
- **How the agent edits:** `ai/studioAgent.ts` is the loop, `ai/studioTools.ts` the tools it can use.
  `ai/objectEdits.ts` removes things from the photo and adds new ones.
- **How the photo is drawn:** `renderPipeline` in `components/canvas/PhotoCanvas.svelte`.
- **Adding an effect:** copy a file in `effects/`. It shows up in the Effects browser and the AI can use it.

Positions on the photo are stored as 0 to 1, so edits fit any size. `canvas/viewGeometry.ts` turns them into
screen positions through lens correction, rotation and flips.

The desktop side is in `src-tauri/src`: AI requests, RAW decoding, files, saved keys and content-aware fill.
