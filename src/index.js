import { createBrowserProvider } from "./browser/index.js";
import { createBridgeClient } from "./bridge/client.js";
import { createEnvelope, createError, isRecord, PROTOCOL_VERSION } from "./bridge/protocol.js";

/**
 *
 * @public
 * @environment client
 */
function createApps({ navigatorObject = globalThis.navigator, globalObject = globalThis, bridge = createBridgeClient({ globalObject }) } = {}) {
	const browser = createBrowserProvider(navigatorObject);
	let providerOrder = ["native", "browser"];
	let context = {};
	const timeouts = new Map([["device.contacts.select", 0]]);

	/**
	 *
 * @public
 * @environment client
 */
	function configure(options = {}) {
		if (options.providers !== undefined) {
			if (!Array.isArray(options.providers) || !options.providers.length || options.providers.some(x => !["native", "browser"].includes(x)))
				throw new TypeError("Providers must be a nonempty array of native/browser names.");
			providerOrder = [...new Set(options.providers)];
		}
		if (options.context !== undefined) {
			for (const [key, value] of Object.entries(options.context)) {
				if (!["clientId", "frameId"].includes(key) || typeof value !== "string") throw new TypeError("Context supports string clientId/frameId only.");
			}
			context = { ...options.context };
		}
		if (options.timeouts) for (const [execute, value] of Object.entries(options.timeouts)) {
			if (!Number.isFinite(value) || value < 0) throw new TypeError("Invalid execute timeout.");
			timeouts.set(execute, value);
		}
		bridge.configure(options);
	}

	/**
	 *
 * @public
 * @environment client
 */
	function isNativeSupported(execute) {
		return providerOrder.includes("native") && bridge.isSupported(execute);
	}

	/**
	 *
 * @public
 * @environment client
 */
	function isSupported(execute) {
		return isNativeSupported(execute) || (providerOrder.includes("browser") && browser.isSupported(execute));
	}

	/**
	 *
 * @public
 * @environment client
 */
	function execute(request, options = {}) {
		let envelope;
		try {
			if (!isRecord(request)) throw new TypeError("A device request must be an envelope object.");
			envelope = createEnvelope({ ...context, ...request });
		} catch (error) { return Promise.reject(error); }
		if (options.signal?.aborted) return Promise.reject(createError("AbortError", "Apps request aborted."));
		for (const provider of providerOrder) {
			if (provider === "browser" && browser.isSupported(envelope.execute)) return browser.execute(envelope);
			if (provider === "native" && bridge.isSupported(envelope.execute)) {
				return bridge.send(envelope, { ...options, timeout: options.timeout ?? timeouts.get(envelope.execute) }).catch(error => {
					// Interactive APIs choose a route up front; a delayed browser retry can lose user activation.
					const mayFallback = envelope.execute !== "device.contacts.select" && options.fallback !== false;
					if (mayFallback && error.deviceCode === "UNSUPPORTED_CAPABILITY" && providerOrder.includes("browser") && browser.isSupported(envelope.execute))
						return browser.execute(envelope);
					throw error;
				});
			}
		}
		return Promise.reject(createError("NotSupportedError", "No provider is available for " + envelope.execute, "UNSUPPORTED_CAPABILITY"));
	}

	return {
		/**
		 *
 * @public
 * @environment client
 */
		configure, createEnvelope, isNativeSupported, isSupported, execute,
		/**
		 *
 * @public
 * @environment client
 */
		registerBrowserProvider: browser.register,
		/**
		 *
 * @public
 * @environment client
 */
		setNativeTransport: bridge.setNativeTransport,
		/**
		 *
 * @public
 * @environment client
 */
		/**
		 *
 * @public
 * @environment client
 */
		/**
		 *
 * @public
 * @environment client
 */
		receive: bridge.receive, disconnect: bridge.disconnect, dispose: bridge.dispose,
		protocolVersion: PROTOCOL_VERSION
	};
}

const Apps = createApps();
export { createApps, createEnvelope };
export const { configure, disconnect, dispose, isNativeSupported, isSupported, receive, registerBrowserProvider, execute, setNativeTransport } = Apps;
export default Apps;

/**
 *
 * @name default
 * @kind member
 * @public
 * @environment client
 */

/**
 * A shared device capability API and envelope bridge for CoCreate apps.
 *
 * @module apps
 * @environment client
 */
