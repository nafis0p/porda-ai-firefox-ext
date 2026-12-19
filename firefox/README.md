# Firefox support (wrapper)

This folder makes the extension run on Firefox **without changing any of the
author's files**. Everything Firefox-specific lives here; `src/`, `modules/`
and `manifest.json` stay exactly as upstream has them.

## Why a wrapper is possible

Almost everything the extension uses (`storage`, `tabs`, `windows`, `runtime`,
popups, content scripts, `chrome.*` callbacks) works in Firefox unchanged.
Only two things are Chrome-specific, and both can be shimmed from outside:

| Chrome-only | Firefox reality | Wrapper solution |
|---|---|---|
| `chrome.offscreen.createDocument()` — hosts the TensorFlow.js model | No offscreen API, but the MV3 background **event page has a full DOM** | `shims.js` makes `createDocument()` import `scripts/offscreen/offscreen.js` into the background context (once) |
| Offscreen doc ↔ service worker talk via `chrome.runtime.sendMessage()`, which is **never delivered back to the sender's own context** | Both would run in the *same* context, so self-sent messages (`getStoredSettings`, `getCurrentTab`, `getTabInfo`, `sendToTab`) would vanish | `shims.js` wraps `sendMessage()`: dispatch to listeners in this context first, pass through to the real API only when nobody local handled it |

Plus two small compatibility pieces: a `chrome.runtime.getContexts()` / `clients`
shim (the original feature-detects the offscreen document), and a transformed
`manifest.json` (see below).

## Files

| File | Purpose |
|---|---|
| `background.js` | Firefox entry point: `import "./shims.js"` then the unmodified `../src/background.js` (static import order guarantees shims are installed first) |
| `shims.js` | The three shims described above |
| `build.mjs` | Runs the existing Vite builds, derives the Firefox manifest, assembles `dist/firefox/`, sanity-checks the result |
| `shims.test.mjs` | Node unit test for the loopback shim (no browser needed) |
| `model.test.mjs` | Loads the detection model with the repo's own `tf.fesm.js` and runs the same warm-up/decode path as `porda_detector.js` (no browser needed) |
| `convert-store-model.mjs` | Rebuilds the model from the published Web Store package (see below) |

## The model

**The trained model is not in the repository** (`assets/porda_model/` contains
only a README; the model files are gitignored). That is upstream behaviour, not
a Firefox limitation - Chrome builds need it too.

The model inside the **published extension** (what your browser has installed)
is *not* the model this repo expects:

| | This repo (`porda_detector.js`) | Published extension (v2.4.0) |
|---|---|---|
| Runtime | TensorFlow.js graph model | ONNX Runtime Web |
| Model file | `assets/porda_model/modelsub/model2.json` | `offscreen/model/porda.onnx` |
| Input | `[1,320,320,3]` NHWC | `[1,3,320,320]` NCHW |
| Output | `[1,6,N]` (4 box + 2 classes) | `[1,19,2100]` (4 box + 15 classes) |

`firefox/convert-store-model.mjs` bridges the gap: it downloads the store
CRX, extracts `porda.onnx`, converts it with `onnx2tf` + `tensorflowjs` to a
TF.js graph model with **NHWC `[1,320,320,3]` input**, and installs it as
`assets/porda_model/modelsub/model2.json`:

```bash
node firefox/convert-store-model.mjs   # needs python3 + pip + network (first run)
node firefox/model.test.mjs            # validates against the repo's own TF.js
```

The result is compatible with the **unmodified** `porda_detector.js`: the
converted model's classes 0 and 1 are `male_head` / `female_head`, which are
exactly the two columns the decoder reads (`slice(..., [0,0,4], [-1,-1,2])`).
So the extension's "detect male / detect female" toggles blur male/female
heads - same shape of behaviour, from a newer 15-class model. The other 13
classes (child, nsfw, immodest clothing, ...) are present in the model but the
upstream decoder does not read them.

`assets/porda_model/*` is gitignored, so the converted model is never
committed (same as the original).

## Build & test

```bash
node firefox/shims.test.mjs        # unit-test the shim (no browser needed)
node firefox/model.test.mjs        # validate the model (no browser needed)
node firefox/build.mjs             # -> dist/firefox/
npx web-ext lint -s dist/firefox   # manifest validation
npx web-ext run  -s dist/firefox   # load it in Firefox (temporary add-on)
```

