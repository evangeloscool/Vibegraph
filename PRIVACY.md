# Privacy

Last updated: 21 December 2026

**Vibegraph does not send your photos, prompts, API keys or usage analytics to its developers.** The app and installer have no Vibegraph account, ad tracking or analytics service. The installer uses Windows Installer locally. If installation fails, a diagnostic log may remain in your Windows temporary folder. It can include your user name and file paths.

Some features do contact other companies, directly from your computer. This page says which, when and what they get.

## What stays on your computer

- Your photos, projects and exports. They are saved only where you choose.
- Copies of unsaved documents, in the app's own storage, so they can be recovered after a crash. Each is deleted when you save or close its document, or choose Delete when the app offers to recover it.
- Preferences, presets, looks, actions, imported LUTs and patterns, in the app's own storage.
- Your AI keys. Saving keys is off by default for new profiles. They are written to disk only if you tick "Remember on this PC", encrypted by Windows for your account. Without the tick they are gone when you close the app. A key you have set in Windows yourself, such as `GEMINI_API_KEY`, is used only if you allow it in Preferences.
- Object selection and 3D turning. They run on your computer. Your photo is not uploaded for them.

## What is sent when the AI is on

With AI enabled, the app can send a copy of your photo, your request, your earlier requests on that photo and edit details (such as layer names, text and slider values) directly to the configured AI provider. Your API key authenticates requests to that provider. This happens:

- when you open a photo or select something, so the AI can make controls that fit it;
- after some edits, and when you have used up the suggestions in the sidebar, so the AI can suggest what to do next;
- when you ask for an edit or use an AI tool. With a cutout layer selected, the AI can also receive a separate view of that layer before effects and transforms, alongside the canvas.

With "Review masks with AI" enabled, background removal and rectangular Magic Grab can send a crop and a mask preview to your vision provider. A difficult cutout can also send the crop to your image provider for one additional paid mask request. Turning off mask review disables this fallback. Magic Grab can still use the image model to fill the area behind the subject.

Making pictures (removing and adding things, Magic Grab) uses the provider's image model, which usually costs more. You can turn it off in Preferences.

Images can contain identifying details, including faces, addresses and text.

The provider handles what it gets under its own terms:

- **Google Gemini**: [API terms](https://ai.google.dev/gemini-api/terms) and [privacy policy](https://policies.google.com/privacy). Data handling can vary by region and billing plan.
- **OpenAI, OpenRouter, Groq, Mistral AI, Nebius, Ideogram** or any other provider you choose: see that provider's own policy.

Send photos of other people only if you are allowed to, and keep confidential pictures away from the AI features. To avoid sending images to AI providers, use the editor without AI keys and leave Windows key access off.

## Other connections

- **Hugging Face and jsDelivr**: the first time they are needed, the selection and 3D models and the code that runs them are downloaded from there. No photo is sent. Like any download, it shows them your IP address. See the [Hugging Face](https://huggingface.co/privacy) and [jsDelivr](https://www.jsdelivr.com/terms/privacy-policy-jsdelivr-net) policies.
- **Microsoft**: the app's window is drawn by Microsoft Edge WebView2, a part of Windows. It can send Microsoft diagnostic data according to your Windows settings. See the [Microsoft privacy statement](https://privacy.microsoft.com/privacystatement).

## Deleting everything

To remove a saved key, use **Remove key** in Preferences. Windows environment variables are managed separately in Windows.

In Windows **Installed apps**, choose Vibegraph and **Uninstall**. The option **Also delete settings, saved API keys and caches** starts checked. This clears your account's encrypted keys and Vibegraph WebView profile, including presets, looks, actions, imported LUTs and patterns, copies of unsaved documents, and downloaded model caches. Uncheck it to keep these for a reinstall. Updates and repairs preserve them. Direct MSI removal without the cleanup option also preserves them.

Photos, projects and exports saved outside the private app profile are unaffected. Uninstalling cannot remove data already sent to a provider. The local profile is in %LOCALAPPDATA%\com.vibegraph.app.

## Your rights

Privacy laws such as the GDPR in the EU and the CCPA in California let you see, correct and delete what a company holds about you. For data sent to one of the companies above, contact that company. In the EU you can also complain to your data protection authority.

Vibegraph is for adults: Google and other AI providers require users of their keys to be 18 or older.

## Changes and questions

This page changes when the app does. When reporting a problem, remove secrets and personal information from screenshots and logs before sharing them.
