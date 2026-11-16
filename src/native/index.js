import Apps from "../index.js";
import { installNativeApps, restoreNavigator } from "./runtime.js";

let navigatorFacade;
let initializationError;
// Source imports in Node must not mutate Node's navigator.
if (typeof window !== "undefined" && globalThis.navigator) {
	try { navigatorFacade = installNativeApps(); }
	catch (error) { initializationError = error; }
}

const NativeApps = Object.assign({}, Apps, {
	installNativeApps, restoreNavigator,
	get navigatorFacade() { return navigatorFacade; },
	get initializationError() { return initializationError; }
});
// Keep diagnostic access live rather than copying getter values with Object.assign.
Object.defineProperties(NativeApps, {
	navigatorFacade: { enumerable: true, get: () => navigatorFacade },
	initializationError: { enumerable: true, get: () => initializationError }
});
export { Apps, installNativeApps, initializationError, navigatorFacade, restoreNavigator };
export default NativeApps;
