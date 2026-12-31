import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { prepareIcon } from '../scripts/ios/prepare-icon.mjs';
import { resolveWebAsset } from '../scripts/web-manifest.mjs';
import { loadArtworkConfig } from '../scripts/artwork-config.mjs';

const appsRoot = path.resolve(import.meta.dirname, '..');
const { config: demoArtworkConfig } = await loadArtworkConfig('./demo/CoCreate.icons.js', { cwd: appsRoot });
const configuredIcons = demoArtworkConfig.icons;

function pngHeader(width, height) {
	const header = Buffer.alloc(33);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
	header.writeUInt32BE(13, 8);
	header.write('IHDR', 12);
	header.writeUInt32BE(width, 16);
	header.writeUInt32BE(height, 20);
	header[24] = 8;
	header[25] = 6;
	return header;
}

async function writeResource(root, src, sizes) {
	const [width, height] = sizes.split('x').map(Number);
	const file = path.join(root, ...src.split('/'));
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, pngHeader(width, height));
	return file;
}

async function fixture(t, { icons, manifest, manifestPath = 'manifest.webmanifest', output = './generated artwork', appIcon } = {}) {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps manifest artwork with spaces-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const webRoot = path.join(appRoot, 'web');
	await fs.mkdir(webRoot, { recursive: true });
	const manifestLink = manifestPath ? `<link rel="manifest" href="${manifestPath}">` : '';
	await fs.writeFile(path.join(webRoot, 'index.html'), `<html><head>${manifestLink}</head><body></body></html>`);
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.2.3' }));
	const app = { appId: 'app.cocreate.manifestfixture', name: 'Manifest Fixture', version: '1.2.3', webDir: './web', entry: 'index.html' };
	if (appIcon) app.icon = appIcon;
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), `module.exports = ${JSON.stringify({ apps: app })};\n`);
	const outputDirectory = path.resolve(appRoot, output);
	if (icons !== undefined) {
		await fs.writeFile(path.join(appRoot, 'CoCreate.icons.js'), `module.exports = ${JSON.stringify({ source: './missing-master.png', output, icons })};\n`);
		await fs.mkdir(outputDirectory, { recursive: true });
	}
	if (manifestPath && manifest !== undefined) {
		const file = path.join(webRoot, ...manifestPath.split('/'));
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, JSON.stringify(manifest, null, 2) + '\n');
	}
	if (appIcon) await writeResource(webRoot, appIcon, '1024x1024');
	for (const icon of icons ?? []) await writeResource(outputDirectory, icon.src, icon.sizes);
	const bundlePath = path.join(appRoot, 'native.js');
	await fs.writeFile(bundlePath, 'native bridge fixture');
	return { appRoot, webRoot, outputDirectory, bundlePath, manifestPath };
}

async function prepare(value) {
	Config.clear();
	return prepareApp({
		configPath: path.join(value.appRoot, 'CoCreate.config.js'),
		repoRoot: appsRoot,
		bundlePath: value.bundlePath,
		outputDir: path.join(value.appRoot, 'prepared output')
	});
}

