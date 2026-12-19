#!/usr/bin/env node
/*
 * Assembles a Firefox-ready build in dist/firefox/ without modifying any of
 * the author's files:
 *
 *   1. runs the existing Vite builds (content script + offscreen AI bundle),
 *   2. derives a Firefox manifest.json from the Chrome one,
 *   3. copies the wrapper (firefox/), src/, scripts/ and assets/ into
 *      dist/firefox/, and
 *   4. sanity-checks the result and warns about Chrome-only APIs that may
 *      appear after an upstream update.
 *
 * Usage:  node firefox/build.mjs
 * Then:   npx web-ext lint -s dist/firefox
 *         npx web-ext run  -s dist/firefox
 *
 * dist/firefox/ is covered by the repository's existing `dist` gitignore
 * rule, so nothing new needs to be ignored.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dist", "firefox");

// ---------------------------------------------------------------------------
// 1. Build the content script and the offscreen (AI) bundle
// ---------------------------------------------------------------------------

const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
for (const script of ["build", "build_offscreen"]) {
  console.log(`\n> npm run ${script}`);
  const res = spawnSync(npmCmd, ["run", script], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (res.status !== 0) {
    console.error(`Build failed: npm run ${script}`);
    process.exit(res.status ?? 1);
  }
}

// ---------------------------------------------------------------------------
// 2. Derive the Firefox manifest from the Chrome manifest
// ---------------------------------------------------------------------------

const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const firefox = structuredClone(manifest);

// Firefox has no offscreen API; the wrapper runs that code in the
// background event page instead (firefox/shims.js).
firefox.permissions = (firefox.permissions ?? []).filter((p) => p !== "offscreen");

// Chrome-only manifest keys.
delete firefox.minimum_chrome_version;
if (firefox.action) delete firefox.action.type; // built popup script is classic
for (const cs of firefox.content_scripts ?? []) delete cs.type; // built content script is an IIFE
if (firefox.content_security_policy) {
  // Firefox has no sandboxed extension pages.
  delete firefox.content_security_policy.sandbox;
}

// Firefox hard-limits add-on names to 45 characters (AMO rejects longer
// ones). Shorten the Chrome store name; adjust here if the author prefers
// different wording.
const FIREFOX_NAME_MAX = 45;
firefox.name = "PordaAI - Blur Haram in Images and Videos";
if (firefox.name.length > FIREFOX_NAME_MAX) {
  console.error(`Firefox name exceeds ${FIREFOX_NAME_MAX} chars: "${firefox.name}"`);
  process.exit(1);
}

// Background: the wrapper entry, run as a non-persistent event page.
firefox.background = { scripts: ["firefox/background.js"], type: "module" };

// Required by Firefox; mandatory for AMO signing.
// NOTE: once published to AMO, this id must never change.
// 142.0: gecko.data_collection_permissions needs Firefox 140+ (142+ on
// Android), and runtime.getContexts has existed since 127 - the web-ext
// linter checks both against this floor.
firefox.browser_specific_settings = {
  gecko: {
    id: "pordaai@pordaai.com",
    strict_min_version: "142.0",
    // Required by Firefox for new add-ons (AMO rejects without it). The
    // extension processes everything locally and sends nothing off-device
    // (only opens a few author web links via tabs.create), so "none" is the
    // accurate declaration. If a feature that transmits data is ever added,
    // switch this to the matching category (e.g. "websiteContent") - see
    // https://mzl.la/firefox-builtin-data-consent
    data_collection_permissions: {
      required: ["none"],
    },
  },
};

// ---------------------------------------------------------------------------
// 3. Assemble dist/firefox/
// ---------------------------------------------------------------------------

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, "firefox"), { recursive: true });

writeFileSync(join(outDir, "manifest.json"), JSON.stringify(firefox, null, "\t") + "\n");

// Only the runtime wrapper files - not the build script, README or tests.
for (const file of ["background.js", "shims.js"]) {
  cpSync(join(root, "firefox", file), join(outDir, "firefox", file));
}
for (const dir of ["src", "scripts", "assets"]) {
  cpSync(join(root, dir), join(outDir, dir), { recursive: true });
}

// ---------------------------------------------------------------------------
// 4. Sanity checks
// ---------------------------------------------------------------------------

let failed = false;
const required = [
  "manifest.json",
  "firefox/background.js",
  "firefox/shims.js",
  "src/background.js",
  "src/popup/popup.html",
  "scripts/content/content.js",
  "scripts/offscreen/offscreen.js",
];
for (const rel of required) {
  if (!existsSync(join(outDir, rel))) {
    console.error(`MISSING from dist/firefox/: ${rel}`);
    failed = true;
  }
}

if (!existsSync(join(root, "assets", "porda_model", "modelsub", "model2.json"))) {
  console.warn(
    "\nWARNING: model not present (assets/porda_model/modelsub/model2.json).\n" +
      "         The extension loads, but nothing will be detected.\n" +
      "         Obtain it with:  node firefox/convert-store-model.mjs\n" +
      "         (or see assets/porda_model/README.md)."
  );
}

// Chrome-only APIs the wrapper does NOT shim. If an upstream update
// introduces one of these, the Firefox build needs a new shim.
const CHROME_ONLY = [
  [/chrome\.sidePanel\b/, "chrome.sidePanel (Chrome-only sidebar API)"],
  [/chrome\.downloadShelf\b/, "chrome.downloadShelf (Chrome-only)"],
  [/chrome\.printing\b/, "chrome.printing (Chrome-only)"],
  [/chrome\.enterprise\./, "chrome.enterprise.* (Chrome-only)"],
  [/chrome\.documentScan\b/, "chrome.documentScan (Chrome-only)"],
];

function scanForChromeOnly(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      scanForChromeOnly(full);
    } else if (entry.endsWith(".js")) {
      const source = readFileSync(full, "utf8");
      for (const [pattern, label] of CHROME_ONLY) {
        if (pattern.test(source)) {
          console.warn(`\nWARNING: ${relative(root, full)} uses ${label}.\n` +
            `         firefox/shims.js does not cover it - a new shim is needed.`);
        }
      }
    }
  }
}
scanForChromeOnly(join(root, "src"));
scanForChromeOnly(join(root, "modules"));

if (failed) {
  console.error("\nBuild incomplete - see MISSING files above.");
  process.exit(1);
}

console.log(`\nFirefox build ready: ${relative(process.cwd(), outDir) || outDir}`);
console.log("Next steps:");
console.log("  npx web-ext lint -s dist/firefox     # validate the manifest");
console.log("  npx web-ext run  -s dist/firefox     # try it in Firefox");
console.log("  See firefox/README.md for packaging and the upstream-update checklist.");
