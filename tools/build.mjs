#!/usr/bin/env node
/*
 * Builds the Firefox extension into dist/:
 *
 *   1. bundles the content script into dist/scripts/content/content.js,
 *   2. bundles the background page (with the TensorFlow.js detector) into
 *      dist/scripts/background/background.js,
 *   3. copies manifest.json, assets/ and the popup into dist/.
 *
 * Usage:  npm run build
 * Then:   npm start   (web-ext run -s dist)
 *         npm run lint (web-ext lint -s dist)
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "dist");

rmSync(outDir, { recursive: true, force: true });

console.log("\n> building content script");
await build({ root, configFile: join(root, "vite.config.js") });

console.log("\n> building background page (detector)");
await build({ root, configFile: join(root, "vite-background.config.js") });

// Static files
mkdirSync(outDir, { recursive: true });
cpSync(join(root, "manifest.json"), join(outDir, "manifest.json"));
cpSync(join(root, "assets"), join(outDir, "assets"), { recursive: true });
cpSync(join(root, "src", "popup"), join(outDir, "src", "popup"), { recursive: true });

// Sanity checks
let failed = false;
const required = [
	"manifest.json",
	"src/popup/popup.html",
	"src/popup/popup.js",
	"src/popup/popup.css",
	"scripts/content/content.js",
	"scripts/background/background.js",
];
for (const rel of required) {
	if (!existsSync(join(outDir, rel))) {
		console.error(`MISSING from dist/: ${rel}`);
		failed = true;
	}
}

// Firefox name length check (AMO rejects names longer than 45 characters).
const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
if (manifest.name.length > 45) {
	console.error(`Firefox add-on name exceeds 45 chars: "${manifest.name}"`);
	failed = true;
}

if (!existsSync(join(outDir, "assets", "porda_model", "modelsub", "model2.json"))) {
	console.warn(
		"\nWARNING: model not present (assets/porda_model/modelsub/model2.json).\n" +
			"         The extension loads, but nothing will be detected.\n" +
			"         It is bundled in the repository; see assets/porda_model/README.md\n" +
			"         (or regenerate it with: npm run fetch-model)."
	);
}

if (failed) {
	console.error("\nBuild incomplete - see errors above.");
	process.exit(1);
}

console.log(`\nFirefox build ready: ${relative(process.cwd(), outDir) || outDir}`);
console.log("Next steps:");
console.log("  npm start        # run in Firefox (web-ext run -s dist)");
console.log("  npm run lint     # validate manifest and code (web-ext lint -s dist)");
console.log("  npm run package  # create zipped/*.zip for AMO");
