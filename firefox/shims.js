/*
 * Firefox shims for the Porda AI extension.
 *
 * Loaded by firefox/background.js BEFORE src/background.js (ES module
 * evaluation order guarantees this), so the author's unmodified code finds
 * the APIs it expects:
 *
 *  1. chrome.offscreen.createDocument()
 *     Firefox has no offscreen API, but its MV3 background event page has a
 *     full DOM, so the offscreen module (canvas / Image / TensorFlow.js) can
 *     simply run in the background. createDocument() therefore imports
 *     scripts/offscreen/offscreen.js into this context, exactly once.
 *
 *  2. chrome.runtime.getContexts()
 *     Chrome 116+ uses this to detect an existing offscreen document. The
 *     original code feature-detects it and otherwise falls back to
 *     clients.matchAll() (a service-worker API that event pages don't have).
 *     Firefox has a native getContexts, but it rejects the OFFSCREEN_DOCUMENT
 *     context type, so this shim always answers that query itself.
 *
 *  3. chrome.runtime.sendMessage() loopback
 *     In Chrome the offscreen document and the service worker are separate
 *     contexts and talk with runtime.sendMessage(). Firefox runs both in the
 *     same context, and runtime messages are never delivered back to the
 *     context that sent them. Outgoing messages are therefore dispatched to
 *     listeners registered in this context first, and only passed through to
 *     the real sendMessage() when nobody here handled them (e.g. a message
 *     intended for the popup).
 *
 * If the upstream author changes how these pieces work, re-check this file
 * after updating - see firefox/README.md.
 */

if (typeof chrome === "undefined") {
  throw new Error("shims.js must run inside an extension context");
}
if (typeof chrome.offscreen !== "undefined") {
  throw new Error("shims.js is Firefox-only: chrome.offscreen already exists");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Define object[key], falling back to defineProperty, and report success. */
function replaceProperty(object, key, value) {
  try {
    object[key] = value;
    if (object[key] === value) return true;
  } catch (_) {
    // Accessor without setter (or frozen): try defineProperty below.
  }
  try {
    Object.defineProperty(object, key, {
      value,
      writable: true,
      configurable: true,
      enumerable: true,
    });
    return object[key] === value;
  } catch (err) {
    console.error(`PordaAI(fx): cannot install shim "${key}"`, err);
    return false;
  }
}

// ---------------------------------------------------------------------------
// 1. chrome.offscreen
// ---------------------------------------------------------------------------

let offscreenModulePromise = null;
let offscreenReady = false;

/** Import the offscreen (AI) bundle into this context exactly once. */
function ensureOffscreenModule() {
  if (!offscreenModulePromise) {
    offscreenModulePromise = import(
      chrome.runtime.getURL("scripts/offscreen/offscreen.js")
    )
      .then(() => {
        offscreenReady = true;
      })
      .catch((err) => {
        offscreenModulePromise = null; // allow a retry on the next call
        throw err;
      });
  }
  return offscreenModulePromise;
}

replaceProperty(chrome, "offscreen", {
  createDocument: async (details) => {
    console.log(
      "PordaAI(fx): running the offscreen document in the background event page",
      details && details.url ? `(${details.url})` : ""
    );
    await ensureOffscreenModule();
  },
  // Not used upstream, but cheap to provide for completeness.
  closeDocument: async () => {},
});

// ---------------------------------------------------------------------------
// 2. chrome.runtime.getContexts / clients
// ---------------------------------------------------------------------------

// Always install: Firefox ships a native runtime.getContexts, but it rejects
// the "OFFSCREEN_DOCUMENT" context type (Firefox has no offscreen documents),
// which makes src/background.js's feature-detection call throw a Type error
// and abort offscreen setup. Our shim answers the only query the upstream
// code makes - "is an offscreen document open?" - without touching the
// native API's enum validation.
replaceProperty(chrome.runtime, "getContexts", async (query) => {
  const wantsOffscreen =
    !query ||
    !query.contextTypes ||
    query.contextTypes.includes("OFFSCREEN_DOCUMENT");
  if (offscreenReady && wantsOffscreen) {
    return [
      {
        contextType: "OFFSCREEN_DOCUMENT",
        documentUrl: chrome.runtime.getURL("src/offscreen.html"),
      },
    ];
  }
  return [];
});

if (typeof globalThis.clients === "undefined") {
  // Fallback used by src/background.js on Chrome < 116; harmless here, and
  // it keeps that code path from throwing if the getContexts shim is ever
  // unavailable.
  try {
    globalThis.clients = {
      matchAll: async () =>
        offscreenReady
          ? [{ url: chrome.runtime.getURL("src/offscreen.html") }]
          : [],
    };
  } catch (err) {
    console.error("PordaAI(fx): cannot install clients shim", err);
  }
}

// ---------------------------------------------------------------------------
// 3. chrome.runtime.sendMessage() loopback
// ---------------------------------------------------------------------------

const LOCAL_RESPONSE_TIMEOUT_MS = 1000;
const localMessageListeners = [];
const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
const originalAddListener =
  chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);

