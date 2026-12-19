#!/usr/bin/env node
/*
 * Rebuilds the detection model for this repository from the published Chrome
 * Web Store package, then validates it against the repo's own TensorFlow.js.
 *
 *     node tools/convert-store-model.mjs   (or: npm run fetch-model)
 *
 * Why this exists: the published extension ships a different model - an ONNX
 * YOLOv8n (15 classes) run with ONNX Runtime Web, while this repo loads a
 * TensorFlow.js graph model and decodes 2 class columns. The converted model
 * is bundled in assets/porda_model/modelsub/; this script regenerates it.
 *
 * Compatibility notes (verified):
 *  - the store model's classes 0 and 1 are male_head / female_head, which are
 *    exactly the two columns porda_detector.js reads (slice columns 4..5);
 *  - onnx2tf's legacy backend (-tb tf_converter) produces a SavedModel with
 *    NHWC input [1,320,320,3], matching preprocess() in porda_detector.js;
 *  - the default flatbuffer_direct backend's SavedModel export (-fdosm) fails
 *    on this model ("input.shape.rank must be at least 5"), hence the legacy
 *    backend below.
 *
 * Requirements: python3 + pip (deps are installed into .convert-cache,
 * ~2.5 GB, and are NOT committed). Needs network access to the Web Store and
 * PyPI on first run.
 *
 * Note: the model is the property of the extension's author (AGPL-3.0 repo).
 * Re-running this script replaces the bundled model files in
 * assets/porda_model/modelsub/ (which are tracked in the repository).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cache = join(root, ".convert-cache"); // gitignored
const deps = join(cache, "pylibs");
const crxPath = join(cache, "porda.crx");
const onnxPath = join(cache, "porda.onnx");
const savedModelDir = join(cache, "saved_model");
const tfjsDir = join(cache, "tfjs");
const outDir = join(root, "assets", "porda_model", "modelsub");

const STORE_ID = "ofhlminijomemliahkjjbgcbfoimjiaj";
const CRX_URL =
  `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0` +
  `&acceptformat=crx2,crx3&x=id%3D${STORE_ID}%26uc`;

mkdirSync(cache, { recursive: true });

function run(cmd, args, opts = {}) {
  console.log(`\n> ${cmd} ${args.slice(0, 4).join(" ")}${args.length > 4 ? " ..." : ""}`);
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    env: { ...process.env, ...opts.env },
    ...opts,
  });
  if (res.status !== 0) {
    console.error(`Failed: ${cmd} (exit ${res.status})`);
    process.exit(res.status ?? 1);
  }
}

// ---------------------------------------------------------------------------
// 1. Download and unpack the published CRX
// ---------------------------------------------------------------------------
if (!existsSync(onnxPath)) {
  if (!existsSync(crxPath)) {
    console.log(`\n> downloading ${CRX_URL}`);
    const res = spawnSync("curl", ["-sL", "--max-time", "180", "-o", crxPath, CRX_URL]);
    if (res.status !== 0) {
      console.error("Could not download the CRX from the Chrome Web Store.");
      process.exit(1);
    }
  }
  // CRX3: "Cr24" + u32 version + u32 headerLen + header + ZIP. Extract the
  // model from the ZIP (needs only python3's zipfile).
  run("python3", [
    "-c",
    `
import struct, zipfile, io, sys
data = open(sys.argv[1], "rb").read()
assert data[:4] == b"Cr24", "not a CRX3 file"
hlen = struct.unpack("<I", data[8:12])[0]
zf = zipfile.ZipFile(io.BytesIO(data[12 + hlen:]))
names = [n for n in zf.namelist() if n.endswith(".onnx")]
if not names:
    sys.exit("no .onnx model inside the CRX")
open(sys.argv[2], "wb").write(zf.read(names[0]))
print("extracted", names[0], "->", sys.argv[2])
`,
    crxPath,
    onnxPath,
  ]);
}

// ---------------------------------------------------------------------------
// 2. Python tooling (installed into the gitignored cache on first run)
// ---------------------------------------------------------------------------
const pyEnv = { PYTHONPATH: deps, PATH: `${join(deps, "bin")}:${process.env.PATH ?? ""}` };
if (!existsSync(join(deps, "onnx2tf"))) {
  run("python3", [
    "-m", "pip", "install", "--quiet", "--target", deps,
    "tensorflow", "tf_keras", "onnx2tf", "tensorflowjs", "onnx", "onnxruntime",
  ], { env: { PIP_CACHE_DIR: join(cache, "pip-cache") } });
}

// ---------------------------------------------------------------------------
// 3. ONNX -> SavedModel (legacy backend; NHWC [1,320,320,3] input)
// ---------------------------------------------------------------------------
if (!existsSync(join(savedModelDir, "saved_model.pb"))) {
  run("python3", ["-m", "onnx2tf", "-i", onnxPath, "-o", savedModelDir, "-tb", "tf_converter"], { env: pyEnv });
}

// ---------------------------------------------------------------------------
// 4. SavedModel -> TF.js graph model
//    (tensorflowjs 3.15 on modern NumPy/TF needs two small import shims)
// ---------------------------------------------------------------------------
const shim = join(cache, "tfjs_converter_shim.py");
writeFileSync(
  shim,
  `import sys, types
import numpy as np
for _n, _v in (("object", object), ("bool", bool), ("int", int), ("float", float),
               ("str", str), ("complex", complex), ("long", int), ("unicode", str)):
    if not hasattr(np, _n):
        setattr(np, _n, _v)
class _HubStub(types.ModuleType):
    def __getattr__(self, name):
        raise RuntimeError(f"tensorflow_hub stub: {name} requested (TF-Hub conversion not supported here)")
sys.modules.setdefault("tensorflow_hub", _HubStub("tensorflow_hub"))
from tensorflowjs.converters.converter import main
sys.exit(main([" ".join(sys.argv[1:])]))
`
);

rmSync(tfjsDir, { recursive: true, force: true });
run("python3", [
  shim,
  "--input_format=tf_saved_model",
  "--output_format=tfjs_graph_model",
  "--signature_name=serving_default",
  "--saved_model_tags=serve",
  savedModelDir,
  tfjsDir,
], { env: pyEnv });

// ---------------------------------------------------------------------------
// 5. Install where porda_detector.js expects it
// ---------------------------------------------------------------------------
mkdirSync(outDir, { recursive: true });
const files = readdirSync(tfjsDir);
if (!files.includes("model.json")) {
  console.error("converter produced no model.json");
  process.exit(1);
}
for (const f of files) {
  copyFileSync(join(tfjsDir, f), join(outDir, f === "model.json" ? "model2.json" : f));
}
console.log(`\nInstalled model into ${outDir}`);

// ---------------------------------------------------------------------------
// 6. Validate against the repo's own TensorFlow.js
// ---------------------------------------------------------------------------
run(process.execPath, [join(root, "tools", "model.test.mjs")]);
