# Detection model

The trained Porda AI detection model is bundled with the extension in this
repository:

```
assets/porda_model/modelsub/model2.json
assets/porda_model/modelsub/group1-shard1of3.bin
assets/porda_model/modelsub/group1-shard2of3.bin
assets/porda_model/modelsub/group1-shard3of3.bin
```

The path is set by `MODEL_URL` in `modules/detection/porda_detector.js`. The
build copies `assets/` into `dist/assets/`, so the packaged extension loads
the model locally from the extension package.

## Format

- Format: TensorFlow.js graph model (`"format": "graph-model"`)
- Input: `[1, 320, 320, 3]`, RGB, values scaled to `0..1`
- Output: YOLO-style `[1, 19, 2100]`; the decoder in
  `modules/detection/porda_detector.js` reads the first two class columns
  (`4..5`): class `0` = male head, class `1` = female head. The bundled model
  comes from the published Porda AI package and has 15 classes in total
  (`male_head`, `female_head`, `child_head`, `child_body`, `male_body`,
  `female_body`, `ladies_dress`, `gents_dress`, `immodest_clothing`,
  `bare_legs`, `nsfw`, `facial_hair`, `male_face`, `female_face`,
  `child_face`); the current decoder uses the first two.

## Validating

```bash
npm run test:model
```

This loads `assets/porda_model/modelsub/model2.json` with the repo's bundled
`modules/detection/tfjs/tf.fesm.js`, checks the shapes, and runs the decoder
path in Node without a browser.

After the first successful load in Firefox the model is cached in the
extension's IndexedDB (`porda_model104`), so later starts don't read the files
again. If you replace the model, remove the extension and load it again (or
clear that IndexedDB entry).

## Regenerating the model (optional)

`npm run fetch-model` (`tools/convert-store-model.mjs`) can rebuild the model
from the published Porda AI extension package: it downloads the package,
converts its ONNX model to the TensorFlow.js graph format expected here,
replaces the files in `assets/porda_model/modelsub/`, and runs
`tools/model.test.mjs`. It needs `python3`, `pip`, and network access on the
first run; its toolchain is cached in the gitignored `.convert-cache/`.
The model itself is the property of the original Porda AI author (see the
root `LICENSE` and README attribution).
