import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Config from '@cocreate/config';
import { resolveAppPaths } from '../config-path.mjs';
import { loadArtworkConfig } from '../artwork-config.mjs';
import { resolveApplicationMetadata } from '../application-metadata.mjs';
import { discoverWebManifest, resolveAppEntry, resolveManifestResource, resolveWebAsset } from '../web-manifest.mjs';

const appsPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appIdPattern = /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/;
const iconSizes = new Set([16, 32, 48, 128, 192, 256, 512]);
export const defaultServiceWorkerPath = 'service-worker.js';
const defaultChromeConfig = {
	sidePanel: { openPanelOnActionClick: true },
	manifest: {}
};

function isRecord(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneJsonValue(value, location = 'apps.chrome.manifest', seen = new WeakSet()) {
	if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
	if (typeof value === 'number' && Number.isFinite(value)) return value;
	if (Array.isArray(value)) {
		if (seen.has(value)) throw new Error(`${location} must not contain circular values.`);
		seen.add(value);
		const result = value.map((item, index) => cloneJsonValue(item, `${location}[${index}]`, seen));
		seen.delete(value);
		return result;
	}
	if (isRecord(value)) {
		if (seen.has(value)) throw new Error(`${location} must not contain circular values.`);
		seen.add(value);
		const result = {};
		for (const [key, item] of Object.entries(value)) {
			if (['__proto__', 'constructor', 'prototype'].includes(key))
				throw new Error(`${location} contains unsupported property ${key}.`);
			result[key] = cloneJsonValue(item, `${location}.${key}`, seen);
		}
		seen.delete(value);
		return result;
	}
	throw new Error(`${location} must contain only JSON-compatible values.`);
}

export function mergeChromeManifest(defaults, overrides) {
	if (overrides === undefined) return cloneJsonValue(defaults);
	if (!isRecord(overrides)) throw new Error('apps.chrome.manifest must be an object.');
	const merge = (base, override, location) => {
		if (Array.isArray(override) || !isRecord(override)) return cloneJsonValue(override, location);
		const result = isRecord(base) ? cloneJsonValue(base, location) : {};
		for (const [key, value] of Object.entries(override)) {
			if (['__proto__', 'constructor', 'prototype'].includes(key))
				throw new Error(`${location} contains unsupported property ${key}.`);
			result[key] = isRecord(value) && isRecord(result[key])
				? merge(result[key], value, `${location}.${key}`)
				: cloneJsonValue(value, `${location}.${key}`);
		}
		return result;
	};
	return merge(defaults, overrides, 'apps.chrome.manifest');
}

export function resolveChromeOrigin(host) {
	if (host === undefined || host === null || host === '') return undefined;
	if (typeof host !== 'string' || !host.trim()) throw new Error('Configured host must be a nonempty hostname or HTTP, HTTPS, WS, or WSS URL.');
	const value = host.trim();
	if (value.includes(',')) throw new Error('Configured host must resolve to one host for Chrome resource URLs.');
	let url;
	try {
		if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
			url = new URL(value);
			if (url.protocol === 'ws:') url.protocol = 'http:';
			else if (url.protocol === 'wss:') url.protocol = 'https:';
		} else {
			const authorityHost = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.split(':', 1)[0];
			const localHost = authorityHost === 'localhost' || authorityHost.endsWith('.localhost') ||
				authorityHost === '::1' || authorityHost === '0.0.0.0' || /^127\./.test(authorityHost);
			url = new URL(`${localHost ? 'http' : 'https'}://${value}`);
		}
	}
	catch { throw new Error('Configured host must be a valid hostname or HTTP, HTTPS, WS, or WSS URL.'); }
	if (!['http:', 'https:'].includes(url.protocol))
		throw new Error('Configured host URL must use HTTP, HTTPS, WS, or WSS.');
	if (url.username || url.password || !url.hostname || url.pathname !== '/' || url.search || url.hash)
		throw new Error('Configured host must contain only a hostname and optional port, without credentials, path, query, or fragment.');
	return url.origin;
}

function resolveSidePanelSettings(value) {
	if (!isRecord(value)) throw new Error('apps.chrome.sidePanel must be an object.');
	const unknown = Object.keys(value).filter(key => key !== 'openPanelOnActionClick');
	if (unknown.length) throw new Error(`apps.chrome.sidePanel contains unsupported setting(s): ${unknown.join(', ')}.`);
	if (value.openPanelOnActionClick !== undefined && typeof value.openPanelOnActionClick !== 'boolean')
		throw new Error('apps.chrome.sidePanel.openPanelOnActionClick must be a boolean.');
	return { ...value };
}

