import { selectContactAST } from "./android.js";

export function installContacts(target, apps) {
	const navigator = target.navigator;
	if (!navigator) return () => {};
	const descriptor = Object.getOwnPropertyDescriptor(navigator, "contacts");
	const original = navigator.contacts;
	const contacts = {
		async getProperties() { return ["name"]; },
		async select(properties, options = {}) {
			if (!Array.isArray(properties) || !properties.length)
				throw new TypeError("Contact properties are required.");
			if (properties.some(property => property !== "name") || options.multiple)
				throw new DOMException("Only single-contact name selection is supported.", "NotSupportedError");
			const response = await apps.execute({
				execute: "apps.android",
				android: selectContactAST()
			}, { timeout: 0 });
			return response.android;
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
