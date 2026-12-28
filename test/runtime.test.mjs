import test from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeClient } from '../src/bridge/client.js';
import { createEnvelope } from '../src/bridge/protocol.js';
import { createApps } from '../src/index.js';
import { installNativeApps, uninstallNativeApps } from '../src/native/runtime.js';

const execute = 'apps.android';

function host(bridge, capabilities = [execute], send) {
	const transport = {
		protocolVersion: 1,
		capabilities,
		send: send || (request => bridge.receive({ ...request, response: true, android: {} }))
	};
	bridge.setNativeTransport(transport);
	return transport;
}

function setup(capabilities = [execute], send) {
	const bridge = createBridgeClient({ globalObject: {} });
	const apps = createApps({ globalObject: {}, bridge });
	host(bridge, capabilities, send);
	return { apps, bridge };
}

test('request construction preserves metadata and requires a canonical platform payload', () => {
	const envelope = createEnvelope({ execute, android: {}, clientId: 'client', frameId: 'frame' });
	assert.equal(envelope.execute, execute);
	assert.equal(envelope.clientId, 'client');
	assert.equal(envelope.frameId, 'frame');
	assert.equal(typeof envelope.uuid, 'string');
	assert.throws(() => createEnvelope({ execute: 'device.contacts.select', device: {} }), TypeError);
	assert.throws(() => createEnvelope({ execute, device: {} }), TypeError);
	assert.throws(() => createEnvelope({ execute, android: {}, clientId: 1 }), TypeError);
	assert.throws(() => createEnvelope({ execute, android: {}, frameId: false }), TypeError);
	assert.doesNotThrow(() => createEnvelope({ execute: 'apps.ios', ios: {} }));
	assert.doesNotThrow(() => createEnvelope({ execute: 'apps.windows', windows: {} }));
});

test('valid platform response can arrive synchronously and preserves routing metadata', async () => {
	const { apps } = setup();
	const result = await apps.execute({ execute, android: {}, uuid: 'valid', clientId: 'c', frameId: 'f' });
	assert.equal(result.uuid, 'valid');
	assert.equal(result.clientId, 'c');
	assert.equal(result.frameId, 'f');
	assert.equal(result.response, true);
	apps.dispose();
});

test('wrong executes, frames, malformed responses, and late responses are rejected', async () => {
	const { apps, bridge } = setup([execute], () => {});
	const request = { execute, uuid: 'reply', frameId: 'frame', android: {} };
	const result = apps.execute(request);
	for (const envelope of [
		request,
		{ ...request, response: true, execute: 'apps.ios', ios: {} },
		{ ...request, response: true, frameId: 'other', android: {} },
		{ ...request, response: true, android: undefined },
		'not JSON'
	]) assert.equal(bridge.receive(envelope), false);
	assert.equal(bridge.receive(JSON.stringify({ ...request, response: true, android: {} })), true);
	await result;
	assert.equal(bridge.receive({ ...request, response: true, android: {} }), false);
	apps.dispose();
});

test('concurrent requests remain correlated when responses arrive out of order', async () => {
	const sent = [];
	const { apps, bridge } = setup([execute], request => sent.push(request));
	const first = apps.execute({ execute, android: { call: 1 }, uuid: 'first', frameId: 'a' });
	const second = apps.execute({ execute, android: { call: 2 }, uuid: 'second', frameId: 'b' });
	assert.equal(sent.length, 2);
	bridge.receive({ ...sent[1], response: true, android: { result: 2 } });
	bridge.receive({ ...sent[0], response: true, android: { result: 1 } });
	assert.equal((await first).android.result, 1);
	assert.equal((await second).android.result, 2);
	apps.dispose();
});

test('a duplicate uuid cannot replace an in-flight request', async () => {
	const { apps, bridge } = setup([execute], () => {});
	const first = apps.execute({ execute, android: {}, uuid: 'duplicate' });
	await assert.rejects(apps.execute({ execute, android: {}, uuid: 'duplicate' }), { deviceCode: 'DUPLICATE_REQUEST' });
	bridge.receive({ execute, uuid: 'duplicate', response: true, android: {} });
	await first;
	apps.dispose();
});

for (const asyncSend of [false, true]) test(`send failure clears pending request, async=${asyncSend}`, async () => {
	const { apps, bridge } = setup([execute], () => {
		if (asyncSend) return Promise.reject(new Error('offline'));
		throw new Error('offline');
	});
	await assert.rejects(apps.execute({ execute, android: {}, uuid: 'reusable' }), /offline/);
	host(bridge);
	await apps.execute({ execute, android: {}, uuid: 'reusable' });
	apps.dispose();
});

test('abort and disconnect settle pending requests and notify native cancellation', async () => {
	const { apps, bridge } = setup([execute], () => {});
	const transport = bridge.setNativeTransport;
	let cancelled = 0;
	const current = {
		protocolVersion: 1,
		capabilities: [execute],
		send() {},
		cancel() { cancelled++; }
	};
	transport(current);
	const controller = new AbortController();
	const aborted = apps.execute({ execute, android: {} }, { signal: controller.signal, timeout: 0 });
	controller.abort();
	await assert.rejects(aborted, { name: 'AbortError' });
	const disconnected = apps.execute({ execute, android: {} }, { timeout: 0 });
	apps.disconnect();
	await assert.rejects(disconnected, { name: 'AbortError' });
	assert.equal(cancelled, 2);
	apps.dispose();
});

