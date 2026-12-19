/*
 * Validates the detection model against the repo's OWN runtime, no browser
 * needed:
 *
 *     node firefox/model.test.mjs [path/to/modelsub]
 *
 * Defaults to <repo>/assets/porda_model/modelsub. Imports the repo's bundled
 * tf.fesm.js, loads model2.json exactly like modules/offscreen/porda_detector.js
 * does (tf.loadGraphModel + tf.ones warm-up), then runs an image-shaped input
 * through the same decode path (transpose + first-2-class score slice) and
 * checks shapes / value sanity.
 *
 * The model dir is served over local HTTP because tf.loadGraphModel fetches.
 */
import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2] ?? join(repoRoot, "assets", "porda_model", "modelsub");

if (!existsSync(join(dir, "model2.json"))) {
  console.error(`no model2.json in ${dir}`);
  console.error("see assets/porda_model/README.md (or firefox/README.md for the store-model conversion).");
  process.exit(2);
}

// --- serve the model dir over HTTP (tf.loadGraphModel uses fetch) -----------
const server = http.createServer((req, res) => {
  try {
    const p = join(dir, decodeURIComponent(req.url.split("?")[0]));
    const data = readFileSync(p);
    res.writeHead(200, { "Content-Type": "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

// --- the repo's exact TF.js build ------------------------------------------
// The browser build's Node platform does `require('util')`; provide one.
import { createRequire } from "node:module";
globalThis.require ??= createRequire(import.meta.url);

const tf = await import(
  `file://${join(repoRoot, "modules", "offscreen", "tfjs", "tf.fesm.js")}`
);

await tf.setBackend("cpu");
await tf.ready();
console.log("tfjs backend:", tf.engine().backendName);

// --- load exactly like initModel() ------------------------------------------
const model = await tf.loadGraphModel(`http://127.0.0.1:${port}/model2.json`);
const inShape = model.inputs[0].shape;
console.log("input shape :", JSON.stringify(inShape));
console.log("output shape:", JSON.stringify(model.outputs.map((o) => o.shape)));

let failed = false;
if (JSON.stringify(inShape) !== JSON.stringify([1, 320, 320, 3])) {
  console.error("FAIL: repo expects input [1,320,320,3] (NHWC)");
  failed = true;
}

// warm-up, exactly like initModel()
const dummy = tf.ones(inShape);
const warm = model.execute(dummy);
tf.dispose(dummy);
console.log("warm-up ok:", (Array.isArray(warm) ? warm[0] : warm).shape);

// --- run an image-shaped input (0..1 RGB), like preprocess() ----------------
const img = tf.randomUniform([1, 320, 320, 3], 0, 1);
const t0 = Date.now();
const res = model.execute(img);
const out = Array.isArray(res) ? res[0] : res;
const data = await out.data();
const ms = Date.now() - t0;

let nan = 0, min = Infinity, max = -Infinity;
for (const v of data) {
  if (Number.isNaN(v)) nan++;
  if (v < min) min = v;
  if (v > max) max = v;
}
console.log(`inference ${ms}ms | out[${out.shape}] min=${min.toFixed(4)} max=${max.toFixed(4)} NaN=${nan}`);
if (nan > 0) {
  console.error("FAIL: NaN in model output");
  failed = true;
}

// decode like porda_detector.js: transpose [0,2,1] -> boxes / first-2 classes
const [n, c, num] = out.shape;
if (c === 19 || c === 6) {
  const trans = out.transpose([0, 2, 1]); // [1, N, C]
  const scores = trans.slice([0, 0, 4], [-1, -1, Math.min(2, c - 4)]);
  const s = Array.from(await scores.data());
  console.log(
    `decoder path ok: transpose -> [1,${num},${c}]; first-2-class scores ` +
      `min=${Math.min(...s).toFixed(3)} max=${Math.max(...s).toFixed(3)} (random input)`
  );
  trans.dispose();
  scores.dispose();
} else {
  console.error(`FAIL: unexpected channel count ${c} (repo decoder slices columns 4..5)`);
  failed = true;
}

server.close();
console.log(failed ? "RESULT: FAIL" : "RESULT: PASS");
process.exit(failed ? 1 : 0);
