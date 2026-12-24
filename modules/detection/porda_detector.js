import * as tf from "./tfjs/tf.fesm.js";

// The trained detection model is bundled with the extension in
// assets/porda_model/modelsub/ (model2.json + weight shards).
// See assets/porda_model/README.md.
const MODEL_URL = browser.runtime.getURL(
  "assets/porda_model/modelsub/model2.json"
);

// IndexedDB key used to cache the model after the first successful load
const INDEXED_DB_MODEL_KEY = "porda_model104";

export default class PordaDetector {
  constructor(pordaSettings) {
    this._pordaModel = null;
    this.isDetecting = false;
    this.settings = pordaSettings;
    this.targetClasses = [];
    this.detectPromise = Promise.resolve();
    this.detectPromiseVideo = Promise.resolve();

    this.canvas = null;
    this.ctx = null;
    this._modelLoadingPromise = null;
    this._activeBackend = null;
    this._platformPromise = null;

  }

  _getPlatform = async () => {
    if (!this._platformPromise) {
      this._platformPromise = (async () => {
        let os = "unknown";
        try {
          const info = await browser.runtime.getPlatformInfo();
          os = info.os || os;
        } catch (_) {}
        let androidMajor = null;
        if (os === "android") {
          const match = navigator.userAgent.match(/Android\s+(\d+)/);
          androidMajor = match ? parseInt(match[1], 10) : null;
        }
        return { os, androidMajor };
      })();
    }
    return this._platformPromise;
  };

  _selectBackend = async () => {
    // TF.js 4.1 sets failIfMajorPerformanceCaveat:true unless this flag is set,
    // which breaks WebGL context creation in Firefox background pages without
    // hardware-accelerated compositing (https://bugzil.la/1679671).
    tf.env().set('SOFTWARE_WEBGL_ENABLED', true);

    const { os, androidMajor } = await this._getPlatform();
    // Firefox for Android 15 has a WebGL inference correctness regression
    // (https://bugzil.la/1980347); use CPU there for accurate detections.
    if (os === 'android' && androidMajor !== null && androidMajor >= 15) {
      await tf.setBackend('cpu');
      await tf.ready();
      this._activeBackend = 'cpu';
      return;
    }

    // Prefer WebGL; fall back to CPU when unavailable (e.g. restricted mobile GPU).
    let webglReady = false;
    try {
      webglReady = await tf.setBackend('webgl');
      if (webglReady) await tf.ready();
    } catch (_) {
      webglReady = false;
    }
    if (!webglReady) {
      await tf.setBackend('cpu');
      await tf.ready();
      this._activeBackend = 'cpu';
    } else {
      this._activeBackend = 'webgl';
    }
  };

  _fallbackToCpu = async () => {
    if (this._activeBackend === 'cpu') return false;
    try {
      await tf.setBackend('cpu');
      await tf.ready();
      this._activeBackend = 'cpu';
      // Release WebGL-bound weights before reloading the model on CPU.
      const previousModel = this._pordaModel?.net;
      this._pordaModel = { net: null, inputShape: [1, 0, 0, 3] };
      previousModel?.dispose?.();
      await this.initModel(true);
      return Boolean(this._pordaModel?.net);
    } catch (error) {
      console.error("PordaAI: CPU backend fallback failed:", error);
      return false;
    }
  };


  updateSettings(newSettings) {
    this.settings = { ...this.settings, ...newSettings };

    // if (this.settings.isDetectMale) this.targetClasses.push(0);
    // if (this.settings.isDetectFemale) this.targetClasses.push(1);
    // this.settings.accuracyScore=parseInt(this.settings.accuracyScore)

    //console.log("settigns updated", this.settings)
  }

