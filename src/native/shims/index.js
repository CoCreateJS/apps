import { createBadgingShim } from "./badging.js";
import { createContactsShim } from "./contacts.js";

function createNavigatorOverrides(navigatorObject, apps) {
	const overrides = createBadgingShim({ navigatorObject, apps });
	Object.defineProperty(overrides, "contacts", {
		enumerable: true, get: createContactsShim({ navigatorObject, apps })
	});
	return overrides;
}

export { createNavigatorOverrides };
export default createNavigatorOverrides;
