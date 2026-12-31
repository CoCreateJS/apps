import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveManifestResource, resolvePreparedArtwork, resolveWebAsset, selectManifestResources, selectPreparedArtwork } from '../web-manifest.mjs';

const resources = [
	{ width: 44, height: 44, destination: 'Square44x44Logo.png', required: true },
	{ width: 150, height: 150, destination: 'Square150x150Logo.png', required: true },
	{ width: 50, height: 50, destination: 'StoreLogo.png', required: true },
	{ width: 63, height: 63, destination: 'StoreLogo.scale-125.png' },
	{ width: 75, height: 75, destination: 'StoreLogo.scale-150.png' },
	{ width: 100, height: 100, destination: 'StoreLogo.scale-200.png' },
	{ width: 200, height: 200, destination: 'StoreLogo.scale-400.png' }
];

function windowsInventoryNames(destination) {
	if (destination === 'Square44x44Logo.png') return ['windows/Square44x44Logo.scale-100.png', 'windows/Square44x44Logo.png'];
	if (destination === 'Square150x150Logo.png') return ['windows/Square150x150Logo.scale-100.png', 'windows/Square150x150Logo.png'];
	if (destination === 'StoreLogo.png') return ['windows/StoreLogo.scale-100.png', 'windows/StoreLogo.png'];
	return [`windows/${destination}`];
}

function windowsInventoryArtwork(app, resource) {
	const candidates = selectPreparedArtwork(app, {
		sizes: `${resource.width}x${resource.height}`, purpose: 'any', type: 'image/png', icon: true
	}).filter(icon => windowsInventoryNames(resource.destination).some(name =>
		icon.src === name || icon.src.endsWith('/' + name)));
	for (const name of windowsInventoryNames(resource.destination)) {
		const exact = candidates.filter(icon => icon.src === name || icon.src.endsWith('/' + name));
		if (exact.length) {
			if (exact.length > 1) throw new Error(`Ambiguous CoCreate.icons.js Windows artwork declarations for ${resource.destination}: ${exact.map(icon => icon.src).join(', ')}`);
			return exact[0];
		}
	}
	return undefined;
}

async function resolveArtwork(webRoot, app, webManifestPath, manifest, resource) {
	const dimensions = { width: resource.width, height: resource.height };
	const size = `${resource.width}x${resource.height}`;
	const declared = selectManifestResources(manifest?.icons, {
		sizes: size, purpose: 'any', type: 'image/png', icon: true
	});
	const candidates = [
		...declared.map(value => [webManifestPath, value]),
		...(typeof app.icon === 'string' && app.icon.trim()
			? [['app.json', { src: app.icon, type: 'image/png' }]] : [])
	];
	for (const [from, candidate] of candidates) {
		const resolved = await resolveManifestResource(webRoot, from, candidate, { type: 'image/png', dimensions });
		if (resolved) return resolved;
	}
	const inventory = windowsInventoryArtwork(app, resource);
	if (inventory) {
		const resolved = await resolvePreparedArtwork(webRoot, inventory, {
			required: resource.required === true,
			type: 'image/png',
			dimensions
		});
		if (resolved) return resolved;
	}
	const canonical = {
		src: `/assets/images/icons/${size}.png`,
		sizes: size,
		type: 'image/png'
	};
	return resolveManifestResource(webRoot, 'app.json', canonical, {
		required: resource.required === true,
		type: 'image/png',
		dimensions
	});
}

export async function prepareWindowsArtwork(webRoot, projectDir) {
	const app = JSON.parse(await fs.readFile(path.join(webRoot, 'app.json'), 'utf8'));
	if (!app || typeof app !== 'object' || Array.isArray(app)) throw new Error('Prepared app.json must be an object.');
	let webManifestPath;
	let manifest;
	if (app?.webManifest !== undefined) {
		if (typeof app.webManifest !== 'string' || !app.webManifest.trim()) {
			throw new Error('Prepared app.json webManifest must be a nonempty path when provided.');
		}
		webManifestPath = await resolveWebAsset(webRoot, 'app.json', app.webManifest);
		manifest = JSON.parse(await fs.readFile(path.join(webRoot, webManifestPath), 'utf8'));
	}

	const assets = path.join(projectDir, 'Assets');
	await fs.mkdir(assets, { recursive: true });
	const destinations = resources.map(resource => resource.destination);
	await Promise.all(destinations.map(name => fs.rm(path.join(assets, name), { force: true })));

	const staged = [];
	for (const resource of resources) {
		const resolved = await resolveArtwork(webRoot, app, webManifestPath, manifest, resource);
		if (!resolved) continue;
		const destination = path.join(assets, resource.destination);
		await fs.copyFile(path.join(webRoot, resolved.path), destination);
		staged.push({ source: resolved.path, destination: resource.destination, width: resource.width, height: resource.height });
	}
	return staged;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv.length !== 4) throw new Error('Usage: prepare-artwork.mjs <prepared-web-directory> <windows-project-directory>');
		const staged = await prepareWindowsArtwork(process.argv[2], process.argv[3]);
		console.log(`Staged ${staged.length} Windows package artwork resources.`);
	} catch (error) {
		console.error(`Windows package artwork preparation failed: ${error.message}`);
		process.exitCode = 1;
	}
}
