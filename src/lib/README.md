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
| `io/` | Opening and saving: projects, autosave, PSD, camera RAW |
| `wiki/` | The catalogue of everything in the app, for the Effects browser and the AI (`forAi.ts`), with before / after previews |
| `tour/` | The guided tour |
| `components/` | The interface, grouped by where it sits: `shell`, `canvas`, `panels`, `dialogs`, `controls`, `ai`, `wiki` |

## Good places to start

- **How a panel is generated:** `ai/panels.ts` sends the photo and the component library to the model and
  streams the answer into `components/ai/AiThread.svelte`.
- **What happens to a typed request:** `ai/directEdits.ts` decides, and `ai/requests/` has a file for each kind.
- **What the AI remembers:** `ai/chat.svelte.ts` keeps one conversation for each open photo: requests, answers, clicked
  ideas and what was changed by hand. The sidebar shows it (`components/ai/ChatLog.svelte`) and the AI reads the same.
  Whatever does something for the user in words runs inside `chat.during`. It lasts until the photo is closed.
- **What is typed while the AI works** goes into the run's `inbox` (`ai/aiCursor.svelte.ts`). The agent reads it before its
  next step and says what each message is: a correction, an addition, or a job for later. Later ones wait in
  `chat.here.waiting` and the chat bar starts them one by one. After a stop they wait for the user.
- **Where the ideas come from** (the cards in the sidebar and the chips above the chat bar): `ai/ideas.ts` says what an
  idea is and how the AI writes one. The agent sends them with its last answer, the sidebar AI with its panel.
  `openui/Recommendations.svelte` draws them, `ai/requests/idea.ts` does what they say.
- **How the agent edits:** `ai/studioAgent.ts` is the loop. `ai/agent/` holds what it is told, its plan, its memory and
  the names it uses for layers and masks (L1, M1), `ai/tools/` the tools it can use, grouped by
  what they work on, and `ai/studioTools.ts` runs them.
  `ai/objectEdits.ts` removes things from the photo and adds new ones.
- **Adding a tool for the agent:** write it in the matching file in `ai/tools/`, with what it does (`about`) and what
  it takes (`args`) next to its code. That is all: the agent is told about it from there.
- **Adding anything else to the app** (a tool, a panel, a menu command): give it a page in `wiki/entries/workspace.ts`.
  The Effects browser, the agent and the sidebar AI all read those pages. `tests/catalogue.test.mjs` fails until it has one.
- **How the photo is drawn:** `renderPipeline` in `components/canvas/PhotoCanvas.svelte` draws a quick preview of
  960 × 640, which masks, samplers and the AI measure on. `render/sharpPicture.svelte.ts` draws the visible part again at
  screen resolution with the same functions (`paintSource`, `paintLook`, `paintShown`) and lays it on top. Whatever
  you add to the drawing goes into those three, sized by `k`, the pixels for one stage unit.
- **Adding an effect:** copy a file in `effects/`. It shows up in the Effects browser and the AI can use it.

Positions on the photo are stored as 0 to 1, so edits fit any size. `canvas/viewGeometry.ts` turns them into
screen positions through lens correction, rotation and flips.

The desktop side is in `src-tauri/src`: AI requests, RAW decoding, files, saved keys and content-aware fill.
