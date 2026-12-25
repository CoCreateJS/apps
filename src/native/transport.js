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
	const webview = target.chrome?.webview;
	function connectWindows(event) {
		if (event.isTrusted !== true || target.top !== target) return;
		const handshake = event.data;
		if (handshake?.type === "cocreate:challenge" &&
			typeof handshake.challengeId === "string" && handshake.challengeId) {
			webview.postMessage(JSON.stringify({ type: "cocreate:ready", challengeId: handshake.challengeId }));
			return;
		}
		if (!handshake || typeof handshake !== "object" ||
			typeof handshake.connectionId !== "string" || !handshake.connectionId ||
			!Array.isArray(handshake.capabilities) ||
			handshake.capabilities.some(value => value !== "apps.windows")) return;
		if (connection?.connectionId === handshake.connectionId) return;
		let listener;
		attach(handshake, {
			connectionId: handshake.connectionId,
			listen(receive) {
				listener = message => {
					if (message.isTrusted !== true || typeof message.data !== "string") return;
					let envelope;
					try { envelope = JSON.parse(message.data); } catch { return; }
					if (envelope?.connectionId === handshake.connectionId && typeof envelope.message === "string") receive(envelope.message);
				};
				webview.addEventListener("message", listener);
			},
			postMessage(message) { webview.postMessage(JSON.stringify({ connectionId: handshake.connectionId, message })); },
			close() {
				try { webview.postMessage(JSON.stringify({ connectionId: handshake.connectionId, close: true })); } catch {}
				if (listener) webview.removeEventListener("message", listener);
			}
		});
	}
	const iosHandler = target.webkit?.messageHandlers?.cocreateApps;
	let iosListener;
	const iosReceiverName = "__cocreateAppsReceive";
	function receiveIOS(raw) {
		if (typeof raw !== "string") return;
		let frame;
		try { frame = JSON.parse(raw); } catch { return; }
		if (frame?.type === "cocreate:challenge" && typeof frame.challengeId === "string" && frame.challengeId) {
			iosHandler.postMessage(JSON.stringify({ type: "cocreate:ready", challengeId: frame.challengeId }));
			return;
		}
		if (frame?.type === "cocreate:handshake" && typeof frame.connectionId === "string" && frame.connectionId && typeof frame.message === "string") {
			if (connection?.connectionId === frame.connectionId) return;
			let handshake;
			try { handshake = JSON.parse(frame.message); } catch { return; }
			if (!handshake || typeof handshake !== "object" || Array.isArray(handshake) ||
				!Array.isArray(handshake.capabilities) || handshake.capabilities.some(value => value !== "apps.ios")) return;
			attach({ ...handshake, connectionId: frame.connectionId }, {
				connectionId: frame.connectionId,
				listen(receive) { iosListener = receive; },
				postMessage(message) {
					iosHandler.postMessage(JSON.stringify({ connectionId: frame.connectionId, message }));
				},
				close() {
					if (iosListener) iosHandler.postMessage(JSON.stringify({ connectionId: frame.connectionId, close: true }));
					iosListener = undefined;
				}
			});
			return;
		}
		if (typeof frame?.connectionId === "string" && frame.connectionId === connection?.connectionId &&
			typeof frame.message === "string") iosListener?.(frame.message);
	}
	if (iosHandler && target.top === target) {
		target[iosReceiverName] = receiveIOS;
		iosHandler.postMessage(JSON.stringify({ type: "cocreate:connect" }));
	}
	webview?.addEventListener("message", connectWindows);
	target.addEventListener("message", connect);
	target.addEventListener("pagehide", disconnect);
	if (webview && target.top === target)
		webview.postMessage(JSON.stringify({ type: "cocreate:connect" }));
	return () => {
		if (target[iosReceiverName] === receiveIOS) delete target[iosReceiverName];
		webview?.removeEventListener("message", connectWindows);
		target.removeEventListener("message", connect);
		target.removeEventListener("pagehide", disconnect);
		disconnect();
	};
}

export { installNativeTransport };
