import test from "node:test";
import assert from "node:assert/strict";
import { createBridgeClient } from "../src/bridge/client.js";
import { createApps } from "../src/index.js";
import { selectContactAST } from "../src/browser/contacts/android.js";
import { installNativeApps, uninstallNativeApps } from "../src/native/runtime.js";

const execute = "apps.android";

function createRuntime({ contacts, userActivation = { isActive: true }, hasUserActivation = true } = {}) {
	const navigator = { marker: "untouched" };
	if (contacts !== undefined) Object.defineProperty(navigator, "contacts", {
		configurable: true, enumerable: false, writable: true, value: contacts
	});
	const originalContactsDescriptor = Object.getOwnPropertyDescriptor(navigator, "contacts");
	if (hasUserActivation) navigator.userActivation = userActivation;
	const listeners = new Map();
	const target = {
		navigator,
		addEventListener(name, listener) { listeners.set(name, listener); },
		removeEventListener(name, listener) {
			if (listeners.get(name) === listener) listeners.delete(name);
		}
	};
	const bridge = createBridgeClient({ globalObject: target });
	const apps = createApps({ globalObject: target, bridge });
	installNativeApps({ target, apps });
	const requests = [];
	function attach(send = request => { requests.push(request); }) {
		apps.setNativeTransport({ protocolVersion: 1, capabilities: [execute], send });
	}
	function respond(request, value) {
		return apps.receive({ execute: request.execute, uuid: request.uuid, response: true, ...value });
	}
	function close() {
		uninstallNativeApps(target);
		apps.dispose();
	}
	return { apps, bridge, close, listeners, navigator, originalContactsDescriptor, requests, respond, target, attach };
}

function createStubRuntime(executeNative) {
	const listeners = new Map();
	const target = {
		navigator: { userActivation: { isActive: true } },
		addEventListener(name, listener) { listeners.set(name, listener); },
		removeEventListener(name) { listeners.delete(name); }
	};
	const apps = {
		protocolVersion: 1,
		isSupported: capability => capability === execute,
		execute: executeNative,
		receive() {}, setNativeTransport() {}, disconnect() {}
	};
	installNativeApps({ target, apps });
	return { apps, listeners, target, close() { uninstallNativeApps(target); } };
}

test("native Contacts returns a valid array unchanged", async () => {
	const env = createRuntime();
	env.attach();
	const contacts = [{ name: ["Ada"] }];
	const pending = env.navigator.contacts.select(["name"]);
	assert.equal(env.requests.length, 1);
	env.respond(env.requests[0], { android: contacts });
	assert.equal(await pending, contacts);
	env.close();
});

test("empty native Contacts array represents cancellation", async () => {
	const env = createRuntime();
	env.attach();
	const pending = env.navigator.contacts.select(["name"]);
	env.respond(env.requests[0], { android: [] });
	assert.deepEqual(await pending, []);
	env.close();
});

test("object, null, and primitive native Contacts results reject with DataError", async () => {
	const env = createRuntime();
	let value;
	env.attach(request => {
		env.requests.push(request);
		env.respond(request, { android: value });
	});
	for (value of [{ contacts: [] }, null, false, 7, "contact"]) {
		await assert.rejects(env.navigator.contacts.select(["name"]), { name: "DataError" });
	}
	assert.equal(env.requests.length, 5);
	env.close();
});

test("missing and undefined native Contacts results reject with DataError", async () => {
	for (const response of [{}, { android: undefined }, undefined, null]) {
		const env = createStubRuntime(() => response);
		await assert.rejects(env.target.navigator.contacts.select(["name"]), { name: "DataError" });
		env.close();
	}
});

test("native Contacts errors propagate without browser retry", async () => {
	let browserCalls = 0;
	const originalContacts = { async select() { browserCalls++; return []; } };
	const env = createRuntime({ contacts: originalContacts });
	env.attach(request => env.respond(request, {
		error: { name: "NotAllowedError", message: "denied", code: "PICKER_DENIED" }
	}));
	await assert.rejects(env.navigator.contacts.select(["name"]), error =>
		error.name === "NotAllowedError" && error.message === "denied" && error.deviceCode === "PICKER_DENIED");
	assert.equal(browserCalls, 0);
	env.close();
});

