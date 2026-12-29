import test from 'node:test';
import assert from 'node:assert/strict';
import { createApps } from '../src/index.js';
import { installNativeTransport } from '../src/native/transport.js';

function setup() {
	const sent = [];
	const target = { top: null, webkit: { messageHandlers: { cocreateApps: {
		postMessage(message) { sent.push(message); }
	} } }, addEventListener() {}, removeEventListener() {} };
	target.top = target;
	const apps = createApps({ globalObject: target });
	const remove = installNativeTransport({ target, apps });
	return { apps, remove, sent, target };
}

function handshake(target, connectionId, capabilities = ['apps.ios']) {
	const challengeId = `challenge-${connectionId}`;
	target.__cocreateAppsReceive(JSON.stringify({ type: 'cocreate:challenge', challengeId }));
	target.__cocreateAppsReceive(JSON.stringify({
		type: 'cocreate:handshake', connectionId,
		message: JSON.stringify({ protocolVersion: 1, capabilities })
	}));
}

function wrappedResponse(target, connectionId, request, value) {
	target.__cocreateAppsReceive(JSON.stringify({ connectionId, message: JSON.stringify({
		...request, response: true, ios: value
	}) }));
}

test('iOS transport attaches through WK message handlers and preserves serialized request payloads', async () => {
	const { apps, remove, sent, target } = setup();
	assert.deepEqual(JSON.parse(sent[0]), { type: 'cocreate:connect' });
	assert.equal(apps.isSupported('apps.ios'), false);
	handshake(target, 'document-a');
	assert.deepEqual(JSON.parse(sent[1]), { type: 'cocreate:ready', challengeId: 'challenge-document-a' });
	assert.equal(apps.isSupported('apps.ios'), true);
	const ast = '{"$first":1,"$second":2}';
	const request = { execute: 'apps.ios', ios: JSON.parse(ast) };
	const pending = apps.execute(request, { timeout: 0 });
	const outer = JSON.parse(sent[2]);
	assert.equal(outer.connectionId, 'document-a');
	assert.equal(outer.message, JSON.stringify({ ...request, uuid: JSON.parse(outer.message).uuid }));
	assert.ok(outer.message.includes('"ios":{"$first":1,"$second":2}'));
	assert.deepEqual(JSON.parse(outer.message).ios, { $first: 1, $second: 2 });
	wrappedResponse(target, 'document-a', JSON.parse(outer.message), { result: 9 });
	assert.equal((await pending).ios.result, 9);
	remove();
	assert.equal(target.__cocreateAppsReceive, undefined);
});

test('stale iOS connection messages cannot resolve requests after replacement', async () => {
	const { apps, remove, sent, target } = setup();
	handshake(target, 'document-old');
	const pending = apps.execute({ execute: 'apps.ios', ios: {} }, { timeout: 0 });
	const oldRequest = JSON.parse(JSON.parse(sent.at(-1)).message);
	handshake(target, 'document-new');
	await assert.rejects(pending, { name: 'AbortError' });
	wrappedResponse(target, 'document-old', oldRequest, { stale: true });
	assert.equal(apps.isSupported('apps.ios'), true);
	assert.equal(JSON.parse(sent.at(-1)).close, true);
	remove();
});

test('empty capabilities keep iOS execution unavailable and malformed frames are ignored', () => {
	const { apps, remove, target } = setup();
	target.__cocreateAppsReceive('{malformed');
	target.__cocreateAppsReceive(JSON.stringify({ connectionId: 'unknown', message: '{}' }));
	handshake(target, 'no-dispatcher', []);
	assert.equal(apps.isSupported('apps.ios'), false);
	remove();
});
