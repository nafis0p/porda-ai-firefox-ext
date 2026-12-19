/*
 * Firefox entry point for the Porda AI extension.
 *
 * The upstream project (src/, modules/, manifest.json) targets Chrome only:
 *
 *   1. it creates a chrome.offscreen document to host the TensorFlow.js
 *      model - Firefox has no offscreen API, but its background event page
 *      has a full DOM, so the model can run there instead, and
 *
 *   2. that offscreen document talks to the service worker with
 *      chrome.runtime.sendMessage() - messages are never delivered back to
 *      the context that sent them, which breaks once both run in the same
 *      context (see the loopback shim).
 *
 * This entry point installs the shims and then loads the *unmodified*
 * src/background.js, so none of the author's files change. Static imports
 * evaluate in order: shims first, then the original background script, so
 * every listener the original registers is visible to the loopback.
 *
 * Rebuild after upstream updates with `node firefox/build.mjs` - see
 * firefox/README.md.
 */

import "./shims.js";
import "../src/background.js";
