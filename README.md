# Porda AI Extension — Firefox

Introducing **Porda AI**, an innovative application designed to be your everyday AI companion, empowering the Muslim community to maintain modesty in the digital realm by blurring and covering non-mahram and haram objects in your browser.

This repository is the **Firefox port** of the open-source Porda AI Extension (originally by [hijam-git](https://github.com/hijam-git/porda-ai-extension), licensed AGPL-3.0). It is rebuilt around Firefox's WebExtension platform: it runs the AI detector directly inside the Firefox background event page, uses the promise-based `browser.*` API everywhere, and ships a native Firefox MV3 manifest — no Chrome offscreen document or service-worker emulation.

In today’s digital landscape, encountering haram and non-mahram content in images and videos is a significant challenge. Whether browsing social media, news portals, watching documentaries, or simply surfing the web, non-mahram content can appear unexpectedly. According to Islamic teachings, gazing upon non-mahram content is strictly haram, yet avoiding it can be difficult in the digital age.

By the grace of Allah 💚, we have developed the world’s first advanced AI solution. This cutting-edge technology automatically blurs haram objects in real-time, protecting you and your family from unwanted content in videos and images.

> **About this repository**
>
> - This is a **Firefox version** derived from the initial open-source release of Porda AI Extension (v1.1.15).
> - It is **not** the version currently on the Chrome Web Store (upstream's store version is different and closed-source).
> - The trained AI model is bundled in `assets/porda_model/modelsub/` (see [The detection model](#the-detection-model)).

## Try Porda AI App That Works Directly on Screen

💻 **Computer App version**: [Porda AI on GitHub](https://github.com/hijam-git/Porda-AI)

![Screenshot](github_static/readme_images/1.png)
![Screenshot](github_static/readme_images/2.png)
![Screenshot](github_static/readme_images/3.png)
![Screenshot](github_static/readme_images/4.png)
![Screenshot](github_static/readme_images/5.png)

## Features of Porda AI

💠 **100% Secure:**
- Runs entirely offline; no data is sent or stored externally.
- Ensures user privacy and data security.

💠 **User-Friendly Interface:**
- Intuitive design for easy navigation and settings adjustment.

💠 **Instant On/Off Toggle:**
- Enable or disable the extension without needing to reload the page.

💠 **Dynamic Settings Adjustment:**
- Change settings anytime without requiring a page reload.

💠 **Personalization for Websites:**
- Activate or deactivate detection for specific websites.
- Customizable whitelist/blacklist for sites.

💠 **Separate Settings for Images and Videos:**
- Independent settings for image detection and video detection.
- Customize detection preferences for each type of media.

💠 **Various Covering Options for Your Vision Comfort:**
- Blur, solid color, full blur, and background color (Bg color) for covering haram objects.

💠 **Fast Detection:**
- Detects and blurs haram objects as soon as the image or video is loaded, ensuring a smooth user experience.

💠 **Strong Caching Mechanism:**
- Dynamic and efficient caching for faster performance.

💠 **Optimization for High Accuracy:**
- Advanced AI trained with extensive custom data for precise detection of haram objects.
- Regular updates to improve detection accuracy.

💠 **Optimal Halal Vision:**
- Ensures maximum coverage of haram objects while preserving surrounding content (text, subtitles, etc.).
- Enhances user experience by showing as much of the halal surrounding content as possible.

💠 **Low Resource Consumption:**
- Optimized to run efficiently on both desktop and mobile devices, ensuring it does not slow down your device or impact other tasks.

## Requirements

- **Firefox 142 or newer** (desktop or Firefox for Android).
  `browser_specific_settings.gecko.strict_min_version` and
  `browser_specific_settings.gecko_android.strict_min_version` are `142.0`
  because Firefox's required `data_collection_permissions` manifest key needs
  140+ (142+ on Android). The `gecko_android` key is also what makes AMO flag
  the add-on as Android-compatible and show **Add to Firefox** on Android.
- **Node.js 18+** for building from source.

## Install

### From Firefox Add-ons (AMO)

Once published, install it from addons.mozilla.org (search for **PordaAI**).
The original Chrome extension remains available on the
[Chrome Web Store](https://chromewebstore.google.com/detail/pordaai-realtime-haramblu/ofhlminijomemliahkjjbgcbfoimjiaj) for Chrome users.

### From source (temporary add-on)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Build the Firefox extension into `dist/`:
   ```bash
   npm run build
   ```
3. Load it in Firefox, either:
   - **web-ext** (starts Firefox with the extension loaded):
     ```bash
     npm start
     ```
   - or manually: open `about:debugging#/runtime/this-firefox`, click
     **Load Temporary Add-on…**, and select `dist/manifest.json`.

The temporary add-on is removed when Firefox restarts. For a persistent
install, sign/package it with AMO (below).

## The detection model

The trained AI model is bundled in the repository at
`assets/porda_model/modelsub/` (`model2.json` plus its three weight shards),
and `npm run build` copies it into `dist/assets/` so the packaged extension
runs offline with the model included.

- Input: `[1, 320, 320, 3]` RGB (NHWC), values scaled to `0..1`.
- Output: `[1, 19, 2100]`; the decoder reads the first two class columns
  (`male_head` / `female_head` in the bundled model).
- Validate at any time with `npm run test:model` (runs the model with the
  repo's own `tf.fesm.js`; no browser needed).
- Optional: `npm run fetch-model` (`tools/convert-store-model.mjs`) regenerates
  the model from the published Porda AI extension package (needs `python3`,
  `pip`, and network access on the first run; its ~2.5 GB toolchain is cached
  in the gitignored `.convert-cache/`).

See [`assets/porda_model/README.md`](assets/porda_model/README.md) for details.

## Development

```bash
npm run build       # build content script + background/detector + static files into dist/
npm run lint        # web-ext lint -s dist
npm run package     # web-ext build -s dist -a zipped --overwrite-dest
npm start           # run in Firefox (web-ext run -s dist)
npm run test:model  # validate the model in Node
```

### Project structure

| Path | What it does |
|---|---|
| `src/background.js` | Firefox background event page: settings, message routing, detection lifecycle, image fallback helper |
| `modules/detection/` | Runs the AI model (TensorFlow.js) on images and video frames: detector, image queue/cache, detection manager |
| `modules/webpage/` | Content script: finds images/videos on the page, sends them for detection, draws the blur |
| `src/popup/` | Settings popup |
| `tools/` | Build script, model conversion script, model test |
| `assets/` | Icons and the bundled model (`assets/porda_model/modelsub/`) |

### How it works on Firefox

- Firefox MV3 `background.scripts` runs an **event page**, which has a DOM.
  The TensorFlow.js detector therefore runs directly in the background page;
  no offscreen document, offscreen permission, or service-worker shims are
  needed.
- Content scripts find images/videos and send them to the background with
  `browser.runtime.sendMessage`. The background sends results back to the
  originating tab/frame with `browser.tabs.sendMessage`, tagged with a
  **task ID** so the page knows which image or video the result belongs to.
- Everything uses Firefox's promise-based `browser.*` WebExtension API.
- `vite` bundles `modules/webpage/content.js` into an IIFE content script and
  `src/background.js` (with the detector and TensorFlow.js) into a single
  background script; `tools/build.mjs` assembles `dist/`.

### Permissions and privacy

- `storage` — save user settings and the site whitelist (settings use
  `storage.sync`, which stays local to the device on Firefox for Android;
  detection caching uses `storage.local`).
- `host_permissions: <all_urls>` — content script runs on pages and the
  background loads media for local detection.
- All processing is local. The extension sends no data to any server. The only
  outbound activity is opening a few author web links (`tabs.create` on
  install/update and links in the popup).
- `manifest.json` declares `data_collection_permissions: { required: ["none"] }`
  (required for new AMO submissions).
- The popup is self-contained (no remote stylesheets or fonts).

## Publishing to addons.mozilla.org (AMO)

1. Build and create the upload zip:
   ```bash
   npm install
   npm run build
   npm run lint          # expect 0 errors, 0 warnings
   npm run test:model
   npm run package       # -> zipped/*.zip (manifest.json at the zip root)
   ```
2. Sign in at <https://addons.mozilla.org/developers/> → **Submit a New
   Add-on** → **On this site** (public listing) → upload the zip from `zipped/`.
3. Fill in the listing (name, summary, description, category, 128 px icon,
   screenshots). Note Firefox limits add-on names to 45 characters; the
   manifest uses `PordaAI - Blur Haram in Images and Videos`.
4. **Source code upload**: AMO requires source for minified/bundled code (the
   Vite bundles in `scripts/`). Upload a zip of this repository (without
   `node_modules/`, `dist/`, `zipped/`, or `.convert-cache/`) and give
   the build steps:
   ```bash
   npm ci
   npm run build
   ```
   The model files in `assets/porda_model/modelsub/` are data bundled in the
   repository (originally converted with `tools/convert-store-model.mjs`),
   not code.
5. **Notes to reviewer**:
   - The detector runs in the Firefox background event page (MV3
     `background.scripts`); it has no offscreen document and no remote code.
   - `'wasm-unsafe-eval'` in the CSP is required by TensorFlow.js's WASM
     backend.
   - No data is collected (`data_collection_permissions` = `none`).
6. **Updates and Android compatibility**: bump `version` in `manifest.json`
   (every upload needs a new version), rebuild, and upload again under the same
   add-on. AMO reads Android compatibility from
   `browser_specific_settings.gecko_android` in the **uploaded XPI**, so a
   version published without that key will not show "Add to Firefox" for
   Android — upload a new version with the key to enable it. The
   `browser_specific_settings.gecko.id` (`pordaai@pordaai.com`) must never
   change after the first upload.
7. **Signing from the command line** (optional; needs API keys from
   <https://addons.mozilla.org/developers/addon/api/key/>):
   ```bash
   npx web-ext sign --source-dir dist --artifacts-dir zipped \
     --channel=unlisted --api-key "$AMO_JWT_ISSUER" --api-secret "$AMO_JWT_SECRET"
   ```
   Use `--channel=listed` to submit straight to AMO for review. `--channel=unlisted`
   gives a self-distributed signed XPI.

### Rights and attribution

Upstream code is licensed **AGPL-3.0** © the original Porda AI author
(`hijam-git`), and the model belongs to its author. If you publish this
Firefox port, keep the `LICENSE` and attribution, and publish with the
author's permission (or from the author's account) where required.

## Limitations

- Initially, the project was published as a Minimum Viable Product (MVP), so
  there are some limitations.
- We've prioritized detecting common objects first. As a result, the extension
  may not accurately detect more complex objects.
- The extension works well with images, but video detection may not be perfect
  for every frame. You can turn off video detection if needed.
- The extension works on most websites, but there are a few where it may not
  function correctly. Detection can be turned off on those sites.
- The initial open-source codebase (and this Firefox port) is older than the
  closed-source Chrome Web Store version; detection classes and behaviour may
  differ from that version.
- On Firefox for Android, `browser.storage.sync` does not sync across devices
  (settings stay local to the phone). Video detection is automatically disabled
  on Firefox for Android older than 164 because Mozilla bug 1526207 breaks
  `drawImage(video)` (black/empty frames) in those releases; on Android 15 the
  detector uses the CPU backend for correctness (Mozilla bug 1980347), which is
  slower than WebGL.
- A third-party browser that supports Firefox extensions is needed on older
  Android versions; Firefox for Android 142+ is supported directly.

## Tips

- For the best experience, use Firefox 142 or newer.
- If you don't need detection on a particular website, you can turn off
  detection for that site in the settings.
- Use the Porda AI app on your computer for direct screen integration on any app.
- For optimal performance, keep the accuracy setting at 40% or lower.
- If it suddenly stops working, simply reload the extension (`about:debugging`
  for a temporary add-on, or disable/enable it in `about:addons`).

## 📄 License

This project is licensed under the [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html).
See the [LICENSE](./LICENSE) file for details.

## Acknowledgements

### Porda AI Desktop
Porda AI Desktop is built entirely in-house by the Porda AI team.

### Porda AI Extension

These projects helped us learn how to implement our model on the web and
encouraged us to keep going. We are grateful to them:

- **[mgradyn](https://github.com/mgradyn)**
- **[juanjaho / real-time-object-detection-web-app](https://github.com/juanjaho/real-time-object-detection-web-app)**
- **[vladmandic / human](https://github.com/vladmandic/human)**
- **[Hyuto / yolov8-tfjs](https://github.com/Hyuto/yolov8-tfjs)**

The **[HaramBlur](https://github.com/alganzory/HaramBlur)** repo helped us learn how
to build and understand a browser extension. We used some of its functions
initially, though our model and many of our systems were different.

The current Porda AI Extension (the version on the Chrome Web Store) is entirely
different from all of the projects above. It is not open-source at this time.
This repository is based on the initial open-source release and adds a native
Firefox port.

## Contact Us

Upstream author contact:

- **Email:** [hijamweb@gmail.com](mailto:hijamweb@gmail.com)
- **Facebook:** [Abdullah](https://facebook.com/abdullah.holy)
- **LinkedIn:** [Hijam Ibna Omar](https://www.linkedin.com/in/hijamibnaomar/)
- **Phone (Bkash/Nagad/Whatsapp):** 01823170383
- **Feedback Form:** [Feedback Form](https://forms.gle/uKoWWYATQvLBHhkN9)
- **Firefox port issues:** open an issue on this repository.

Thank you for using Porda AI, and may Allah bless you with protection and guidance in the digital realm.
