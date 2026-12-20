import Apps, { createApps } from "../index.js";
import { getNavigatorInstallation, installNavigatorFacade, restoreNavigator } from "./navigator.js";
import { createNavigatorOverrides } from "./shims/index.js";
import { installNativeTransport } from "./transport.js";

function installNativeApps(options = {}) {
	const target = options.target || globalThis;
	const existing = getNavigatorInstallation(target);
	if (existing) return existing.facade;
	const original = options.original || target.navigator;
	const apps = options.apps || (target === globalThis ? Apps : createApps({ navigatorObject: original, globalObject: target }));
	const overrides = createNavigatorOverrides(original, apps);
	let removeTransport;
	const unload = () => apps.disconnect();
	const facade = installNavigatorFacade({ target, original, overrides, cleanup: () => {
		target.removeEventListener?.("pagehide", unload);
		removeTransport?.();
		apps.disconnect();
	} });
	if (typeof target.addEventListener === "function" && typeof target.removeEventListener === "function") {
		try { removeTransport = installNativeTransport({ target, apps }); }
		catch (error) { restoreNavigator(target); throw error; }
	}
	target.addEventListener?.("pagehide", unload);
	return facade;
}

export { installNativeApps, restoreNavigator };
