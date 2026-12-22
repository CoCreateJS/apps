import { validateExecute } from "../bridge/protocol.js";
import Apps from "../index.js";

function installNativeTransport({ target = globalThis, apps = Apps } = {}) {
	let port;
	function disconnect() {
		if (!port) return;
		const previous = port;
		port = undefined;
		apps.setNativeTransport(null);
		previous.close();
	}
	function connect(event) {
		if (event.isTrusted !== true || event.source !== null || event.origin !== "" || event.ports?.length !== 1) return;
		let handshake;
		try { handshake = JSON.parse(event.data); } catch { return; }
		if (handshake?.protocolVersion !== apps.protocolVersion ||
			!Array.isArray(handshake.capabilities)) return;
		try {
			for (const execute of handshake.capabilities) validateExecute(execute);
		} catch { return; }
		disconnect();
		const channel = event.ports[0];
		port = channel;
		channel.onmessage = message => {
			if (port === channel) apps.receive(message.data);
		};
		apps.setNativeTransport({
			protocolVersion: handshake.protocolVersion,
			capabilities: Object.freeze([...handshake.capabilities]),
			postMessage(message) { channel.postMessage(message); },
			cancel(envelope) { channel.postMessage(JSON.stringify({ uuid: envelope.uuid, cancel: true })); }
		});
	}
	target.addEventListener("message", connect);
	target.addEventListener("pagehide", disconnect);
	return () => {
		target.removeEventListener("message", connect);
		target.removeEventListener("pagehide", disconnect);
		disconnect();
	};
}

export { installNativeTransport };
