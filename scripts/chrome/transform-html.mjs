import fs from 'node:fs/promises';
import path from 'node:path';

const RESOURCE_LINK_RELATIONS = new Set([
	'icon', 'stylesheet', 'manifest', 'preload', 'modulepreload', 'prefetch', 'apple-touch-icon', 'mask-icon'
]);
const SVG_RESOURCE_TAGS = new Set(['image', 'use', 'feimage', 'script']);

function findTagEnd(source, start) {
	let quote;
	for (let index = start; index < source.length; index++) {
		const character = source[index];
		if (quote) { if (character === quote) quote = undefined; }
		else if (character === '"' || character === "'") quote = character;
		else if (character === '>') return index + 1;
	}
	return -1;
}

function parseTagAttributes(source, start, end) {
	let index = start + 1;
	if (source[index] === '/') return undefined;
	const tagStart = index;
	while (index < end && !/[\t\n\f\r />]/.test(source[index])) index++;
	if (index === tagStart) return undefined;
	const tagName = source.slice(tagStart, index).toLowerCase();
	const attributes = [];
	while (index < end) {
		while (index < end && /[\t\n\f\r ]/.test(source[index])) index++;
		if (index >= end || source[index] === '>' || source[index] === '/') break;
		const nameStart = index;
		while (index < end && !/[\t\n\f\r =/>]/.test(source[index])) index++;
		if (index === nameStart) { index++; continue; }
		const name = source.slice(nameStart, index).toLowerCase();
		while (index < end && /[\t\n\f\r ]/.test(source[index])) index++;
		if (source[index] !== '=') {
			attributes.push({ name, value: '', valueStart: index, valueEnd: index, quote: '' });
			continue;
		}
		index++;
		while (index < end && /[\t\n\f\r ]/.test(source[index])) index++;
		const quote = source[index] === '"' || source[index] === "'" ? source[index++] : '';
		const valueStart = index;
		if (quote) while (index < end && source[index] !== quote) index++;
		else while (index < end && !/[\t\n\f\r >]/.test(source[index])) index++;
		const valueEnd = index;
		attributes.push({ name, value: source.slice(valueStart, valueEnd), valueStart, valueEnd, quote });
		if (quote && source[index] === quote) index++;
	}
	return { tagName, attributes };
}

function resourceAttribute(tagName, attribute, attributes) {
	if (attribute === 'onload.src') return true;
	if (attribute === 'src') return true;
	if (attribute === 'srcset') return ['img', 'source'].includes(tagName);
	if (attribute === 'imagesrcset') return tagName === 'link';
	if (attribute === 'poster') return tagName === 'video';
	if (attribute === 'data') return tagName === 'object';
	if (attribute === 'background') return ['body', 'table', 'tr', 'td', 'th'].includes(tagName);
	if (attribute === 'href' || attribute === 'xlink:href') {
		if (attribute === 'xlink:href') return SVG_RESOURCE_TAGS.has(tagName);
		if (['image', 'use', 'feimage'].includes(tagName)) return true;
		if (tagName !== 'link') return false;
		const rel = attributes.find(item => item.name === 'rel')?.value.toLowerCase().split(/\s+/) || [];
		return rel.some(value => RESOURCE_LINK_RELATIONS.has(value));
	}
	return false;
}