const compatibleInventory = [
	{ src: '192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
	{ src: '512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
	{ src: '512x512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable', background: '#ffffff' },
	{ src: 'monochrome/brand mark.png', sizes: '64x64', type: 'image/png', purpose: 'monochrome' },
	{ src: '180x180.png', sizes: '180x180', type: 'image/png' },
	{ src: '1024x1024.png', sizes: '1024x1024', type: 'image/png' },
	{ src: '432x432-foreground.png', sizes: '432x432', type: 'image/png', safeArea: '264px' },
	{ src: '16x16.png', sizes: '16x16', type: 'image/png' },
	{ src: '32x32.png', sizes: '32x32', type: 'image/png' },
	{ src: '48x48.png', sizes: '48x48', type: 'image/png' },
	{ src: '44x44.png', sizes: '44x44', type: 'image/png' },
	{ src: '150x150.png', sizes: '150x150', type: 'image/png' },
	{ src: '50x50.png', sizes: '50x50', type: 'image/png' },
	{ src: '63x63.png', sizes: '63x63', type: 'image/png' },
	{ src: '75x75.png', sizes: '75x75', type: 'image/png' },
	{ src: '100x100.png', sizes: '100x100', type: 'image/png' },
	{ src: '200x200.png', sizes: '200x200', type: 'image/png' },
	{ src: 'windows/Square44x44Logo.scale-100.png', sizes: '44x44', type: 'image/png' },
	{ src: 'store/300x300-microsoft-store.png', sizes: '300x300', type: 'image/png' }
];

test('adds only canonical web icons and explicit monochrome declarations without changing the original manifest', async t => {
	const original = {
		name: 'Web metadata', short_name: 'Fixture', description: 'Keep this', id: './app', start_url: './', scope: './',
		display: 'standalone', display_override: ['minimal-ui'], orientation: 'any', theme_color: '#123456',
		background_color: '#abcdef', screenshots: [{ src: 'screens/phone.png', sizes: '1080x1920', type: 'image/png' }],
		shortcuts: [{ name: 'Open', url: './open' }], custom_key: { untouched: true }, icons: []
	};
	const value = await fixture(t, { icons: compatibleInventory, output: './web/assets/images/icons', manifest: original });
	await fs.writeFile(path.join(value.appRoot, 'CoCreate.icons.js'), `module.exports = ${JSON.stringify({
		source: './missing-master.png', output: value.outputDirectory, icons: compatibleInventory
	})};\n`);
	const originalBytes = await fs.readFile(path.join(value.webRoot, value.manifestPath));
	const prepared = await prepare(value);
	const preparedManifestPath = path.join(prepared.output, value.manifestPath);
	const merged = JSON.parse(await fs.readFile(preparedManifestPath, 'utf8'));
	assert.deepEqual(await fs.readFile(path.join(value.webRoot, value.manifestPath)), originalBytes);
	assert.equal(merged.name, original.name);
	assert.equal(merged.short_name, original.short_name);
	assert.deepEqual(merged.screenshots, original.screenshots);
	assert.deepEqual(merged.shortcuts, original.shortcuts);
	assert.deepEqual(merged.custom_key, original.custom_key);
	assert.equal(JSON.stringify(merged).includes(value.appRoot), false);
	assert.deepEqual(merged.icons, [
		{ src: 'assets/images/icons/192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
		{ src: 'assets/images/icons/512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
		{ src: 'assets/images/icons/512x512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
		{ src: 'assets/images/icons/monochrome/brand%20mark.png', sizes: '64x64', type: 'image/png', purpose: 'monochrome' }
	]);
	for (const icon of merged.icons)
		assert.equal(await resolveWebAsset(prepared.output, value.manifestPath, icon.src),
			icon.src.split('/').map(segment => decodeURIComponent(segment)).join('/'));
	assert.equal(prepared.manifest.icon, 'assets/images/icons/512x512.png');
	assert.equal(prepared.manifest.maskableIcon, 'assets/images/icons/512x512.png');
});

test('preserves existing icons, deduplicates equivalent URLs, and keeps distinct equal-size resources', async t => {
	const icons = compatibleInventory.slice(0, 3);
	const originalIcons = [
		{ src: '/assets/images/icons/192x192.png?cache=1#top', sizes: '192x192', type: 'image/png', purpose: 'any' },
		{ src: './existing/other-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
		{ src: './assets/images/icons/512x512.png?version=1', sizes: '512x512', type: 'image/png', purpose: 'any' },
		{ src: 'https://cdn.example.test/remote.svg', sizes: 'any', type: 'image/svg+xml' }
	];
	const value = await fixture(t, {
		icons,
		output: './web/assets/images/icons',
		manifest: { name: 'Preserve', icons: originalIcons, screenshots: ['keep'], shortcuts: ['keep'], custom: 42 }
	});
	await writeResource(value.webRoot, 'existing/other-512.png', '512x512');
	const prepared = await prepare(value);
	const merged = JSON.parse(await fs.readFile(path.join(prepared.output, value.manifestPath), 'utf8'));
	assert.deepEqual(merged.icons.slice(0, originalIcons.length), originalIcons);
	assert.equal(merged.icons.filter(icon => icon.sizes === '192x192').length, 1);
	assert.equal(merged.icons.filter(icon => icon.sizes === '512x512').length, 3);
	assert.deepEqual(merged.screenshots, ['keep']);
	assert.deepEqual(merged.shortcuts, ['keep']);
	assert.equal(merged.custom, 42);
	assert.equal(merged.icons.some(icon => icon.src === 'https://cdn.example.test/remote.svg'), true);
	const firstBytes = await fs.readFile(path.join(prepared.output, value.manifestPath));
	await prepare(value);
	assert.deepEqual(await fs.readFile(path.join(prepared.output, value.manifestPath)), firstBytes);
});

test('uses manifest-relative encoded URLs for nested manifests and external staged artwork', async t => {
	const value = await fixture(t, {
		output: './generated artwork',
		manifestPath: 'nested/app manifest.webmanifest',
		manifest: { name: 'Nested', icons: [] },
		icons: [{ src: 'brand marks/mono mark.png', sizes: '64x64', type: 'image/png', purpose: 'monochrome' }]
	});
	await fs.writeFile(path.join(value.appRoot, 'CoCreate.icons.js'), `module.exports = ${JSON.stringify({
		source: './missing-master.png', output: value.outputDirectory,
		icons: [{ src: 'brand marks/mono mark.png', sizes: '64x64', type: 'image/png', purpose: 'monochrome' }]
	})};\n`);
	const prepared = await prepare(value);
	const manifest = JSON.parse(await fs.readFile(path.join(prepared.output, value.manifestPath), 'utf8'));
	assert.deepEqual(manifest.icons, [{
		src: '../_cocreate/artwork/brand%20marks/mono%20mark.png',
		sizes: '64x64', type: 'image/png', purpose: 'monochrome'
	}]);
	assert.equal(await resolveWebAsset(prepared.output, value.manifestPath, manifest.icons[0].src),
		'_cocreate/artwork/brand marks/mono mark.png');
});

test('full 70-resource inventory yields only its canonical standard and maskable web icons', async t => {
	const value = await fixture(t, {
		icons: configuredIcons,
		output: './web/assets/images/icons',
		manifest: { name: 'Full inventory', icons: [] }
	});
	const originalBytes = await fs.readFile(path.join(value.webRoot, value.manifestPath));
	const prepared = await prepare(value);
	const manifest = JSON.parse(await fs.readFile(path.join(prepared.output, value.manifestPath), 'utf8'));
	assert.equal(configuredIcons.length, 70);
	assert.equal(manifest.icons.length, 3);
	assert.deepEqual(manifest.icons, [
		{ src: 'assets/images/icons/192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
		{ src: 'assets/images/icons/512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
		{ src: 'assets/images/icons/512x512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
	]);
	for (const icon of manifest.icons) await resolveWebAsset(prepared.output, value.manifestPath, icon.src);
	assert.deepEqual(await fs.readFile(path.join(value.webRoot, value.manifestPath)), originalBytes);
	assert.equal(await fs.stat(path.join(prepared.output, '_cocreate/artwork')).then(() => true, () => false), false);
	assert.equal(configuredIcons.filter(icon => icon.safeArea !== undefined).length, 1);
	assert.equal(configuredIcons.filter(icon => icon.src.startsWith('windows/')).length, 53);
	assert.equal(configuredIcons.filter(icon => icon.src.startsWith('store/')).length, 1);
	assert.equal(configuredIcons.filter(icon => ['44x44.png', '150x150.png', '50x50.png', '63x63.png', '75x75.png', '100x100.png', '200x200.png'].includes(icon.src)).length, 7);
	assert.equal(configuredIcons.filter(icon => ['16x16.png', '32x32.png', '48x48.png'].includes(icon.src)).length, 3);
});

test('does not create a manifest or advertise absent resources', async t => {
	const absent = await fixture(t, { manifestPath: null, icons: compatibleInventory.slice(0, 2) });
	await fs.rm(path.join(absent.outputDirectory, '512x512.png'));
	const preparedAbsent = await prepare(absent);
	assert.equal(preparedAbsent.manifest.webManifest, undefined);
	assert.equal(await fs.stat(path.join(preparedAbsent.output, 'manifest.webmanifest')).then(() => true, () => false), false);

	const missing = await fixture(t, {
		icons: compatibleInventory.slice(0, 2), manifest: { name: 'Missing', custom: 'preserved' }
	});
	await fs.rm(path.join(missing.outputDirectory, '512x512.png'));
	const preparedMissing = await prepare(missing);
	const manifest = JSON.parse(await fs.readFile(path.join(preparedMissing.output, missing.manifestPath), 'utf8'));
	assert.deepEqual(manifest.icons, [{
		src: '_cocreate/artwork/192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any'
	}]);
	assert.equal(manifest.custom, 'preserved');
});

test('without an artwork inventory, existing manifest and application icon behavior is unchanged', async t => {
	const value = await fixture(t, {
		manifest: { name: 'No inventory', icons: [{ src: 'icons/1024.png', sizes: '1024x1024', type: 'image/png' }] },
		appIcon: 'assets/images/icons/explicit.png'
	});
	const original = await fs.readFile(path.join(value.webRoot, value.manifestPath));
	const prepared = await prepare(value);
	assert.deepEqual(await fs.readFile(path.join(prepared.output, value.manifestPath)), original);
	assert.deepEqual(prepared.manifest.icon, 'assets/images/icons/explicit.png');
	assert.equal(prepared.manifest.artwork, undefined);
});

test('shared manifest additions do not override an explicit apps.icon fallback', async t => {
	const value = await fixture(t, {
		icons: compatibleInventory.slice(0, 3),
		output: './web/assets/images/icons',
		manifest: { name: 'Explicit app icon', icons: [] },
		appIcon: 'assets/images/icons/explicit.png'
	});
	const prepared = await prepare(value);
	assert.deepEqual(prepared.manifest.icon, 'assets/images/icons/explicit.png');
	assert.equal(JSON.parse(await fs.readFile(path.join(prepared.output, value.manifestPath), 'utf8')).icons.length, 3);
	const settings = path.join(value.appRoot, 'ios-settings.json');
	const catalog = path.join(value.appRoot, 'ios catalog');
	await fs.writeFile(settings, JSON.stringify({ COCREATE_APPS_ASSETS: prepared.output, COCREATE_IOS_ASSET_CATALOG: catalog }));
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(path.join(catalog, 'AppIcon.appiconset/AppIcon.png')),
		await fs.readFile(path.join(value.webRoot, 'assets/images/icons/explicit.png')));
});