  get pordaModel() {
    return this._pordaModel;
  }

  
  initModel = async (forceCpu = false) => {
    if (this._modelLoadingPromise && !forceCpu) {
      return this._modelLoadingPromise;
    }

    this._pordaModel = {
      net: null,
      inputShape: [1, 0, 0, 3]
    };

    const loadTask = Promise.resolve().then(async () => {
      try {
        if (forceCpu) {
          await tf.setBackend('cpu');
          await tf.ready();
          this._activeBackend = 'cpu';
        } else {
          await this._selectBackend();
        }

        let loadedModel = null;
        try {
          // Fast path: model cached in IndexedDB from a previous run
          loadedModel = await tf.loadGraphModel('indexeddb://' + INDEXED_DB_MODEL_KEY);
        } catch (indexedDbError) {
          // First run or IndexedDB unavailable (e.g. Private Browsing / Android eviction):
          // load directly from the extension package.
          loadedModel = await tf.loadGraphModel(MODEL_URL);

          // Warm up the model
          const dummyInput = tf.ones(loadedModel.inputs[0].shape);
          const warmup = loadedModel.execute(dummyInput);
          tf.dispose(dummyInput);
          if (Array.isArray(warmup)) warmup.forEach((t) => t.dispose?.());
          else warmup?.dispose?.();

          // Cache in IndexedDB for faster startup next time; failure must NOT discard the model.
          try {
            await loadedModel.save('indexeddb://' + INDEXED_DB_MODEL_KEY);
          } catch (saveError) {
            console.warn("PordaAI: could not cache model in IndexedDB:", saveError);
          }
        }

        this._pordaModel = {
          net: loadedModel,
          inputShape: loadedModel.inputs[0].shape
        };
      } catch (error) {
        if (!forceCpu && this._activeBackend === 'webgl') {
          console.warn("PordaAI: WebGL model init failed, retrying on CPU:", error);
          this._modelLoadingPromise = null;
          return this.initModel(true);
        }
        console.error(
          `PordaAI: could not load the detection model from "${MODEL_URL}". ` +
          "Check assets/porda_model/modelsub/ (see assets/porda_model/README.md).",
          error
        );
      } finally {
        if (this._modelLoadingPromise === loadTask) {
          this._modelLoadingPromise = null;
        }
      }
    });

    this._modelLoadingPromise = loadTask;
    return loadTask;
  };

  // Sleep function to introduce a delay
  sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  preprocess = (source, modelWidth, modelHeight, explicitRatio = null) => {
    let xRatio, yRatio; // ratios for boxes

    const input = tf.tidy(() => {
      const img = tf.browser.fromPixels(source);

      // padding image to square => [n, m] to [n, n], n > m
      const [h, w] = img.shape.slice(0, 2); // get source width and height
      const maxSize = Math.max(w, h); // get max size
      const imgPadded = img.pad([
        [0, maxSize - h], // padding y [bottom only]
        [0, maxSize - w], // padding x [right only]
        [0, 0],
      ]);

      const ratioValue = explicitRatio ?? source?.dataset?.ratio;
      if (ratioValue) {
        xRatio = parseFloat(ratioValue);
        yRatio = parseFloat(ratioValue);
      } else {
        xRatio = maxSize / 320; // as the detection on image will be maximum 320*320
        yRatio = maxSize / 320;
      }

      return tf.image
        .resizeBilinear(imgPadded, [modelWidth, modelHeight]) // resize frame
        .div(255.0) // normalize
        .expandDims(0); // add batch
    });

    return [input, xRatio, yRatio];
  };