function splitReference(value) {
	const suffixAt = value.search(/[?#]/);
	return suffixAt === -1 ? [value, ''] : [value.slice(0, suffixAt), value.slice(suffixAt)];
}

function resolveApplicationPath(documentPath, reference) {
	const [pathname] = splitReference(reference);
	if (!pathname) return { preserve: true };
	if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(pathname) || pathname.startsWith('#') || pathname.startsWith('?'))
		return { preserve: true };
	if (pathname.includes('$') || pathname.includes('{{') || pathname.includes('}}')) return { preserve: true };
	if (/[\\\u0000-\u001f\u007f]/.test(pathname) || /%(?![\da-f]{2})/i.test(pathname)) return { invalid: true };
	let decoded;
	try {
		const segments = pathname.split('/').map(part => decodeURIComponent(part));
		if (segments.some(part => /[\\\u0000-\u001f\u007f]/.test(part) || part.includes('/'))) return { invalid: true };
		decoded = segments.join('/');
	}
	catch { return { invalid: true }; }
	const rootRelative = decoded.startsWith('/');
	const resourcePath = rootRelative ? decoded.slice(1) : decoded;
	const base = rootRelative ? '' : path.posix.dirname(documentPath);
	const normalized = path.posix.normalize(rootRelative ? resourcePath : path.posix.join(base, resourcePath)).replace(/^\.\//, '');
	if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return { invalid: true };
	return { path: normalized };
}

async function isStagedFile(stagedRoot, resourcePath) {
	const candidate = path.resolve(stagedRoot, ...resourcePath.split('/'));
	const relative = path.relative(stagedRoot, candidate);
	if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) return false;
	try {
		const stat = await fs.lstat(candidate);
		return stat.isFile() && !stat.isSymbolicLink();
	} catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function remoteURL(origin, applicationPath, suffix) {
	const encoded = applicationPath.split('/').map(segment => encodeURIComponent(segment)).join('/');
	return `${origin}/${encoded}${suffix}`;
}

async function rewriteReference(value, context) {
	const leading = value.match(/^\s*/)[0];
	const trailing = value.match(/\s*$/)[0];
	const reference = value.slice(leading.length, value.length - trailing.length || undefined)
		.replace(/&amp;|&#0*38;|&#x0*26;/gi, '&');
	if (!reference) return { value };
	const [pathname, suffix] = splitReference(reference);
	if (!pathname || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(reference) || reference.startsWith('#') || reference.startsWith('?'))
		return { value };
	const resolved = resolveApplicationPath(context.documentPath, reference);
	if (resolved.preserve) return { value };
	if (resolved.invalid) {
		const item = { document: context.documentPath, reference, reason: 'unsafe-or-invalid-local-path' };
		context.unresolved.push(item);
		return { value };
	}
	if (await isStagedFile(context.stagedRoot, resolved.path)) return { value };
	if (context.executable) {
		context.missingExecutables.push({ document: context.documentPath, reference, resolvedPath: resolved.path });
		return { value };
	}
	if (!context.origin) {
		context.unresolved.push({ document: context.documentPath, reference, resolvedPath: resolved.path, reason: 'apps.chrome.origin is not configured' });
		return { value };
	}
	return { value: `${leading}${remoteURL(context.origin, resolved.path, suffix)}${trailing}`, remote: true, resolvedPath: resolved.path };
}

async function rewriteSrcset(value, context) {
	const edits = [];
	let index = 0;
	while (index < value.length) {
		while (index < value.length && /[\s,]/.test(value[index])) index++;
		if (index >= value.length) break;
		const start = index;
		while (index < value.length && !/\s/.test(value[index])) index++;
		let end = index;
		while (end > start && value[end - 1] === ',') end--;
		if (end > start) {
			const result = await rewriteReference(value.slice(start, end), context);
			if (result.value !== value.slice(start, end)) edits.push({ start, end, value: result.value, remote: result.remote, path: result.resolvedPath });
		}
		if (end < index) continue;
		while (index < value.length && value[index] !== ',') index++;
		if (value[index] === ',') index++;
	}
	let output = value;
	for (const edit of edits.slice().reverse()) output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
	return { value: output, edits };
}

function escapeAttribute(value, quote) {
	if (quote === '"') return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
	if (quote === "'") return value.replaceAll('&', '&amp;').replaceAll("'", '&#39;');
	return value.replaceAll('&', '&amp;').replace(/[\s"'`=<>]/g, character => `&#${character.codePointAt(0)};`);
}

export async function transformHTMLResources(html, { documentPath, stagedRoot, origin } = {}) {
	const edits = [];
	const rewrites = [];
	const unresolved = [];
	const missingExecutables = [];
	let cursor = 0;
	let rawTag;
	while (cursor < html.length) {
		if (rawTag) {
			const closePattern = new RegExp(`</${rawTag}\\s*>`, 'ig');
			closePattern.lastIndex = cursor;
			const match = closePattern.exec(html);
			if (!match) break;
			cursor = match.index + match[0].length;
			rawTag = undefined;
			continue;
		}
		const start = html.indexOf('<', cursor);
		if (start === -1) break;
		if (html.startsWith('<!--', start)) {
			const close = html.indexOf('-->', start + 4);
			cursor = close === -1 ? html.length : close + 3;
			continue;
		}
		if (html.startsWith('<!', start) || html.startsWith('<?', start)) {
			const end = findTagEnd(html, start + 2);
			cursor = end === -1 ? html.length : end;
			continue;
		}
		const end = findTagEnd(html, start + 1);
		if (end === -1) break;
		const parsed = parseTagAttributes(html, start, end);
		cursor = end;
		if (!parsed) continue;
		const rel = parsed.attributes.find(attribute => attribute.name === 'rel')?.value.toLowerCase().split(/\s+/) || [];
		const executable = parsed.tagName === 'script' || (parsed.tagName === 'link' &&
			(rel.includes('modulepreload') || (rel.includes('preload') && ['script', 'worker', 'serviceworker'].includes(
				parsed.attributes.find(attribute => attribute.name === 'as')?.value.toLowerCase()))));
		for (const attribute of parsed.attributes) {
			if (!resourceAttribute(parsed.tagName, attribute.name, parsed.attributes) || !attribute.value) continue;
			const context = { documentPath, stagedRoot, origin, executable, unresolved, missingExecutables };
			const result = attribute.name === 'srcset' || attribute.name === 'imagesrcset'
				? await rewriteSrcset(attribute.value, context)
				: await rewriteReference(attribute.value, context);
			if (result.value !== attribute.value) {
				edits.push({ start: attribute.valueStart, end: attribute.valueEnd, value: escapeAttribute(result.value, attribute.quote) });
				if (result.edits) {
					for (const edit of result.edits) if (edit.remote)
						rewrites.push({ document: documentPath, attribute: attribute.name, original: attribute.value.slice(edit.start, edit.end), transformed: edit.value, resolvedPath: edit.path });
				} else if (result.remote) {
					rewrites.push({ document: documentPath, attribute: attribute.name, original: attribute.value, transformed: result.value, resolvedPath: result.resolvedPath });
				}
			}
			if (result.value === attribute.value && result.edits) for (const edit of result.edits) {
				if (edit.remote) rewrites.push({ document: documentPath, attribute: attribute.name, original: attribute.value.slice(edit.start, edit.end), transformed: edit.value, resolvedPath: edit.path });
			}
		}
		if (['script', 'style', 'textarea', 'title'].includes(parsed.tagName) && !/\/\s*>$/.test(html.slice(start, end))) rawTag = parsed.tagName;
	}
	let transformed = html;
	for (const edit of edits.slice().reverse()) transformed = transformed.slice(0, edit.start) + edit.value + transformed.slice(edit.end);
	return { html: transformed, rewrites, unresolved, missingExecutables };
}
