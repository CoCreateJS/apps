import fs from 'node:fs/promises';
import path from 'node:path';

export const hostBootstrapPath = '_cocreate/host.js';

export function createHostBootstrapScript(host) {
	if (host === undefined || host === null || host === '') return null;
	let serialized;
	try { serialized = JSON.stringify(host); }
	catch { throw new Error('Configured application host must be JSON-serializable.'); }
	if (serialized === undefined) throw new Error('Configured application host must be JSON-serializable.');
	serialized = serialized.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
	return [
		'window.CoCreateConfig = window.CoCreateConfig && typeof window.CoCreateConfig === "object" && !Array.isArray(window.CoCreateConfig) ? window.CoCreateConfig : {};',
		`window.CoCreateConfig.host = ${serialized};`,
		''
	].join('\n');
}

export function injectHostBootstrap(html, entryPath) {
	if (typeof html !== 'string') throw new TypeError('Application entry HTML must be a string.');
	const scriptPath = path.posix.relative(path.posix.dirname(entryPath), hostBootstrapPath);
	const tag = `<script data-cocreate-host src="${scriptPath}"></script>`;
	const withoutExisting = html.replace(/<script\b(?=[^>]*\bdata-cocreate-host(?:\s|=|>))[^>]*>[\s\S]*?<\/script\s*>/gi, '');
	if (!/<head(?:\s[^>]*)?>/i.test(withoutExisting))
		throw new Error(`App entry ${entryPath} must contain a head element for the host configuration bootstrap.`);
	return withoutExisting.replace(/<head(?:\s[^>]*)?>/i, head => `${head}\n${tag}`);
}

export async function stageHostBootstrap({ stagingRoot, entryPath, html, host }) {
	const source = createHostBootstrapScript(host);
	if (source === null) return { html, scriptPath: null };
	const script = path.resolve(stagingRoot, ...hostBootstrapPath.split('/'));
	const relative = path.relative(stagingRoot, script);
	if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`))
		throw new Error('Host configuration bootstrap must remain inside the prepared application directory.');
	await fs.mkdir(path.dirname(script), { recursive: true });
	await fs.writeFile(script, source);
	return { html: injectHostBootstrap(html, entryPath), scriptPath: hostBootstrapPath };
}