test("active selection dispatches the canonical Android AST with timeout disabled", async () => {
	const env = createRuntime();
	env.bridge.configure({ timeout: 1 });
	env.attach();
	let settled = false;
	const pending = env.navigator.contacts.select(["name"]).then(value => { settled = true; return value; });
	await new Promise(resolve => setTimeout(resolve, 15));
	assert.equal(settled, false);
	assert.equal(env.requests.length, 1);
	assert.equal(env.requests[0].execute, execute);
	assert.deepEqual(env.requests[0].android, selectContactAST());
	env.respond(env.requests[0], { android: [] });
	assert.deepEqual(await pending, []);
	env.close();
});

test("inactive user activation rejects before native dispatch", async () => {
	const env = createRuntime({ userActivation: { isActive: false } });
	env.attach();
	await assert.rejects(env.navigator.contacts.select(["name"]), { name: "SecurityError" });
	assert.equal(env.requests.length, 0);
	env.close();
});

test("unavailable UserActivation API fails closed before native dispatch", async () => {
	const env = createRuntime({ hasUserActivation: false });
	env.attach();
	await assert.rejects(env.navigator.contacts.select(["name"]), { name: "SecurityError" });
	assert.equal(env.requests.length, 0);
	env.close();
});

test("activation error takes precedence over invalid properties", async () => {
	const env = createRuntime({ userActivation: { isActive: false } });
	env.attach();
	await assert.rejects(env.navigator.contacts.select([]), { name: "SecurityError" });
	assert.equal(env.requests.length, 0);
	env.close();
});

test("overlapping selection rejects and the first selection can finish", async () => {
	const env = createRuntime();
	env.attach();
	const first = env.navigator.contacts.select(["name"]);
	await assert.rejects(env.navigator.contacts.select(["name"]), { name: "InvalidStateError" });
	assert.equal(env.requests.length, 1);
	env.respond(env.requests[0], { android: [] });
	assert.deepEqual(await first, []);
	env.close();
});

test("active-picker error takes precedence over invalid properties", async () => {
	const env = createRuntime();
	env.attach();
	const first = env.navigator.contacts.select(["name"]);
	await assert.rejects(env.navigator.contacts.select([]), { name: "InvalidStateError" });
	env.respond(env.requests[0], { android: [] });
	await first;
	env.close();
});

test("selection guard resets after success", async () => {
	const env = createRuntime();
	env.attach();
	const first = env.navigator.contacts.select(["name"]);
	env.respond(env.requests[0], { android: [] });
	await first;
	const second = env.navigator.contacts.select(["name"]);
	assert.equal(env.requests.length, 2);
	env.respond(env.requests[1], { android: [] });
	await second;
	env.close();
});

test("selection guard resets after a native error", async () => {
	const env = createRuntime();
	env.attach(request => {
		env.requests.push(request);
		if (env.requests.length === 1) env.respond(request, { error: { name: "AbortError", message: "cancelled" } });
	});
	await assert.rejects(env.navigator.contacts.select(["name"]), { name: "AbortError" });
	const second = env.navigator.contacts.select(["name"]);
	assert.equal(env.requests.length, 2);
	env.respond(env.requests[1], { android: [] });
	await second;
	env.close();
});

test("selection guard resets after malformed response", async () => {
	const env = createRuntime();
	env.attach(request => {
		env.requests.push(request);
		env.respond(request, { android: env.requests.length === 1 ? {} : [] });
	});
	await assert.rejects(env.navigator.contacts.select(["name"]), { name: "DataError" });
	assert.deepEqual(await env.navigator.contacts.select(["name"]), []);
	assert.equal(env.requests.length, 2);
	env.close();
});