To package for AMO (manifest must be at the zip root):

```bash
mkdir -p zipped
(cd dist/firefox && npx bestzip ../../zipped/porda-ai-extension-firefox.zip *)
```

`dist/` is already covered by the repository's `.gitignore`.

## Publishing to addons.mozilla.org (AMO)

The derived manifest is already submission-shaped: `gecko.id`,
`strict_min_version: 142.0`, `data_collection_permissions: none`, shortened
name (<= 45 chars), and the `wasm-unsafe-eval` CSP for TensorFlow.js.

1. **Build, test, lint, zip** (manifest.json must sit at the zip root):

   ```bash
   node firefox/build.mjs
   node firefox/shims.test.mjs && node firefox/model.test.mjs
   npx web-ext lint -s dist/firefox                       # 0 errors, 1 expected warning
   npx web-ext build -s dist/firefox -a zipped --overwrite-dest
   # -> zipped/porda_ai_extension-1.1.15.zip
   ```

2. **Submit**: sign in at https://addons.mozilla.org/developers/ →
   **Submit a New Add-on** → **"On this site"** (listed/public) → upload the zip.

3. **Listing**: name, summary, description, category, 128px icon, screenshots.
   AMO review normally takes from a few hours to a few days.

4. **Source code upload**: AMO requires source for minified/bundled code (the
   Vite bundles `scripts/content/content.js` and `scripts/offscreen/offscreen.js`
   are minified). Submit a zip of this repo (the `firefox/` folder + upstream
   `src/`, `modules/`, `manifest.json`, `package*.json`) and say the build steps
   are:
   `npm ci && npm run build && npm run build_offscreen && node firefox/build.mjs`
   (the model at `assets/porda_model/modelsub/` is generated by
   `node firefox/convert-store-model.mjs`).

5. **Notes to reviewer** (paste into the form):
   - `chrome.offscreen.createDocument` is Chrome-only; `firefox/shims.js`
     replaces it by importing the same offscreen bundle into the Firefox
     background event page. Firefox's native `runtime.getContexts` rejects the
     `OFFSCREEN_DOCUMENT` enum, so the shim answers that query.
   - `chrome.runtime.sendMessage` self-delivery is emulated by a local-dispatch
     loopback in `firefox/shims.js` (offscreen and background share one context
     in Firefox).
   - `'wasm-unsafe-eval'` in the CSP is required by TensorFlow.js (WASM backend).
   - No remote code, no data collection. The popup loads a Font Awesome CSS from
     cdnjs (upstream code) - static styling only.

6. **Versions / updates**: the version comes from upstream `manifest.json`
   (1.1.15). For an AMO update, bump it there (or override `firefox.version`
   in `build.mjs`), rebuild and upload the new zip under the same add-on.
   The `gecko.id` (`pordaai@pordaai.com`) must never change after the first
   upload, and every upload needs a new version number.

   For an **unlisted signed build** (self-distribution, no public listing):

   ```bash
   npx web-ext sign --source-dir dist/firefox --artifacts-dir zipped \
     --channel=unlisted --api-key "$AMO_JWT_ISSUER" --api-secret "$AMO_JWT_SECRET"
   # API keys: https://addons.mozilla.org/developers/addon/api/key/
   ```
   Use `--channel=listed` to upload straight to AMO for review instead.

7. **Rights**: the code is AGPL-3.0 © the upstream author (`hijam-git`), and the
   model is the author's. Publish from the author's AMO account or with their
   permission.

## Verification status

Tested in this repository with **Firefox 162** (headless, via `web-ext run`):

- ✅ loads as a temporary add-on, background event page starts, **no JS errors**
- ✅ `getContexts` shim answers (Firefox's *native* implementation rejects the
  `OFFSCREEN_DOCUMENT` enum - the shim is therefore installed unconditionally)
- ✅ `chrome.offscreen` shim imports `scripts/offscreen/offscreen.js` into the
  background, and TensorFlow.js initialises (WebGL unavailable headless ->
  CPU fallback, as designed)
