const PROTOCOL_VERSION = 1;
let sequence = 0;

function isRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateExecute(execute) {
	if (typeof execute !== "string" || !/^apps\.(android|windows|ios)$/.test(execute))
		throw new TypeError("Invalid Apps execute value: expected apps.android, apps.windows or apps.ios.");
	return execute;
}

function createError(name, message, code) {
	const domNames = ["AbortError", "DataError", "InvalidStateError", "NotAllowedError", "NotSupportedError", "SecurityError", "TimeoutError"];
	let error;
	if (domNames.includes(name) && typeof globalThis.DOMException === "function") error = new DOMException(message, name);
	else if (name === "TypeError") error = new TypeError(message);
	else if (name === "RangeError") error = new RangeError(message);
	else { error = new Error(message); error.name = name; }
	// DOMException.code is a standard readonly numeric field. Keep transport codes separate.
	if (code !== undefined) error.deviceCode = code;
	return error;
}

function createEnvelope(request = {}) {
	if (!isRecord(request)) throw new TypeError("An Apps request must be an envelope object.");
	const execute = validateExecute(request.execute);
	const platform = execute.split(".")[1];
	if (request.response === true) throw new TypeError("Cannot send a response as an Apps request.");
	if (request.uuid !== undefined && (typeof request.uuid !== "string" || !request.uuid.trim()))
		throw new TypeError("Request uuid must be a nonempty string.");
	for (const field of ["clientId", "frameId"]) {
		if (request[field] !== undefined && typeof request[field] !== "string")
			throw new TypeError(`Request ${field} must be a string.`);
	}
	if (!Object.hasOwn(request, platform) || request[platform] === undefined)
		throw new TypeError("Apps request must include its platform AST payload.");
	return {
		...request,
		uuid: request.uuid || globalThis.crypto?.randomUUID?.() || (Date.now().toString(36) + "-" + (++sequence))
	};
}

function decodeEnvelope(value) {
	if (typeof value === "string") {
		try { value = JSON.parse(value); } catch { return null; }
	}
	return isRecord(value) ? value : null;
}

export { PROTOCOL_VERSION, createEnvelope, createError, decodeEnvelope, isRecord, validateExecute };
export default createEnvelope;