function chromeVersion(version) {
	if (typeof version !== 'string') throw new Error('Resolved application version must be a Chrome-compatible version string.');
	const parts = version.split('.');
	if (parts.length < 1 || parts.length > 4 || parts.some(part => !/^(?:0|[1-9]\d*)$/.test(part) || Number(part) > 65535) ||
		parts.every(part => Number(part) === 0))
		throw new Error(`Resolved application version ${JSON.stringify(version)} is not valid for a Chrome extension manifest.`);
	return version;
}

function validPackagePath(value) {
	if (typeof value !== 'string' || !value.trim() || value.startsWith('/') || value.includes('\\') ||
		/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) return false;
	const pathname = value.split(/[?#]/, 1)[0];
	if (!pathname) return false;
	return pathname.split('/').every(segment => {
		try {
			const decoded = decodeURIComponent(segment);
			return !['..', '.'].includes(decoded) && !/[\\/:\u0000-\u001f\u007f]/.test(decoded);
		} catch { return false; }
	});
}

function validHostPermission(value) {
	if (value === '<all_urls>' || value === 'file:///*') return true;
	const match = /^(https?|ftp|\*):\/\/([^/]+)\/.*$/.exec(value);
	if (!match) return false;
	const host = match[2];
	if (host === '*') return true;
	const hostname = host.startsWith('*.') ? host.slice(2) : host;
	if (!hostname || hostname.includes('*') || hostname.includes('@')) return false;
	try {
		const url = new URL(`${match[1] === '*' ? 'https' : match[1]}://${hostname}/`);
		return Boolean(url.hostname) && !url.username && !url.password;
	} catch { return false; }
}

export function validateChromeManifest(manifest) {
	if (!isRecord(manifest)) throw new Error('Generated Chrome manifest must be an object.');
	if (manifest.manifest_version !== 3) throw new Error('Chrome manifest_version must be 3.');
	if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 75)
		throw new Error('Chrome manifest name must be a nonblank string of at most 75 characters.');
	if (typeof manifest.description !== 'string' || !manifest.description.trim() || manifest.description.length > 132)
		throw new Error('Chrome manifest description must be a nonblank string of at most 132 characters.');
	if (manifest.short_name !== undefined && (typeof manifest.short_name !== 'string' || !manifest.short_name.trim() || manifest.short_name.length > 12))
		throw new Error('Chrome manifest short_name must be a nonblank string of at most 12 characters.');
	chromeVersion(manifest.version);
	if (!isRecord(manifest.action)) throw new Error('Chrome manifest action must be an object.');
	if (!isRecord(manifest.side_panel) || !validPackagePath(manifest.side_panel.default_path))
		throw new Error('Chrome manifest side_panel.default_path must be a relative packaged HTML path.');
	if (!isRecord(manifest.background) || !validPackagePath(manifest.background.service_worker))
		throw new Error('Chrome manifest background.service_worker must be a relative packaged script path.');
	for (const key of ['permissions', 'optional_permissions']) {
		if (manifest[key] !== undefined && (!Array.isArray(manifest[key]) || manifest[key].some(value => typeof value !== 'string' || !value.trim())))
			throw new Error(`Chrome manifest ${key} must be an array of nonempty permission strings.`);
	}
	for (const key of ['host_permissions', 'optional_host_permissions']) {
		if (manifest[key] !== undefined && (!Array.isArray(manifest[key]) || manifest[key].some(value => typeof value !== 'string' || !validHostPermission(value))))
			throw new Error(`Chrome manifest ${key} must contain valid host match patterns.`);
	}
	if (manifest.icons !== undefined) {
		if (!isRecord(manifest.icons)) throw new Error('Chrome manifest icons must be an object keyed by image size.');
		for (const [size, source] of Object.entries(manifest.icons)) {
			if (!/^[1-9]\d*$/.test(size) || !validPackagePath(source))
				throw new Error('Chrome manifest icons must map positive integer sizes to relative packaged image paths.');
		}
	}
	if (manifest.action.default_popup !== undefined && !validPackagePath(manifest.action.default_popup))
		throw new Error('Chrome manifest action.default_popup must be a relative packaged HTML path.');
	if (manifest.action.default_title !== undefined && (typeof manifest.action.default_title !== 'string' || !manifest.action.default_title.trim()))
		throw new Error('Chrome manifest action.default_title must be a nonblank string.');
	if (manifest.action.default_icon !== undefined) {
		if (!isRecord(manifest.action.default_icon) || Object.entries(manifest.action.default_icon).some(([size, source]) =>
			!/^[1-9]\d*$/.test(size) || !validPackagePath(source)))
			throw new Error('Chrome manifest action.default_icon must map positive integer sizes to relative packaged image paths.');
	}
	if (manifest.background.type !== undefined && !['classic', 'module'].includes(manifest.background.type))
		throw new Error('Chrome manifest background.type must be classic or module.');
	return manifest;
}

async function addCompatibleIcons(webRoot, webManifest) {
	const candidates = [];
	if (Array.isArray(webManifest?.manifest?.icons)) {
		for (const resource of webManifest.manifest.icons) candidates.push({ resource, from: webManifest.path });
	}
	const artworkConfigPath = path.join(path.dirname(webRoot), 'CoCreate.icons.js');
	try {
		await fs.access(artworkConfigPath);
		const { config, outputDirectory } = await loadArtworkConfig(artworkConfigPath);
		if (!Array.isArray(config.icons)) throw new Error(`Artwork configuration requires a non-empty icons array: ${artworkConfigPath}`);
		const outputRelative = typeof outputDirectory === 'string' ? path.relative(webRoot, outputDirectory) : undefined;
		if (outputRelative !== undefined && outputRelative !== '..' && !outputRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(outputRelative)) {
			for (const resource of config.icons) {
				const purpose = resource?.purpose === undefined ? ['any'] : String(resource.purpose).trim().split(/\s+/);
				if (resource?.safeArea !== undefined || !purpose.includes('any') || /(?:^|[\\/])windows(?:[\\/]|$)/i.test(resource?.src || '')) continue;
				candidates.push({ resource, from: path.posix.join(outputRelative.split(path.sep).join('/'), 'icons.json') });
			}
		}
	} catch (error) {
		if (error.code !== 'ENOENT' && !String(error.message).includes('not found in the invoking application directory')) throw error;
	}
	const selected = new Map();
	for (const { resource, from } of candidates) {
		if (!resource || typeof resource.src !== 'string' || typeof resource.sizes !== 'string' ||
			/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(resource.src.trim())) continue;
		const purpose = resource.purpose === undefined ? ['any'] : typeof resource.purpose === 'string' ? resource.purpose.trim().split(/\s+/) : [];
		if (!purpose.includes('any')) continue;
		for (const size of resource.sizes.trim().split(/\s+/)) {
			const match = /^(\d+)x(\d+)$/.exec(size);
			if (!match || match[1] !== match[2]) continue;
			const dimension = Number(match[1]);
			if (!iconSizes.has(dimension) || selected.has(dimension)) continue;
			const resolved = await resolveManifestResource(webRoot, from, resource, {
				type: 'image/png', dimensions: { width: dimension, height: dimension }
			});
			if (resolved) selected.set(dimension, resolved.path);
		}
	}
	return Object.fromEntries([...selected.entries()].sort(([left], [right]) => left - right).map(([size, source]) => [String(size), source]));
}

export async function resolveChromeManifest({ configPath, cwd, packageRoot = appsPackageRoot } = {}) {
	const appPaths = resolveAppPaths(configPath, { cwd, packageRoot });
	const { apps, host } = await Config.prompt({ apps: {}, host: {} }, true, false, appPaths.configPath);
	if (!apps || !isRecord(apps)) throw new Error('Application configuration requires an apps object.');
	const config = apps;
	if (typeof config.appId !== 'string' || !appIdPattern.test(config.appId)) throw new Error('App configuration requires a valid apps.appId.');
	if (typeof config.webDir !== 'string' || !config.webDir.trim()) throw new Error('Packaged Chrome applications require apps.webDir.');
	const appChrome = config.chrome === undefined ? {} : config.chrome;
	if (!isRecord(appChrome)) throw new Error('apps.chrome must be an object when configured.');
	const chromeConfig = {
		...defaultChromeConfig,
		...appChrome,
		origin: resolveChromeOrigin(host),
		sidePanel: resolveSidePanelSettings(appChrome.sidePanel === undefined ? defaultChromeConfig.sidePanel : appChrome.sidePanel)
	};
	if (chromeConfig.manifest === undefined) chromeConfig.manifest = {};
	if (!isRecord(chromeConfig.manifest)) throw new Error('apps.chrome.manifest must be an object.');

	const webRoot = await fs.realpath(path.resolve(appPaths.appRoot, config.webDir));
	const discovery = await resolveAppEntry(webRoot, config.entry);
	const discoveryHTML = await fs.readFile(path.join(webRoot, discovery.path), 'utf8');
	const webManifest = await discoverWebManifest(webRoot, discovery.path, discoveryHTML);
	const resolvedEntry = await resolveAppEntry(webRoot, config.entry, webManifest);
	const metadata = resolveApplicationMetadata(config, appPaths.configPath, webManifest);
	const iconSources = await addCompatibleIcons(webRoot, webManifest);
	const defaultIcons = Object.fromEntries(Object.keys(iconSources).map(size => [size, `dist/icons/${size}.png`]));
	const defaults = {
		manifest_version: 3,
		name: metadata.name,
		description: metadata.description,
		version: chromeVersion(metadata.version),
		action: { default_title: metadata.name },
		permissions: ['sidePanel', 'storage'],
		side_panel: { default_path: resolvedEntry.entry },
		background: { service_worker: defaultServiceWorkerPath },
		...(Object.keys(defaultIcons).length ? { icons: defaultIcons } : {}),
		...(chromeConfig.origin ? { host_permissions: [`${chromeConfig.origin}/*`] } : {})
	};
	const manifest = validateChromeManifest(mergeChromeManifest(defaults, chromeConfig.manifest));
	if (manifest.background.service_worker === defaultServiceWorkerPath &&
		chromeConfig.manifest.background?.service_worker === undefined) {
		try { await resolveWebAsset(webRoot, 'index.html', defaultServiceWorkerPath); }
		catch (error) {
			if (error.code === 'ENOENT')
				throw new Error(`Chrome packaging requires the application root service worker: ${defaultServiceWorkerPath}.`);
			throw error;
		}
	}
	if (chromeConfig.origin && !manifest.host_permissions?.includes(`${chromeConfig.origin}/*`))
		throw new Error(`Chrome manifest host_permissions must include ${chromeConfig.origin}/* for the configured host.`);
	const chromeIcons = Object.fromEntries(Object.entries(iconSources)
		.filter(([size]) => chromeConfig.manifest.icons?.[size] === undefined && manifest.icons?.[size] === defaultIcons[size])
		.map(([size, source]) => [size, { source, path: defaultIcons[size] }]));
	return {
		manifest,
		chromeIcons,
		applicationHost: host,
		chromeConfig: { origin: chromeConfig.origin, sidePanel: chromeConfig.sidePanel },
		manifestOverrides: chromeConfig.manifest,
		source: { webRoot, entryPath: resolvedEntry.path, webManifestPath: webManifest?.path },
		app: { appId: config.appId, entry: resolvedEntry.entry, output: config.output, ...metadata },
		appPaths
	};
}

export async function generateChromeManifest({ configPath, cwd, packageRoot: selectedPackageRoot = appsPackageRoot, outputDir } = {}) {
	const resolved = await resolveChromeManifest({ configPath, cwd, packageRoot: selectedPackageRoot });
	const outputDirectory = path.resolve(resolved.appPaths.appRoot,
		outputDir ?? process.env.COCREATE_CHROME_BUILD_DIR ?? path.join('build', resolved.app.appId, 'chrome'));
	await fs.mkdir(outputDirectory, { recursive: true });
	const output = path.join(outputDirectory, 'manifest.json');
	await fs.writeFile(output, JSON.stringify(resolved.manifest, null, 2) + '\n');
	return { ...resolved, output };
}

async function main() {
	let configPath;
	let outputDir;
	const args = process.argv.slice(2);
	for (let index = 0; index < args.length; index++) {
		const option = args[index];
		const value = args[++index];
		if (!value || !['--config', '--output'].includes(option)) throw new Error('Usage: manifest.mjs [--config <application-config-path>] [--output <chrome-build-directory>]');
		if (option === '--config') {
			if (configPath !== undefined) throw new Error('The --config option may be supplied only once.');
			configPath = value;
		} else {
			if (outputDir !== undefined) throw new Error('The --output option may be supplied only once.');
			outputDir = value;
		}
	}
	console.log((await generateChromeManifest({ configPath, outputDir })).output);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try { await main(); }
	catch (error) {
		console.error(`Chrome manifest generation failed: ${error.message}`);
		process.exitCode = 1;
	}
}
