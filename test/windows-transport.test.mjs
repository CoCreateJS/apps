import test from 'node:test';
import assert from 'node:assert/strict';
import { createApps } from '../src/index.js';
import { installNativeTransport } from '../src/native/transport.js';

function setup({ topLevel = true } = {}) {
 const messages = [];
 const listeners = new Set();
 const targetListeners = new Map();
 const webview = {
  addEventListener(name, listener) { if (name === 'message') listeners.add(listener); },
  removeEventListener(name, listener) { if (name === 'message') listeners.delete(listener); },
  postMessage(data) { messages.push(data); },
  emit(data, isTrusted = true) { for (const listener of [...listeners]) listener({ data, isTrusted }); },
  listenerCount() { return listeners.size; }
 };
 const target = {
  chrome: { webview },
  addEventListener(name, listener) { targetListeners.set(name, listener); },
  removeEventListener(name) { targetListeners.delete(name); }
 };
 target.top = topLevel ? target : {};
 const apps = createApps({ globalObject: target });
 const remove = installNativeTransport({ target, apps });
 return { apps, messages, remove, target, webview, targetListeners };
}

function challenge(webview, challengeId) {
 webview.emit({ type: 'cocreate:challenge', challengeId });
}

function connect(webview, connectionId, capabilities = ['apps.windows']) {
 webview.emit({ protocolVersion: 1, capabilities, connectionId });
}

function response(request, result) {
 return JSON.stringify({ ...request, response: true, windows: result });
}

test('Windows readiness echoes only a host challenge and handshake remains internal', async () => {
 const { apps, messages, webview, remove } = setup();
 assert.deepEqual(JSON.parse(messages[0]), { type: 'cocreate:connect' });
 assert.equal(apps.isSupported('apps.windows'), false);
 challenge(webview, '');
 assert.equal(messages.length, 1);
 challenge(webview, 'challenge-1');
 assert.deepEqual(JSON.parse(messages[1]), { type: 'cocreate:ready', challengeId: 'challenge-1' });
 webview.emit({ type: 'cocreate:ready', challengeId: 'older-document' });
 assert.equal(apps.isSupported('apps.windows'), false);
 connect(webview, 'document-1');
 assert.equal(apps.isSupported('apps.windows'), true);
 const pending = apps.execute({ execute: 'apps.windows', windows: {} }, { timeout: 0 });
 const outgoing = JSON.parse(messages.at(-1));
 assert.equal(outgoing.connectionId, 'document-1');
 const request = JSON.parse(outgoing.message);
 assert.equal(Object.hasOwn(request, 'connectionId'), false);
 webview.emit(JSON.stringify({ connectionId: 'stale-document', message: response(request, { value: 7 }) }));
 let settled = false; pending.then(() => { settled = true; }, () => { settled = true; });
 await Promise.resolve();
 assert.equal(settled, false);
 webview.emit(JSON.stringify({ connectionId: 'document-1', message: response(request, { value: 7 }) }));
 assert.equal((await pending).windows.value, 7);
 remove();
});

test('malformed, unauthorized and duplicate handshakes cannot replace a live connection', async () => {
 const { apps, messages, webview, remove } = setup();
 challenge(webview, 'challenge-2');
 webview.emit({ protocolVersion: 2, capabilities: ['apps.windows'], connectionId: 'wrong-version' });
 webview.emit({ protocolVersion: 1, capabilities: 'apps.windows', connectionId: 'wrong-shape' });
 webview.emit({ protocolVersion: 1, capabilities: ['apps.windows', 'apps.android'], connectionId: 'mixed-platforms' });
 webview.emit({ protocolVersion: 1, capabilities: ['apps.windows'], connectionId: '' });
 connect(webview, 'document-2', ['apps.android']);
 assert.equal(apps.isSupported('apps.windows'), false);
 connect(webview, 'document-2');
 const pending = apps.execute({ execute: 'apps.windows', windows: {} }, { timeout: 0 });
 const count = messages.length;
 connect(webview, 'document-2');
 assert.equal(messages.length, count);
 webview.emit({ protocolVersion: 1, capabilities: ['apps.windows'], connectionId: '' });
 assert.equal(apps.isSupported('apps.windows'), true);
 const request = JSON.parse(JSON.parse(messages.at(-1)).message);
 webview.emit(JSON.stringify({ connectionId: 'document-2', message: response(request, { ok: true }) }));
 assert.equal((await pending).windows.ok, true);
 remove();
});

test('navigation, replacement and repeated cleanup settle requests and reject stale messages', async () => {
 const { apps, messages, targetListeners, webview, remove } = setup();
 challenge(webview, 'challenge-a'); connect(webview, 'document-a');
 const first = apps.execute({ execute: 'apps.windows', windows: {} }, { timeout: 0 });
 const firstRequest = JSON.parse(JSON.parse(messages.at(-1)).message);
 connect(webview, 'document-b');
 await assert.rejects(first, { name: 'AbortError' });
 const replacement = apps.execute({ execute: 'apps.windows', windows: {} }, { timeout: 0 });
 const secondEnvelope = JSON.parse(messages.at(-1));
 assert.equal(secondEnvelope.connectionId, 'document-b');
 const secondRequest = JSON.parse(secondEnvelope.message);
 webview.emit(JSON.stringify({ connectionId: 'document-a', message: response(firstRequest, { stale: true }) }));
 webview.emit(JSON.stringify({ connectionId: 'document-b', message: response(secondRequest, { current: true }) }));
 assert.equal((await replacement).windows.current, true);
 const pending = apps.execute({ execute: 'apps.windows', windows: {} }, { timeout: 0 });
 targetListeners.get('pagehide')();
 await assert.rejects(pending, { name: 'AbortError' });
 assert.equal(apps.isSupported('apps.windows'), false);
 assert.deepEqual(JSON.parse(messages.at(-1)), { connectionId: 'document-b', close: true });
 const cancel = JSON.parse(messages.at(-2));
 assert.equal(cancel.connectionId, 'document-b');
 const cancelledRequest = JSON.parse(cancel.message);
 assert.equal(typeof cancelledRequest.uuid, 'string');
 assert.equal(cancelledRequest.cancel, true);
 remove(); remove();
 assert.equal(targetListeners.size, 0);
 assert.equal(webview.listenerCount(), 0);
});

test('Android MessagePort handshakes and responses remain platform-independent', async () => {
 const targetListeners = new Map();
 const apps = createApps({ globalObject: {} });
 installNativeTransport({ target: {
  addEventListener(name, listener) { targetListeners.set(name, listener); },
  removeEventListener(name) { targetListeners.delete(name); }
 }, apps });
 let response;
 const port = {
  onmessage: null,
  postMessage(message) { response = JSON.parse(message); },
  close() {}
 };
 targetListeners.get('message')({ isTrusted: true, source: null, origin: '', data: JSON.stringify({
  protocolVersion: 1, capabilities: ['apps.android']
 }), ports: [port] });
 assert.equal(apps.isSupported('apps.android'), true);
 const pending = apps.execute({ execute: 'apps.android', android: {} }, { timeout: 0 });
 port.onmessage({ data: JSON.stringify({ ...response, response: true, android: { ok: true } }) });
 assert.equal((await pending).android.ok, true);
});

test('subframes cannot establish the Windows transport', () => {
 const { apps, webview, remove } = setup({ topLevel: false });
 challenge(webview, 'subframe-challenge');
 connect(webview, 'subframe-document');
 assert.equal(apps.isSupported('apps.windows'), false);
 assert.equal(webview.listenerCount(), 1);
 remove();
});
