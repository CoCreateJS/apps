import fs from 'node:fs/promises';
import path from 'node:path';
import Config from '@cocreate/config';
import { resolveAppPaths } from './config-path.mjs';
import { optionalText, packageAuthorName, resolveApplicationMetadata } from './application-metadata.mjs';
import { discoverWebManifest, readWebManifest, resolveAppEntry } from './web-manifest.mjs';

const promptItems = {
	apps: { prompt: false },
	host: { prompt: 'Application backend host: ' },
	'apps.scope': { prompt: false }, 'apps.start_url': { prompt: false }, 'apps.id': { prompt: false }, 'apps.output': { prompt: false },
	'apps.version': { prompt: false }, 'apps.name': { prompt: false }, 'apps.short_name': { prompt: false }, 'apps.description': { prompt: false },
	'apps.icons': { prompt: false }, 'apps.theme_color': { prompt: false }, 'apps.background_color': { prompt: false }, 'apps.display': { prompt: false },
	'apps.orientation': { prompt: false }, 'apps.categories': { prompt: false }, 'apps.publisher': { prompt: false },
	'apps.publisherDisplayName': { prompt: false }, 'apps.icon': { prompt: false }, 'apps.capabilities': { prompt: false },
	'apps.nativeAuthorization': { prompt: false }, 'apps.allowedOrigins': { prompt: false },
	'apps.chrome': { prompt: false }, 'apps.android': { prompt: false }, 'apps.ios': { prompt: false }, 'apps.windows': { prompt: false }
};

function within(root, target) {
	const relative = path.relative(root, target);
	return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function requiredText(value, name) {
	if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value))
		throw new Error(`Apps: Required configuration "${name}" could not be resolved.`);
	return value.trim();
}

function resolveHost(value, explicitId) {
	const host = requiredText(value, 'host');
	if (host.includes(',')) throw new Error('Apps: Configured host is ambiguous; application identity requires one hostname.');
	let url;
	try { url = /^[a-z][a-z\d+.-]*:\/\//i.test(host) ? new URL(host) : new URL(`https://${host}`); }
	catch { throw new Error('Apps: Configured host must be a valid hostname with an optional port.'); }
	if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || !url.hostname || url.username || url.password ||
		url.pathname !== '/' || url.search || url.hash)
		throw new Error('Apps: Configured host must contain one hostname and optional port, without credentials, path, query, or fragment.');
	const id = explicitId === undefined ? `${url.hostname}.app` : requiredText(explicitId, 'apps.id');
	if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/.test(id))
		throw new Error('Apps: Application identity must contain dot-separated letters, digits, or hyphens.');
	return { host, hostname: url.hostname, id };
}

function decodedPath(pathname) {
	if (/%(?![\da-f]{2})/i.test(pathname)) throw new Error('Apps: Starting URL contains malformed URL encoding.');
	return pathname.split('/').map(segment => {
		let decoded;
		try { decoded = decodeURIComponent(segment); }
		catch { throw new Error('Apps: Starting URL contains malformed URL encoding.'); }
		if (/[\\/\u0000-\u001f\u007f]/.test(decoded)) throw new Error('Apps: Starting URL contains an invalid path segment.');
		return decoded;
	}).join('/');
}

