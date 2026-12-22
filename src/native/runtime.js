import Apps, { createApps } from "../index.js";
import { installNativeTransport } from "./transport.js";
import { installContacts } from "../browser/contacts/index.js";

const installations = new WeakMap();

function installNativeApps(options = {}) {
	const target = options.target || globalThis;
	const existing = installations.get(target);
	if (existing) return existing.apps;
	const apps = options.apps || (target === globalThis ? Apps : createApps({ globalObject: target }));
	const removeTransport = installNativeTransport({ target, apps });
	let removeContacts;
	try { removeContacts = installContacts(target, apps); }
	catch (error) { removeTransport(); throw error; }
	installations.set(target, { apps, removeTransport, removeContacts });
	return apps;
}

function uninstallNativeApps(target = globalThis) {
	const installation = installations.get(target);
	if (!installation) return false;
	installations.delete(target);
	try {
		try { installation.removeContacts(); }
		finally { installation.removeTransport(); }
	} finally {
		installation.apps.disconnect();
	}
	return true;
}

export { installNativeApps, uninstallNativeApps };
