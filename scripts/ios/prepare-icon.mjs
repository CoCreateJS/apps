import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveManifestResource, resolvePreparedArtwork, resolveWebAsset, selectManifestResources, selectPreparedArtwork } from '../web-manifest.mjs';

function iosArtwork(app) {
	const candidates = selectPreparedArtwork(app, {
		sizes: '1024x1024', purpose: 'any', type: 'image/png', icon: true
	}).filter(icon => icon.safeArea === undefined && !/(?:^|\/)windows(?:\/|$)/i.test(icon.src));
	const preferred = candidates.filter(icon => path.posix.basename(icon.src) === '1024x1024.png');
	const selected = preferred.length ? preferred : candidates;
	if (selected.length > 1) throw new Error(`Ambiguous CoCreate.icons.js iOS artwork declarations: ${selected.map(icon => icon.src).join(', ')}`);
	return selected[0];
}

export async function createAssetCatalog(catalogPath) {
	const iconSet = path.join(catalogPath, 'AppIcon.appiconset');
	await fs.rm(catalogPath, { recursive: true, force: true });
	await fs.mkdir(iconSet, { recursive: true });
	await fs.writeFile(path.join(iconSet, 'Contents.json'), JSON.stringify({
		images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
		info: { author: 'xcode', version: 1 }
	}, null, 2) + '\n');
	return path.join(iconSet, 'AppIcon.png');
}

async function prepareIcon(settingsPath) {
	const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
	const output = await createAssetCatalog(settings.COCREATE_IOS_ASSET_CATALOG);
	const webRoot = settings.COCREATE_APPS_ASSETS;
	if (typeof webRoot !== 'string' || !webRoot) throw new Error('iOS AppIcon preparation requires COCREATE_APPS_ASSETS.');
	const app = JSON.parse(await fs.readFile(path.join(webRoot, 'app.json'), 'utf8'));
	if (!app || typeof app !== 'object' || Array.isArray(app)) throw new Error('Prepared app.json must be an object.');
	let manifestPath;
	let manifest;
	if (app.webManifest !== undefined) {
		if (typeof app.webManifest !== 'string' || !app.webManifest.trim()) throw new Error('Prepared app.json webManifest must be a nonempty path when provided.');
		manifestPath = await resolveWebAsset(webRoot, 'app.json', app.webManifest);
		manifest = JSON.parse(await fs.readFile(path.join(webRoot, manifestPath), 'utf8'));
	}
	const dimensions = { width: 1024, height: 1024 };
	const candidates = selectManifestResources(manifest?.icons, {
		sizes: '1024x1024', purpose: 'any', type: 'image/png', icon: true
	}).map(resource => [manifestPath, resource]);
	if (typeof app.icon === 'string' && app.icon.trim()) candidates.push(['app.json', { src: app.icon, type: 'image/png' }]);
	let icon;
	for (const [from, resource] of candidates) {
		icon = await resolveManifestResource(webRoot, from, resource, { type: 'image/png', dimensions });
		if (icon) break;
	}
	if (!icon) {
		const declared = iosArtwork(app);
		if (declared) icon = await resolvePreparedArtwork(webRoot, declared, { required: true, type: 'image/png', dimensions });
	}
	icon ||= await resolveManifestResource(webRoot, 'app.json', {
		src: '/assets/images/icons/1024x1024.png', sizes: '1024x1024', type: 'image/png'
	}, { required: true, type: 'image/png', dimensions });
	await fs.copyFile(path.join(webRoot, icon.path), output);
	return settings.COCREATE_IOS_ASSET_CATALOG;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (!process.argv[2]) throw new Error('Usage: prepare-icon.mjs <iOS build metadata.json>');
		console.log(await prepareIcon(process.argv[2]));
	} catch (error) {
		console.error(`iOS icon preparation failed: ${error.message}`);
		process.exitCode = 1;
	}
}

export { prepareIcon };
