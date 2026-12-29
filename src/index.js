import { createBridgeClient } from "./bridge/client.js";
import { createEnvelope, isRecord, validateExecute, PROTOCOL_VERSION } from "./bridge/protocol.js";

/**
 * @public
 * @environment client
 */
function createApps({ globalObject = globalThis, bridge = createBridgeClient({ globalObject }) } = {}) {
	let context = {};
	const timeouts = new Map();

	function configure(options = {}) {
		if (options.context !== undefined) {
			for (const [key, value] of Object.entries(options.context)) {
				if (!["clientId", "frameId"].includes(key) || typeof value !== "string")
					throw new TypeError("Context supports string clientId/frameId only.");
			}
			context = { ...options.context };
		}
		if (options.timeouts) for (const [execute, value] of Object.entries(options.timeouts)) {
			validateExecute(execute);
			if (!Number.isFinite(value) || value < 0) throw new TypeError("Invalid execute timeout.");
			timeouts.set(execute, value);
		}
		bridge.configure(options);
	}

	function execute(request, options = {}) {
		if (!isRecord(request)) return Promise.reject(new TypeError("An Apps request must be an envelope object."));
		const data = { ...context, ...request };
		return bridge.send(data, { ...options, timeout: options.timeout ?? timeouts.get(data.execute) });
	}

	return {
		configure, createEnvelope, execute,
		isSupported: bridge.isSupported,
		setNativeTransport: bridge.setNativeTransport,
		receive: bridge.receive,
		disconnect: bridge.disconnect,
		dispose: bridge.dispose,
		protocolVersion: PROTOCOL_VERSION
	};
}

const Apps = createApps();
export { createApps, createEnvelope };
export const { configure, disconnect, dispose, isSupported, receive, execute, setNativeTransport } = Apps;
export default Apps;

/**
 * Platform AST execution bridge for CoCreate apps.
 * @module apps
 * @environment client
 */
