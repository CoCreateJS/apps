import Apps, { createApps } from "../index.js";
import { getNavigatorInstallation, installNavigatorFacade, restoreNavigator } from "./navigator.js";
import { createNavigatorOverrides } from "./shims/index.js";

function installNativeApps(options = {}) {
	const target = options.target || globalThis;
	const existing = getNavigatorInstallation(target);
	if (existing) return existing.facade;
	const original = options.original || target.navigator;
	const apps = options.apps || (target === globalThis ? Apps : createApps({ navigatorObject: original, globalObject: target }));
	const overrides = createNavigatorOverrides(original, apps);
	const unload = () => apps.disconnect();
	const facade = installNavigatorFacade({ target, original, overrides, cleanup: () => {
		target.removeEventListener?.("pagehide", unload);
		apps.disconnect();
	} });
	target.addEventListener?.("pagehide", unload);
	return facade;
}

export { installNativeApps, restoreNavigator };