  detect2 = async (source, isImg, callback = () => { }) => {
    return new Promise(async (resolve, reject) => {
      await this.sleep(10);

      //console.time("detect");
      // const [modelWidth, modelHeight] = this._pordaModel.inputShape.slice(1, 3);
      // //console.log("model , h ", modelWidth, modelHeight);
      const modelWidth = 320;
      const modelHeight = 320;

      tf.engine().startScope();
      const [input, xRatio, yRatio] = this.preprocess(source, modelWidth, modelHeight);



      const res = this._pordaModel.net.execute(input);
      const transRes = res.transpose([0, 2, 1]);
      const boxes = tf.tidy(() => {
        const w = transRes.slice([0, 0, 2], [-1, -1, 1]);
        const h = transRes.slice([0, 0, 3], [-1, -1, 1]);
        const x1 = tf.sub(transRes.slice([0, 0, 0], [-1, -1, 1]), tf.div(w, 2));
        const y1 = tf.sub(transRes.slice([0, 0, 1], [-1, -1, 1]), tf.div(h, 2));
        return tf
          .concat([y1, x1, tf.add(y1, h), tf.add(x1, w)], 2)
          .squeeze();
      });

      const [scores, classes] = tf.tidy(() => {
        const rawScores = transRes.slice([0, 0, 4], [-1, -1, 2]).squeeze(0);
        return [rawScores.max(1), rawScores.argMax(1)];
      });

      const nms = await tf.image.nonMaxSuppressionAsync(boxes, scores, 500, 0.45, 0.2);

      const boxes_data = boxes.gather(nms, 0).dataSync();
      const scores_data = scores.gather(nms, 0).dataSync();
      const classes_data = classes.gather(nms, 0).dataSync();
      let returnValues;
      returnValues = [boxes_data, scores_data, classes_data, [xRatio, yRatio]];


      tf.dispose([res, transRes, boxes, scores, classes, nms]);
      callback();

      tf.engine().endScope();


      //console.log("porda detector ", returnValues);

      //console.timeEnd("detect");

      resolve(returnValues);
    });

  };

  _runInference = async (source, modelWidth, modelHeight, explicitRatio = null) => {
    tf.engine().startScope();
    try {
      const [input, xRatio, yRatio] = this.preprocess(source, modelWidth, modelHeight, explicitRatio);

      const res = this._pordaModel.net.execute(input);
      const transRes = res.transpose([0, 2, 1]);
      const boxes = tf.tidy(() => {
        const w = transRes.slice([0, 0, 2], [-1, -1, 1]);
        const h = transRes.slice([0, 0, 3], [-1, -1, 1]);
        const x1 = tf.sub(transRes.slice([0, 0, 0], [-1, -1, 1]), tf.div(w, 2));
        const y1 = tf.sub(transRes.slice([0, 0, 1], [-1, -1, 1]), tf.div(h, 2));
        return tf
          .concat([y1, x1, tf.add(y1, h), tf.add(x1, w)], 2)
          .squeeze();
      });

      const [scores, classes] = tf.tidy(() => {
        const rawScores = transRes.slice([0, 0, 4], [-1, -1, 2]).squeeze(0);
        return [rawScores.max(1), rawScores.argMax(1)];
      });

      const nms = await tf.image.nonMaxSuppressionAsync(boxes, scores, 500, 0.45, 0.2);

      const boxes_data = boxes.gather(nms, 0).dataSync();
      const scores_data = scores.gather(nms, 0).dataSync();
      const classes_data = classes.gather(nms, 0).dataSync();

      tf.dispose([res, transRes, boxes, scores, classes, nms]);
      return [boxes_data, scores_data, classes_data, [xRatio, yRatio]];
    } finally {
      tf.engine().endScope();
    }
  };

  detect = async (source, isImg, callback = () => { }, explicitRatio = null) => {
    const run = async () => {
      await this.sleep(5);

      if (!this._pordaModel?.net) {
        await this.initModel();
      }
      if (!this._pordaModel?.net) {
        throw new Error("Detection model is not loaded");
      }

      const modelWidth = 320;
      const modelHeight = 320;

      let returnValues;
      try {
        returnValues = await this._runInference(source, modelWidth, modelHeight, explicitRatio);
      } catch (error) {
        // On Android, the OS can reclaim the background WebGL context under memory pressure.
        // Fall back to CPU and retry once.
        if (this._activeBackend === 'webgl') {
          console.warn("PordaAI: WebGL inference failed, falling back to CPU:", error);
          const recovered = await this._fallbackToCpu();
          if (recovered) {
            returnValues = await this._runInference(source, modelWidth, modelHeight, explicitRatio);
          } else {
            throw error;
          }
        } else {
          throw error;
        }
      }

      callback();
      return returnValues;
    };

    // Keep the queue alive even if one detection rejects.
    const next = this.detectPromise.then(run, run);
    this.detectPromise = next.catch(() => {});
    return next;
  };


};