test("selection guard resets after synchronous dispatch failure", async () => {
	const env = createRuntime();
	env.attach(() => { throw new Error("offline"); });
	await assert.rejects(env.navigator.contacts.select(["name"]), /offline/);
	env.attach(request => {
		env.requests.push(request);
		env.respond(request, { android: [] });
	});
	assert.deepEqual(await env.navigator.contacts.select(["name"]), []);
	assert.equal(env.requests.length, 1);
	env.close();
});

test("selection guard resets after transport disconnection", async () => {
	const env = createRuntime();
	env.attach();
	const first = env.navigator.contacts.select(["name"]);
	env.apps.disconnect();
	await assert.rejects(first, { name: "AbortError" });
	env.attach(request => {
		env.requests.push(request);
		env.respond(request, { android: [] });
	});
	assert.deepEqual(await env.navigator.contacts.select(["name"]), []);
	env.close();
});

test("browser Contacts fallback and unrelated navigator properties are preserved", async () => {
	let receiver;
	let argumentsReceived;
	const originalContacts = { async select(...args) { receiver = this; argumentsReceived = args; return [{ name: ["Browser"] }]; } };
	const env = createRuntime({ contacts: originalContacts });
	assert.equal(env.target.navigator, env.navigator);
	assert.equal(env.navigator.contacts, originalContacts);
	assert.deepEqual(await env.navigator.contacts.select(["email"], { multiple: true }), [{ name: ["Browser"] }]);
	assert.equal(receiver, originalContacts);
	assert.deepEqual(argumentsReceived, [["email"], { multiple: true }]);
	assert.equal(env.navigator.marker, "untouched");
	env.close();
	assert.equal(env.navigator.contacts, originalContacts);
});

test("missing browser Contacts stays absent until Android capability appears", () => {
	const env = createRuntime();
	assert.equal(env.navigator.contacts, undefined);
	env.attach();
	assert.equal(typeof env.navigator.contacts.select, "function");
	env.apps.setNativeTransport(null);
	assert.equal(env.navigator.contacts, undefined);
	env.close();
});

test("getProperties remains local and reports the supported name field", async () => {
	const env = createRuntime();
	env.attach();
	assert.deepEqual(await env.navigator.contacts.getProperties(), ["name"]);
	assert.equal(env.requests.length, 0);
	env.close();
});

test("name-only and single-contact restrictions reject before dispatch", async () => {
	const env = createRuntime();
	env.attach();
	for (const properties of [undefined, [], "name"])
		await assert.rejects(env.navigator.contacts.select(properties), TypeError);
	await assert.rejects(env.navigator.contacts.select(["email"]), { name: "NotSupportedError" });
	await assert.rejects(env.navigator.contacts.select(["name"], { multiple: true }), { name: "NotSupportedError" });
	assert.equal(env.requests.length, 0);
	env.close();
});

test("repeated install and teardown restore the exact Contacts descriptor and listeners", () => {
	const originalContacts = { select() {} };
	const env = createRuntime({ contacts: originalContacts });
	assert.equal(installNativeApps({ target: env.target, apps: env.apps }), env.apps);
	assert.equal(env.listeners.size, 2);
	assert.equal(uninstallNativeApps(env.target), true);
	assert.equal(env.listeners.size, 0);
	assert.deepEqual(Object.getOwnPropertyDescriptor(env.navigator, "contacts"), env.originalContactsDescriptor);
	assert.equal(env.navigator.marker, "untouched");
	assert.equal(uninstallNativeApps(env.target), false);
	env.close();
});

test("nonconfigurable Contacts descriptor fails safely and removes transport listeners", () => {
	const env = createRuntime();
	// Replace the installed shim descriptor with an unchangeable browser descriptor.
	uninstallNativeApps(env.target);
	Object.defineProperty(env.navigator, "contacts", { configurable: false, value: {} });
	assert.throws(() => installNativeApps({ target: env.target, apps: env.apps }), TypeError);
	assert.equal(env.listeners.size, 0);
	assert.equal(env.navigator.contacts && typeof env.navigator.contacts.select, "undefined");
	env.close();
});
