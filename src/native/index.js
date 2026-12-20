import Apps from "../index.js";
import { installNativeApps, uninstallNativeApps } from "./runtime.js";

let initializationError;

if (typeof window !== "undefined") {
	try { installNativeApps(); }
	catch (error) { initializationError = error; }
}

const NativeApps = {
	...Apps,
	installNativeApps,
	uninstallNativeApps,
	get initializationError() { return initializationError; }
};

export { Apps, installNativeApps, uninstallNativeApps, initializationError };
export default NativeApps;