const loopbackSender = Object.freeze({
  id: chrome.runtime.id,
  url: chrome.runtime.getURL("firefox/background.js"),
  origin: chrome.runtime.getURL(""),
  // No `tab`: these messages are generated inside the extension itself.
});

replaceProperty(chrome.runtime.onMessage, "addListener", (listener, ...rest) => {
  localMessageListeners.push(listener);
  return originalAddListener(listener, ...rest);
});

/**
 * Deliver a message to listeners registered in this context, the way
 * runtime.sendMessage would if the sender were a different context.
 * Resolves with the first defined response, or undefined if nobody handled
 * it within LOCAL_RESPONSE_TIMEOUT_MS.
 */
function dispatchLocally(message, sender) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const sendResponse = (response) => {
      // `undefined` never actually reaches a caller over the real messaging
      // channel either, so treat it as "no response yet".
      if (response !== undefined) finish(response);
    };

    let keepAlive = false;
    for (const listener of localMessageListeners) {
      let result;
      try {
        result = listener(message, sender, sendResponse);
      } catch (err) {
        console.error("PordaAI(fx): local onMessage listener threw", err);
        continue;
      }
      if (result === true) {
        keepAlive = true; // listener may respond later via sendResponse
      } else if (result && typeof result.then === "function") {
        keepAlive = true;
        result.then(sendResponse, (err) =>
          console.error("PordaAI(fx): async onMessage listener failed", err)
        );
      } else if (result !== undefined && result !== null) {
        sendResponse(result);
      }
    }

    if (!settled) {
      // Listeners that returned `true` may respond asynchronously (storage,
      // tabs.query, ...). If none does, give up quickly so the message can
      // be passed through to other contexts.
      setTimeout(() => finish(undefined), keepAlive ? LOCAL_RESPONSE_TIMEOUT_MS : 0);
    }
  });
}

replaceProperty(chrome.runtime, "sendMessage", function sendMessage(
  message,
  optionsOrCallback,
  maybeCallback
) {
  const callback =
    typeof optionsOrCallback === "function"
      ? optionsOrCallback
      : typeof maybeCallback === "function"
        ? maybeCallback
        : undefined;

  const passthrough = () => {
    if (typeof optionsOrCallback === "function") {
      return originalSendMessage(message, optionsOrCallback);
    }
    if (typeof maybeCallback === "function") {
      return originalSendMessage(message, optionsOrCallback, maybeCallback);
    }
    if (optionsOrCallback !== undefined) {
      return originalSendMessage(message, optionsOrCallback);
    }
    return originalSendMessage(message);
  };

  const handled = dispatchLocally(message, loopbackSender).then((response) => {
    if (response === undefined) {
      // Nobody in this context wanted it: forward unchanged (e.g. a message
      // meant for the popup or another extension page).
      return passthrough();
    }
    if (callback) callback(response);
    return response;
  });

  if (callback) {
    // Callback style returns undefined, like the original API. The original
    // callback has already been invoked (or the passthrough's own error
    // handling applies), so just make sure nothing goes unhandled here.
    handled.then(
      (value) => value,
      (err) => console.error("PordaAI(fx): sendMessage failed", err)
    );
    return undefined;
  }
  return handled;
});
