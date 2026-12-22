import { validateExecute } from "../bridge/protocol.js";
import Apps from "../index.js";

function installNativeTransport({ target = globalThis, apps = Apps } = {}) {
	let connection;
	function disconnect() {
		if (!connection) return;
		const previous = connection;
		connection = undefined;
		apps.setNativeTransport(null);
		previous.close();
	}
	function attach(handshake, channel) {
		if (handshake?.protocolVersion !== apps.protocolVersion ||
			!Array.isArray(handshake.capabilities)) return;
		try {
			for (const execute of handshake.capabilities) validateExecute(execute);
		} catch { return; }
		disconnect();
		connection = channel;
		channel.listen(message => {
			if (connection === channel) apps.receive(message);
		});
		apps.setNativeTransport({
			protocolVersion: handshake.protocolVersion,
			capabilities: Object.freeze([...handshake.capabilities]),
			postMessage(message) { channel.postMessage(message); },
			cancel(envelope) { channel.postMessage(JSON.stringify({ uuid: envelope.uuid, cancel: true })); }
		});
	}
	function connect(event) {
		if (event.isTrusted !== true || event.source !== null || event.origin !== "" || event.ports?.length !== 1) return;
		let handshake;
		try { handshake = JSON.parse(event.data); } catch { return; }
		const port = event.ports[0];
		attach(handshake, {
			listen(receive) { port.onmessage = message => receive(message.data); },
			postMessage(message) { port.postMessage(message); },
			close() { port.close(); }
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
