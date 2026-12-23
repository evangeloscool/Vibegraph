# Vibegraph

A photo editor for Windows with layers, masks, retouching and 73 effects. Edit everything by hand, or ask for a change in your own words. The AI is optional, and you can keep adjusting whatever it does.

**Windows x64 · v0.2.0 Beta · free and open source**

**[⬇ Download the Windows installer](https://github.com/evangeloscool/Vibegraph/releases)** ·
**[▶ Watch the demo](https://www.youtube.com/watch?v=dKed81dWNhg)**

![Vibegraph with a portrait open: the effects browser, light and colour sliders, and text, shape and adjustment layers](docs/screenshots/editor.webp)

## A full editor

No account and no AI key needed.

- **Layers:** blend modes, groups, clipping masks, adjustment layers, layer styles, smart filters, shapes and editable text
- **Selections and masks:** click an object to select it, or use the pen, lasso, wand, brush, colour range and gradient masks
- **Light and colour:** sliders, curves, colour wheels, HSL mixer, LUTs, and film and studio looks
- **Retouching:** healing, clone, liquify, skin smoothing and puppet warp
- **73 effects:** from blur, grain and light leaks to halftone, glitch and oil paint, each with a before and after preview
- **Camera RAW and PSD:** open RAW photos in 16-bit, and open or save layered PSD files
- **More than one photo:** panorama, HDR and focus stacking, copied settings, recorded actions and batch export
- **Export:** JPEG, PNG, WebP and 16-bit TIFF with colour profiles

Edits are kept separate from the original photo, so you can change your mind later. Unsaved work can be recovered after a crash.

## AI if you want it

![Vibegraph after two requests: the shutters are green and a title is added, with ideas for the next step in the sidebar](docs/screenshots/ask.webp)

Without an AI key, the AI stays off. Add one and you can type things like "make the shutters green" or "blur the background".

- **It mostly uses the editor's own tools.** You get the same masks, layers and sliders you would have made yourself, ready to adjust or undo.
- **It remembers the conversation.** After "make the door yellow" you can say "now the windows too".
- **It suggests, you decide.** Ideas for the open photo appear with a preview. Nothing changes until you click one.
- **Generated pixels are a choice.** Some requests, such as removing an object or adding something new, can use an image model. You can turn image models off in Preferences.

You choose the provider: Google Gemini, OpenAI, OpenRouter, Groq, Mistral AI, Nebius or another compatible one. The provider may charge you for what you use.

## Your photos

- Vibegraph has no account, ads or analytics, and never sends your photos to its developers.
- Without an AI key, your photos are not sent to an AI provider. Selecting objects works on your own computer.
- With AI on, opening a photo, selecting something or asking for an edit can send the picture and edit details to the provider you chose.

The [privacy notice](PRIVACY.md) has the details.

## Install

1. Download `Vibegraph_0.2.0-beta_x64-setup.exe` from the [releases page](https://github.com/evangeloscool/Vibegraph/releases).
2. Close Vibegraph if it is open, run the setup and select **Install** or **Update**. The installer is not signed yet, so Windows may show a warning: choose **More info**, then **Run anyway**.
3. Open a sample photo or drop in your own. **Window > Take the Tour** shows you around.

To use the AI, add a key in **Edit > Preferences > AI**. Keys are saved only if you ask for it.

The app needs the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/), which Windows 11 already has. To uninstall, use **Windows Settings > Apps > Installed apps > Vibegraph**. This also deletes settings, presets and saved keys unless you untick that option.

## Good to know

- This is a beta. Keep your original photos, and check the result before you share it.
- Object selection and depth models download the first time they are needed.
- The AI can make mistakes, and its speed depends on your provider.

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

The first start compiles the Rust part and takes a few minutes. See the [build instructions](BUILD.md) for the installer
and the [code guide](src/lib/README.md) for where things are.

Vibegraph is built with [Tauri](https://tauri.app), [Svelte](https://svelte.dev) and
[OpenUI](https://www.npmjs.com/package/@openuidev/svelte-lang). With OpenUI, the AI builds the sidebar from real, working
controls: sliders, looks and previews that edit the same document as the manual tools.

## License

The source code is [MIT licensed](LICENSE). The [brand policy](BRANDING.md) covers the name and artwork. See also the
[third-party notices](THIRD_PARTY_NOTICES.txt), [sample credits](src/assets/samples/CREDITS.md) and
[rawler source and relinking instructions](BUILD.md#rebuilding-with-modified-rawler).

Two optional models are downloaded when first used, under [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) and separate from this source code:

- [EdgeTAM](https://huggingface.co/onnx-community/EdgeTAM-ONNX) by Meta and collaborators, for selecting objects
- [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small) by the Depth Anything team, for depth
