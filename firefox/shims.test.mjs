/*
 * Unit test for firefox/shims.js, runnable without a browser:
 *
 *     node firefox/shims.test.mjs
 *
 * Mocks the chrome API surface the shims touch and verifies the sendMessage
 * loopback: local dispatch, async responses, callback style, passthrough
 * when nobody handles a message, and the "blanket return true" listener
 * quirk of the upstream offscreen module.
 */

import { strict as assert } from "node:assert";

// --- minimal chrome mock ----------------------------------------------------

const realListeners = [];
const passthroughCalls = [];

const chromeMock = {
  runtime: {
    id: "test-extension-id",
    getURL: (path) => `moz-extension://test-extension-id/${path.replace(/^\.\//, "")}`,
    onMessage: {
      addListener: (fn) => realListeners.push(fn),
      removeListener: () => {},
      hasListener: () => false,
    },
    sendMessage: (...args) => {
      passthroughCalls.push(args);
      return Promise.reject(new Error("receiving end does not exist"));
    },
    // getContexts intentionally absent - the shim must provide it.
  },
  // offscreen intentionally absent - Firefox-like.
};

globalThis.chrome = chromeMock;

// --- load the shims ---------------------------------------------------------

await import("./shims.js");

let passed = 0;
function ok(name) {
  passed++;
  console.log(`  ok ${passed} - ${name}`);
}

// 1. Shims installed.
assert.ok(chromeMock.offscreen, "chrome.offscreen shim installed");
assert.equal(typeof chromeMock.runtime.getContexts, "function", "getContexts shim installed");
assert.equal(typeof globalThis.clients.matchAll, "function", "clients shim installed");
assert.deepEqual(await chromeMock.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }), [], "getContexts: nothing yet");
ok("shims installed (offscreen, getContexts, clients)");

// 2. addListener is wrapped: listeners are registered for real AND tracked.
const before = realListeners.length;
chromeMock.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "ping") {
    sendResponse({ pong: true });
    return true;
  }
});
assert.equal(realListeners.length, before + 1, "listener reached the real onMessage");
ok("addListener wrapper forwards to the real event");

// 3. Promise style: local response, no passthrough.
{
  const resp = await chromeMock.runtime.sendMessage({ type: "ping" });
  assert.deepEqual(resp, { pong: true });
  assert.equal(passthroughCalls.length, 0, "no passthrough for a locally handled message");
  ok("promise style resolves with the local response");
}

// 4. Callback style.
{
  const resp = await new Promise((resolve) => {
    const ret = chromeMock.runtime.sendMessage({ type: "ping" }, (r) => resolve(r));
    assert.equal(ret, undefined, "callback style returns undefined");
  });
  assert.deepEqual(resp, { pong: true });
  ok("callback style receives the local response");
}

// 5. Unhandled message falls through to the real sendMessage.
{
  await chromeMock.runtime.sendMessage({ type: "nobody-handles-this" }).catch(() => {});
  assert.equal(passthroughCalls.length, 1, "unhandled message passed through");
  ok("unhandled message passed through to the real sendMessage");
}

// 6. Async listener (responds after a delay, returns true).
{
  chromeMock.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "slow") {
      setTimeout(() => sendResponse({ late: true }), 50);
      return true;
    }
  });
  const resp = await chromeMock.runtime.sendMessage({ type: "slow" });
  assert.deepEqual(resp, { late: true });
  assert.equal(passthroughCalls.length, 1, "still no extra passthrough");
  ok("async sendResponse (return true) is awaited");
}

// 7. Promise-returning listener (Firefox-style).
{
  chromeMock.runtime.onMessage.addListener(async (msg) => {
    if (msg.type === "async") return { ok: 1 };
  });
  const resp = await chromeMock.runtime.sendMessage({ type: "async" });
  assert.deepEqual(resp, { ok: 1 });
  ok("promise-returning listener");
}

// 8. The upstream offscreen module returns true for EVERY message without
//    responding to unknown ones; the loopback must time out and pass through
//    instead of hanging forever.
{
  chromeMock.runtime.onMessage.addListener(() => true); // blanket `return true`
  const started = Date.now();
  await chromeMock.runtime.sendMessage({ type: "still-unhandled" }).catch(() => {});
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 900, `waited for the keep-alive timeout (took ${elapsed}ms)`);
  assert.equal(passthroughCalls.length, 2, "blanket-true message eventually passed through");
  ok("blanket `return true` listener does not hang the message");
}

// 9. Listener that throws must not break dispatch.
{
  chromeMock.runtime.onMessage.addListener(() => {
    throw new Error("boom");
  });
  const resp = await chromeMock.runtime.sendMessage({ type: "ping" });
  assert.deepEqual(resp, { pong: true });
  ok("throwing listener is skipped");
}

// 10. Loopback sender shape.
{
  let seen = null;
  chromeMock.runtime.onMessage.addListener((msg, sender) => {
    if (msg.type === "whoami") seen = sender;
    return undefined;
  });
  // "whoami" is not responded to by anyone -> passthrough; but the listener
  // above still saw the local dispatch first.
  await chromeMock.runtime.sendMessage({ type: "whoami" }).catch(() => {});
  assert.ok(seen, "listener received the locally dispatched message");
  assert.equal(seen.id, "test-extension-id");
  assert.equal(seen.tab, undefined, "loopback sender has no tab");
  ok("loopback sender shape (id present, no tab)");
}

console.log(`\n${passed} shim tests passed.`);