async function resolveConfiguredStart(projectRoot, scope, value) {
	if (typeof value !== 'string' || !value.trim() || /[\\\u0000-\u001f\u007f]/.test(value))
		throw new Error('Apps: apps.start_url must be a nonempty local URL path.');
	value = value.trim();
	if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) throw new Error('Apps: apps.start_url must be a local URL path.');
	const suffixIndex = value.search(/[?#]/);
	const pathname = suffixIndex < 0 ? value : value.slice(0, suffixIndex);
	const suffix = suffixIndex < 0 ? '' : value.slice(suffixIndex);
	if (!pathname) throw new Error('Apps: apps.start_url requires a path.');
	const decoded = decodedPath(pathname);
	const projectCandidate = pathname.startsWith('/') ? undefined : path.resolve(projectRoot, decoded);
	const candidate = pathname.startsWith('/') ? path.resolve(scope, `.${decoded}`)
		: projectCandidate && within(scope, projectCandidate) ? projectCandidate : path.resolve(scope, decoded);
	if (!within(scope, candidate)) throw new Error('Apps: Starting document is outside the application source scope.');
	let real;
	try { real = await fs.realpath(candidate); }
	catch (error) {
		if (error.code === 'ENOENT') throw new Error(`Apps: Starting document "${value}" does not exist under the application source scope.`);
		throw error;
	}
	if (!within(scope, real)) throw new Error('Apps: Starting document is outside the application source scope.');
	if ((await fs.stat(real)).isDirectory()) real = path.join(real, 'index.html');
	return resolveAppEntry(scope, `${path.relative(scope, real).split(path.sep).join('/')}${suffix}`);
}

async function initialEntry(projectRoot, scope, startURL) {
	if (startURL !== undefined) return resolveConfiguredStart(projectRoot, scope, startURL);
	try {
		const stat = await fs.stat(path.join(scope, 'index.html'));
		if (!stat.isFile()) throw new Error(`Apps: Starting document "index.html" within "${scope}" is not a file.`);
		return await resolveAppEntry(scope, 'index.html');
	} catch (error) {
		if (error.code === 'ENOENT') return undefined;
		throw error;
	}
}

async function discoverManifest(scope, entry) {
	let conventional;
	try { conventional = await readWebManifest(scope, 'index.html', 'manifest.webmanifest'); }
	catch (error) { if (error.code !== 'ENOENT') throw error; }
	let linked;
	if (entry) linked = await discoverWebManifest(scope, entry.path,
		await fs.readFile(path.join(scope, ...entry.path.split('/')), 'utf8'));
	if (conventional && linked && conventional.path !== linked.path)
		throw new Error(`Apps: Conflicting web manifests were found at "${conventional.path}" and "${linked.path}".`);
	const result = linked ?? conventional;
	if (!result)
		throw new Error(`Apps: Unable to resolve a required web manifest within "${scope}". Add manifest.webmanifest or a valid entry HTML manifest link.`);
	return result;
}

function resolveMetadata(apps, webManifest, configPath) {
	const resolved = resolveApplicationMetadata(apps, configPath, webManifest);
	const metadata = { name: resolved.name, description: resolved.description, version: resolved.version };
	for (const key of ['short_name', 'icons', 'theme_color', 'background_color', 'display', 'orientation', 'categories', 'lang', 'dir']) {
		const value = apps[key] ?? webManifest.manifest[key];
		if (value !== undefined) metadata[key] = structuredClone(value);
	}
	if (apps.publisher !== undefined) metadata.publisher = optionalText(apps.publisher, 'publisher');
	const publisherDisplayName = apps.publisherDisplayName === undefined
		? packageAuthorName(resolved.packageMetadata?.author)
		: optionalText(apps.publisherDisplayName, 'publisher display name');
	if (publisherDisplayName !== undefined) metadata.publisherDisplayName = publisherDisplayName;
	if (apps.icon !== undefined) metadata.icon = structuredClone(apps.icon);
	return metadata;
}

/** Normalize one application definition after Config resolves project values. */
export async function normalizeApplicationDefinition({ config, projectRoot = process.cwd(), configPath } = {}) {
	if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Apps: Resolved Config must be an object.');
	const apps = config.apps;
	if (!apps || typeof apps !== 'object' || Array.isArray(apps)) throw new Error('Apps: Configuration must contain an apps object.');
	projectRoot = await fs.realpath(path.resolve(projectRoot));
	configPath ??= path.join(projectRoot, 'CoCreate.config.js');
	const resolvedHost = resolveHost(config.host, apps.id);
	const scopeValue = apps.scope ?? './src/';
	if (typeof scopeValue !== 'string' || !scopeValue.trim() || /[\u0000-\u001f\u007f]/.test(scopeValue))
		throw new Error('Apps: apps.scope must be a nonempty filesystem path.');
	const selectedScope = path.resolve(projectRoot, scopeValue);
	let scope;
	try { scope = await fs.realpath(selectedScope); }
	catch (error) {
		if (error.code === 'ENOENT') throw new Error(`Apps: Application source scope "${scopeValue}" does not exist (resolved to "${selectedScope}"). Set apps.scope to the intended source directory.`);
		throw error;
	}
	if (!(await fs.stat(scope)).isDirectory()) throw new Error(`Apps: Application source scope "${scopeValue}" is not a directory.`);

	const candidate = await initialEntry(projectRoot, scope, apps.start_url);
	const webManifest = await discoverManifest(scope, candidate);
	let entry;
	if (apps.start_url !== undefined) entry = candidate;
	else {
		try { entry = await resolveAppEntry(scope, undefined, webManifest); }
		catch (error) {
			if (/entry file does not exist/i.test(error.message))
				throw new Error(`Apps: Starting document from the web manifest does not exist within application source scope "${scope}".`);
			throw error;
		}
	}
	if (!entry) throw new Error('Apps: Starting document could not be resolved.');
	const entryFile = path.join(scope, ...entry.path.split('/'));
	let entryStat;
	try { entryStat = await fs.stat(entryFile); }
	catch (error) {
		if (error.code === 'ENOENT') throw new Error(`Apps: Starting document "${entry.path}" does not exist within the application source scope.`);
		throw error;
	}
	if (!entryStat.isFile()) throw new Error(`Apps: Starting document "${entry.path}" is not a file.`);
	const entryManifest = await discoverWebManifest(scope, entry.path, await fs.readFile(entryFile, 'utf8'));
	if (entryManifest && entryManifest.path !== webManifest.path)
		throw new Error(`Apps: Conflicting web manifests were found at "${webManifest.path}" and "${entryManifest.path}".`);

	const outputValue = apps.output ?? './apps/';
	if (typeof outputValue !== 'string' || !outputValue.trim() || /[\u0000-\u001f\u007f]/.test(outputValue))
		throw new Error('Apps: apps.output must be a nonempty filesystem path.');
	const outputRoot = path.resolve(projectRoot, outputValue);
	if (within(scope, outputRoot))
		throw new Error(`Apps: Output directory "${outputValue}" is inside the application source scope and could be packaged as source. Choose a disjoint apps.output.`);

	const platforms = {};
	for (const platform of ['chrome', 'android', 'ios', 'windows']) {
		const value = apps[platform] ?? {};
		if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Apps: apps.${platform} must be an object.`);
		platforms[platform] = structuredClone(value);
	}
	return {
		host: resolvedHost.host,
		hostname: resolvedHost.hostname,
		id: resolvedHost.id,
		configPath: path.resolve(configPath),
		projectRoot,
		sourceScope: scope,
		sourceScopeRelative: path.relative(projectRoot, scope) || '.',
		webManifest: {
			path: webManifest.path,
			filesystemPath: path.join(scope, ...webManifest.path.split('/')),
			navigationScope: webManifest.manifest.scope,
			contents: structuredClone(webManifest.manifest)
		},
		start: { url: entry.entry, path: entry.path, filesystemPath: entryFile },
		metadata: resolveMetadata(apps, webManifest, configPath),
		outputRoot,
		platforms,
		capabilities: apps.capabilities,
		nativeAuthorization: apps.nativeAuthorization,
		allowedOrigins: apps.allowedOrigins
	};
}

/** Resolve Config once from the consuming project's current working directory. */
export async function resolveApplicationDefinition({ configPath, cwd = process.env.INIT_CWD || process.cwd(), packageRoot } = {}) {
	const paths = resolveAppPaths(configPath, { cwd, packageRoot });
	const config = await Config.prompt(promptItems, true, false, paths.configPath);
	return normalizeApplicationDefinition({ config, projectRoot: paths.appRoot, configPath: paths.configPath });
}
