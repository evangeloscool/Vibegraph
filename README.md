# Vibegraph

An early OpenUI build that turns a photo and an editing request into controls you can adjust on the canvas. Built for Burn The Chat in the **Application** track.

**Windows x64 · v0.1.0 Beta**

**[⬇ Download the Windows installer](https://github.com/evangeloscool/Vibegraph/releases/latest)** ·
**[▶ Watch the demo](https://www.youtube.com/watch?v=dKed81dWNhg)**

![Asking Vibegraph to make the door green: it selects the door and builds the controls for it](docs/screenshots/door-green.webp)

| Ask in your own words | A panel made for each photo |
| --- | --- |
| ![The AI prompt bar under the photo](docs/screenshots/ask.png) | ![A portrait with the AI-made Portrait Polish panel](docs/screenshots/portrait-panel.webp) |

## What it does

Edit photos with layers, masks, effects and editable text. Place a design on a door or poster by aligning its four corners, then adjust the lighting and texture to fit the surface.

## Why OpenUI

The right sidebar renders interactive panels with [OpenUI for Svelte](https://www.npmjs.com/package/@openuidev/svelte-lang). With AI enabled, the model chooses controls for the current photo or selection. Ask for three film looks and you can preview the results, blend them and undo changes. The sliders and previews operate on the same document as the manual tools.

## Install and run

1. Download `Vibegraph_0.1.0-beta_x64-setup.exe` from the GitHub release. The unsigned installer requires the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
2. Close Vibegraph, run setup, choose your folder and shortcuts, then select **Install** or **Update**. Click **Finish** to launch.
3. Open a sample photo or drop your own onto the canvas. Use **Edit > Preferences > AI** to choose a provider and add a key for AI-generated panels.

Key storage is opt-in. The welcome sidebar and **Window > Take the Tour** open the guide. To uninstall, use **Windows Settings > Apps > Installed apps > Vibegraph**. Local data cleanup is checked by default. Uncheck it to retain your settings, presets, saved keys and caches for a reinstall.

## Run from source

Works on Windows, and should build on macOS and Linux too (not tested there yet). You need
[Git](https://git-scm.com), [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
git clone https://github.com/evangeloscool/Vibegraph.git
cd Vibegraph
npm ci
npm run tauri dev
```

The first start compiles the Rust part and takes a few minutes. `npm run tauri build` makes an installer for the
system you are on (in `src-tauri/target/release/bundle`). See [build instructions](BUILD.md) and the
[code guide](src/lib/README.md).

## Demo video

[![Vibegraph demo video](https://img.youtube.com/vi/dKed81dWNhg/maxresdefault.jpg)](https://www.youtube.com/watch?v=dKed81dWNhg)

▶ **[Watch the one-minute demo on YouTube](https://www.youtube.com/watch?v=dKed81dWNhg)**

Try the demo workflow with the included lake sample. Ask for three film looks, adjust one in the OpenUI sidebar, compare with the original and export a PNG.

## Beta limitations and privacy

- Manual edits and built-in OpenUI panels work without a key. AI availability, response time and charges depend on your provider. Check selections and previews before exporting.
- With AI enabled, opening a photo or selecting an object can send images and edit details to your provider. See [Privacy](PRIVACY.md) or **Info** in the status bar.
- Local selection and depth models download on first use. This beta targets Windows x64.

## License

The source code is [MIT licensed](LICENSE). The [brand policy](BRANDING.md) covers the name and artwork. See [third-party notices](THIRD_PARTY_NOTICES.txt), [sample credits](src/assets/samples/CREDITS.md) and [rawler source and relinking instructions](BUILD.md#rebuilding-with-modified-rawler).

## Optional model downloads

- [EdgeTAM](https://huggingface.co/onnx-community/EdgeTAM-ONNX) by Meta and collaborators, for object masks.
- [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) by the Depth Anything team, for depth estimation.

Both ONNX Community conversions are downloaded at runtime under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0). Their weights are separate from this MIT-licensed source.


