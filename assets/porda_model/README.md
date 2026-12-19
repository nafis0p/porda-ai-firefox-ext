# Detection model (not included)

The trained Porda AI detection model is **not part of this repository**.
Without it the extension builds and loads, but nothing is detected and the
background page console shows:

```
PordaAI: could not load the detection model from "moz-extension://.../assets/porda_model/modelsub/model2.json".
```

## Where the model goes

The extension loads a TensorFlow.js **graph model** from:

```
assets/porda_model/modelsub/model2.json
assets/porda_model/modelsub/<weight shards referenced by model2.json>.bin
```

The path is set by `MODEL_URL` in `modules/detection/porda_detector.js`.

## Getting the model

The upstream author's original TensorFlow.js model is not public. The
published extension ships a newer ONNX model; `npm run fetch-model`
(`tools/convert-store-model.mjs`) downloads that published package, converts
the model to the TensorFlow.js graph format expected here, installs it into
`assets/porda_model/modelsub/`, and validates it with `tools/model.test.mjs`.
It needs `python3`, `pip` and network access on the first run.

## What the model must look like

- Format: TensorFlow.js graph model (`"format": "graph-model"`)
- Input: `[1, 320, 320, 3]`, RGB, values scaled to `0..1`
- Output: YOLO-style, e.g. `[1, 19, N]` - 4 box values (`cx, cy, w, h`)
  followed by class scores. The decoder in `modules/detection/porda_detector.js`
  reads only the first two class columns (`4..5`): class `0` = male,
  class `1` = female. (The model produced by `npm run fetch-model` names
  those classes `male_head` and `female_head`; its other 13 classes are
  ignored by the decoder.)

After the first successful load the model is cached in the extension's
IndexedDB (`porda_model104`), so later starts don't read the files again. If
you replace the model, remove the extension and load it again (or clear that
IndexedDB entry).

Everything in this folder except this README is ignored by git.