- ✅ **end-to-end detection with the converted model** (probe run): the
  offscreen listener came up ~10 s after start (model loaded on CPU), a
  `detectImg` request was accepted, and `porda.detect()` returned
  `[boxes, scores, classes, [xRatio, yRatio]]` through the shimmed
  `sendToTab` loopback ~9.5 s later
- ✅ `web-ext lint`: **0 errors**, 2 expected warnings (see below)
- ✅ `node firefox/shims.test.mjs`: 10/10 loopback tests pass
- ✅ `node firefox/model.test.mjs`: model loads with the repo's own TF.js,
  input `[1,320,320,3]`, output `[1,19,2100]`, decode path OK, no NaN

Expected lint warning (harmless):

| Warning | Why it is expected |
|---|---|
| `UNSUPPORTED_API offscreen.createDocument` | Static analysis sees the upstream `chrome.offscreen` call; at runtime the shim replaces it |

## When the author updates the project

1. Pull the upstream changes.
2. Run `node firefox/build.mjs` — the manifest is **derived** from
   `manifest.json` each time, so new permissions, version bumps, icon changes
   etc. flow through automatically.
3. Run `node firefox/shims.test.mjs` and `npx web-ext lint -s dist/firefox`.
4. Skim the build output for warnings: the build scans `src/` and `modules/`
   for known Chrome-only APIs (`sidePanel`, `downloadShelf`, ...) that the
   wrapper does not shim.
5. If the published store extension ships a newer model, re-run
   `node firefox/convert-store-model.mjs` (and `node firefox/model.test.mjs`).

Only two things may need manual attention after an update:

- **New Chrome-only API** in the code → add a shim in `firefox/shims.js`
  (the build's warning scan catches the common ones, but read the diff too).
- **The author switches a build target to ES modules** (e.g. the content
  script stops being an IIFE) → the manifest transform deliberately strips
  `content_scripts[].type` and `action.type`; revisit those lines in
  `build.mjs` if upstream starts relying on them.

## Known limitations / notes

- **Name shortened**: Firefox/AMO hard-limits add-on names to **45
  characters**, so the manifest transform replaces the 76-char Chrome store
  name with `"PordaAI - Blur Haram in Images and Videos"` (41 chars). Edit
  the `firefox.name` line in `build.mjs` if different wording is wanted.
- **`data_collection_permissions`**: set to `{ required: ["none"] }` in
  `build.mjs` - the extension processes locally and transmits nothing (verified
  by code scan: no `fetch`/XHR/WebSocket to remote hosts; the only outbound
  activity is opening author links via `tabs.create`). If any data-transmitting
  feature is added later, update it there (see
  https://mzl.la/firefox-builtin-data-consent).
- **Remote stylesheet in the popup**: upstream `src/popup/popup.html` loads
  Font Awesome from `https://cdnjs.cloudflare.com/...`. AMO reviewers may
  object to remote resources in extension pages; vendoring that CSS/font
  locally (or a build-transform rewrite) avoids the question. It currently
  passes `web-ext lint`.
- **Model provenance**: the model at `assets/porda_model/modelsub/` is
  **converted from the published extension's ONNX model** by
  `convert-store-model.mjs` (see "The model" above) - it is not the author's
  original TF.js model, which is not public. The repo decoder reads classes
  0/1 (`male_head` / `female_head`); the other 13 store classes are ignored
  by the upstream decoder. `assets/porda_model/*` is gitignored; the build
  warns if the model is absent.
- **GPU**: Firefox may not expose WebGL to the background event page (it did
  not in the headless test); the detector then falls back to the CPU backend
  (same code path as Chrome's fallback) - detection works but is slower.
- **Event-page lifecycle**: Firefox unloads the background when idle, so the
  model is reloaded from its IndexedDB cache on wake (a short pause after
  idle, same class of behaviour as Chrome's service-worker/offscreen
  lifecycle).
- **gecko id**: `pordaai@pordaai.com` in `build.mjs` - once the extension is
  published to AMO this id must never change (Firefox uses it for updates).
  Change it there if the author prefers another address.
- **min version**: `strict_min_version: "142.0"` - `data_collection_permissions`
  requires Firefox 140+ (142+ on Android) and `runtime.getContexts` needs 127+;
  the web-ext linter checks both against this floor.
