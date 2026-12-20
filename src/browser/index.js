import { createError, validateExecute } from "../bridge/protocol.js";

function createBrowserProvider(navigatorObject = globalThis.navigator) {
	const handlers = new Map();

	function register(execute, handler) {
		validateExecute(execute);
		if (typeof handler !== "function") throw new TypeError("Browser provider must be a function.");
		const previous = handlers.get(execute);
		handlers.set(execute, handler);
		return () => {
			if (handlers.get(execute) !== handler) return false;
			if (previous) handlers.set(execute, previous);
			else handlers.delete(execute);
			return true;
		};
	}

	const contacts = navigatorObject?.contacts;
	const select = contacts?.select;
	const properties = contacts?.getProperties;
	const setBadge = navigatorObject?.setAppBadge;
	const clearBadge = navigatorObject?.clearAppBadge;
	if (typeof select === "function") register("device.contacts.select", async ({ properties, options }) => ({
		contacts: await select.call(contacts, properties, options)
	}));
	if (typeof properties === "function") register("device.contacts.getProperties", async () => ({
		properties: await properties.call(contacts)
	}));
	if (typeof setBadge === "function") register("device.badging.set", async ({ count }) => {
		if (count === undefined) await setBadge.call(navigatorObject);
		else await setBadge.call(navigatorObject, count);
		return {};
	});
	if (typeof clearBadge === "function") register("device.badging.clear", async () => {
		await clearBadge.call(navigatorObject);
		return {};
	});

	function isSupported(execute) { return handlers.has(execute); }

	async function execute(envelope) {
		const handler = handlers.get(envelope.execute);
		if (!handler) throw createError("NotSupportedError", "Browser capability unavailable: " + envelope.execute, "UNSUPPORTED_CAPABILITY");
		// Invoke before the first await so browser user activation is preserved.
		const device = await handler(envelope.device, envelope);
		return { ...envelope, response: true, device };
	}

	return { register, isSupported, execute };
}

export { createBrowserProvider };
export default createBrowserProvider;
