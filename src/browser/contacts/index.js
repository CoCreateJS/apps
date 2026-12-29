import { selectContactAST } from "./android.js";
import { createError } from "../../bridge/protocol.js";

export function installContacts(target, apps) {
	const navigator = target.navigator;
	if (!navigator) return () => {};
	const descriptor = Object.getOwnPropertyDescriptor(navigator, "contacts");
	const original = navigator.contacts;
	let selecting = false;
	const contacts = {
		async getProperties() { return ["name"]; },
		async select(properties, options = {}) {
			// Older WebViews cannot prove a user gesture, so native access fails closed.
			if (navigator.userActivation?.isActive !== true)
				throw createError("SecurityError", "Contact selection requires user activation.");
			if (selecting)
				throw createError("InvalidStateError", "Contact picker is already showing.");
			if (!Array.isArray(properties) || !properties.length)
				throw new TypeError("Contact properties are required.");
			if (properties.some(property => property !== "name") || options.multiple)
				throw new DOMException("Only single-contact name selection is supported.", "NotSupportedError");
			selecting = true;
			try {
				const response = await apps.execute({
					execute: "apps.android",
					android: selectContactAST()
				}, { timeout: 0 });
				if (!Array.isArray(response?.android))
					throw createError("DataError", "Native contacts response must contain a contacts array.");
				return response.android;
			} finally { selecting = false; }
		}
	};
	const getter = () => apps.isSupported("apps.android") ? contacts : original;
	Object.defineProperty(navigator, "contacts", { configurable: true, get: getter });
	return () => {
		if (Object.getOwnPropertyDescriptor(navigator, "contacts")?.get !== getter) return;
		if (descriptor) Object.defineProperty(navigator, "contacts", descriptor);
		else delete navigator.contacts;
	};
}