test('timeout and transport replacement reject pending requests and clean up', async () => {
	const { apps } = setup([execute], () => {});
	await assert.rejects(apps.execute({ execute, android: {} }, { timeout: 5 }), { name: 'TimeoutError' });
	const pending = apps.execute({ execute, android: {} }, { timeout: 0 });
	apps.setNativeTransport({ protocolVersion: 1, capabilities: [execute], send() {} });
	await assert.rejects(pending, { name: 'AbortError' });
	apps.dispose();
});

test('capabilities require protocol agreement and synchronous affirmative support', () => {
	const globalObject = { CoCreateAppsBridge: { protocolVersion: 1, postMessage() {}, capabilities: [execute] } };
	const bridge = createBridgeClient({ globalObject });
	assert.equal(bridge.isSupported(execute), true);
	globalObject.CoCreateAppsBridge.protocolVersion = 2;
	assert.equal(bridge.isSupported(execute), false);
	assert.throws(() => bridge.setNativeTransport({ send() {} }), /protocolVersion/);
	bridge.setNativeTransport({ protocolVersion: 1, send() {}, supports: () => Promise.resolve(true) });
	assert.equal(bridge.isSupported(execute), false);
	bridge.dispose();
});

test('unsupported platform requests reject before dispatch', async () => {
	let calls = 0;
	const { apps } = setup([execute], () => { calls++; });
	await assert.rejects(apps.execute({ execute: 'apps.ios', ios: {} }), { name: 'NotSupportedError' });
	assert.equal(calls, 0);
	apps.dispose();
});

test('native error envelopes preserve public exception types and transport codes', async () => {
	const { apps, bridge } = setup([execute], request => bridge.receive({
		...request,
		response: true,
		error: { name: 'NotSupportedError', message: 'missing', code: 'UNSUPPORTED_CAPABILITY' }
	}));
	await assert.rejects(apps.execute({ execute, android: {} }), error =>
		error instanceof DOMException && error.name === 'NotSupportedError' &&
		typeof error.code === 'number' && error.deviceCode === 'UNSUPPORTED_CAPABILITY');
	host(bridge, [execute], request => bridge.receive({
		...request, response: true, error: { name: 'TypeError', message: 'invalid' }
	}));
	await assert.rejects(apps.execute({ execute, android: {} }), TypeError);
	apps.dispose();
});

test('postMessage transport encodes JSON and decodes platform responses', async () => {
	const globalObject = {};
	const bridge = createBridgeClient({ globalObject });
	globalObject.CoCreateAppsBridge = {
		protocolVersion: 1,
		capabilities: [execute],
		postMessage(raw) {
			assert.equal(typeof raw, 'string');
			bridge.receive(JSON.stringify({ ...JSON.parse(raw), response: true, android: { ok: true } }));
		}
	};
	assert.equal((await bridge.send({ execute, android: {} })).android.ok, true);
	bridge.dispose();
});

test('asynchronous support checks cannot claim support or leak rejections', async () => {
	const bridge = createBridgeClient({ globalObject: {} });
	bridge.setNativeTransport({ protocolVersion: 1, send() {}, supports: () => Promise.reject(new Error('async check')) });
	assert.equal(bridge.isSupported(execute), false);
	await new Promise(resolve => setImmediate(resolve));
	bridge.dispose();
});

test('invalid AbortSignals are rejected without leaving a pending uuid', async () => {
	const { apps } = setup();
	await assert.rejects(apps.execute({ execute, android: {}, uuid: 'signal' }, { signal: {} }), TypeError);
	await apps.execute({ execute, android: {}, uuid: 'signal' });
	apps.dispose();
});

test('pagehide disconnects pending requests and uninstall removes runtime listeners', async () => {
	const listeners = new Map();
	const navigator = { marker: 'unchanged' };
	const target = {
		top: null,
		navigator,
		addEventListener(name, listener) { listeners.set(name, listener); },
		removeEventListener(name) { listeners.delete(name); }
	};
	target.top = target;
	const apps = createApps({ globalObject: target });
	assert.equal(installNativeApps({ target, apps }), apps);
	assert.equal(installNativeApps({ target, apps }), apps);
	let sent;
	let closed = false;
	const port = {
		onmessage: null,
		postMessage(message) { sent = JSON.parse(message); },
		close() { closed = true; }
	};
	listeners.get('message')({
		isTrusted: true,
		source: null,
		origin: '',
		data: JSON.stringify({ protocolVersion: 1, capabilities: [execute] }),
		ports: [port]
	});
	const pending = apps.execute({ execute, android: {} }, { timeout: 0 });
	assert.equal(typeof sent.uuid, 'string');
	listeners.get('pagehide')();
	await assert.rejects(pending, { name: 'AbortError' });
	assert.equal(closed, true);
	assert.equal(uninstallNativeApps(target), true);
	assert.equal(uninstallNativeApps(target), false);
	assert.equal(listeners.size, 0);
	assert.equal(navigator.marker, 'unchanged');
	apps.dispose();
});

test('native entry imports in Node without modifying navigator or installing listeners', async () => {
	const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
	const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
	const entry = await import('../src/native/index.js');
	assert.equal(globalThis.window, undefined);
	assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'navigator'), navigatorDescriptor);
	assert.deepEqual(Object.getOwnPropertyDescriptor(globalThis, 'window'), windowDescriptor);
	assert.equal(typeof entry.installNativeApps, 'function');
	assert.equal(typeof entry.uninstallNativeApps, 'function');
});
