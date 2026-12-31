import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { prepareAndroidLauncherArtwork } from '../scripts/android/prepare-launcher-artwork.mjs';
import { prepareIcon } from '../scripts/ios/prepare-icon.mjs';
import { prepareWindowsArtwork } from '../scripts/windows/prepare-artwork.mjs';
import { loadArtworkConfig } from '../scripts/artwork-config.mjs';

const appsRoot = path.resolve(import.meta.dirname, '..');
const { config: demoArtworkConfig } = await loadArtworkConfig('./demo/CoCreate.icons.js', { cwd: appsRoot });
const configuredIcons = demoArtworkConfig.icons;

function crc32(bytes) {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
	const name = Buffer.from(type);
	const checksum = Buffer.alloc(4);
	checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
	const length = Buffer.alloc(4);
	length.writeUInt32BE(data.length);
	return Buffer.concat([length, name, data, checksum]);
}

function png(width, height, marker) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8;
	header[9] = 2;
	const pixels = Buffer.alloc((width * 3 + 1) * height, marker);
	for (let row = 0; row < height; row++) pixels[row * (width * 3 + 1)] = 0;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))
	]);
}

async function fixture(t, { icons, output = './generated artwork', appName = 'Inventory App', manifestBackground = '#123456' } = {}) {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps artwork inventory app with spaces-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const webRoot = path.join(appRoot, 'web');
	await fs.mkdir(webRoot, { recursive: true });
	await fs.writeFile(path.join(webRoot, 'index.html'), '<html><head><link rel="manifest" href="manifest.webmanifest"></head></html>');
	await fs.writeFile(path.join(webRoot, 'manifest.webmanifest'), JSON.stringify({
		name: appName, ...(manifestBackground === null ? {} : { background_color: manifestBackground }), icons: []
	}));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.2.3' }));
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), `module.exports = ${JSON.stringify({ apps: {
		appId: 'app.cocreate.inventory', webDir: './web', entry: 'index.html'
	} })};\n`);
	const bundlePath = path.join(appRoot, 'native.js');
	await fs.writeFile(bundlePath, 'native bridge fixture');
	if (icons !== undefined) {
		await fs.writeFile(path.join(appRoot, 'CoCreate.icons.js'), `module.exports = ${JSON.stringify({
			source: './missing-master.png', output, icons
		})};\n`);
	}
	return { appRoot, webRoot, bundlePath, outputDirectory: path.resolve(appRoot, output) };
}

async function saveResource(directory, relative, bytes) {
	const filename = path.join(directory, ...relative.split('/'));
	await fs.mkdir(path.dirname(filename), { recursive: true });
	await fs.writeFile(filename, bytes);
	return bytes;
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

test('application preparation stages declared inventory from a relative output outside webDir without the master', async t => {
	const icons = [
		{ src: '432x432-foreground.png', sizes: '432x432', type: 'image/png', safeArea: '264px' },
		{ src: 'alternate-foreground.png', sizes: '432x432', type: 'image/png', safeArea: '260px' },
		{ src: '1024x1024.png', sizes: '1024x1024', type: 'image/png', background: '#ffffff' },
		{ src: 'alternate-1024.png', sizes: '1024x1024', type: 'image/png' },
		{ src: 'windows/Square44x44Logo.scale-100.png', sizes: '44x44', type: 'image/png' },
		{ src: 'windows/Square150x150Logo.scale-100.png', sizes: '150x150', type: 'image/png' },
		{ src: 'windows/StoreLogo.scale-100.png', sizes: '50x50', type: 'image/png' },
		{ src: 'other/44x44.png', sizes: '44x44', type: 'image/png' },
		{ src: '16x16.png', sizes: '16x16', type: 'image/png' }
	];
	const value = await fixture(t, { icons });
	const sourceBytes = new Map([
		['432x432-foreground.png', png(432, 432, 11)],
		['alternate-foreground.png', png(432, 432, 12)],
		['1024x1024.png', png(1024, 1024, 21)],
		['alternate-1024.png', png(1024, 1024, 22)],
		['windows/Square44x44Logo.scale-100.png', png(44, 44, 31)],
		['windows/Square150x150Logo.scale-100.png', png(150, 150, 32)],
		['windows/StoreLogo.scale-100.png', png(50, 50, 33)],
		['other/44x44.png', png(44, 44, 34)]
	]);
	for (const [src, bytes] of sourceBytes) await saveResource(value.outputDirectory, src, bytes);
	const previousChromium = process.env.CHROMIUM_PATH;
	const previousCanvas = process.env.COCREATE_CANVAS_PATH;
	process.env.CHROMIUM_PATH = path.join(value.appRoot, 'unavailable browser');
	process.env.COCREATE_CANVAS_PATH = path.join(value.appRoot, 'unavailable Canvas bundle');
	let prepared;
	try { prepared = await prepare(value); }
	finally {
		if (previousChromium === undefined) delete process.env.CHROMIUM_PATH;
		else process.env.CHROMIUM_PATH = previousChromium;
		if (previousCanvas === undefined) delete process.env.COCREATE_CANVAS_PATH;
		else process.env.COCREATE_CANVAS_PATH = previousCanvas;
	}

	assert.equal(await fs.stat(path.join(value.appRoot, 'missing-master.png')).then(() => true, () => false), false);
	assert.equal(prepared.manifest.artwork.icons.length, icons.length);
	assert.equal(prepared.manifest.artwork.icons[0].safeArea, '264px');
	assert.equal(prepared.manifest.artwork.icons[0].src, '432x432-foreground.png');
	assert.equal(prepared.manifest.artwork.icons[0].path, '_cocreate/artwork/432x432-foreground.png');
	assert.equal(JSON.stringify(prepared.manifest).includes(value.outputDirectory), false);
	assert.equal(prepared.manifest.webManifest, 'manifest.webmanifest');
	assert.deepEqual(await fs.readFile(path.join(prepared.output, 'manifest.webmanifest')),
		await fs.readFile(path.join(value.webRoot, 'manifest.webmanifest')));
	assert.deepEqual(JSON.parse(await fs.readFile(path.join(prepared.output, 'manifest.webmanifest'))).icons, []);
	for (const [src, bytes] of sourceBytes) {
		assert.deepEqual(await fs.readFile(path.join(prepared.output, '_cocreate/artwork', src)), bytes);
	}
	assert.equal(await fs.stat(path.join(prepared.output, '_cocreate/artwork/16x16.png')).then(() => true, () => false), false);

	const android = await prepareAndroidLauncherArtwork(prepared.output, path.join(value.appRoot, 'android resources'));
	assert.deepEqual(await fs.readFile(android.foregroundPath), sourceBytes.get('432x432-foreground.png'));
	assert.equal(android.backgroundColor, '#123456');

	const settingsPath = path.join(value.appRoot, 'ios-settings.json');
	const catalogPath = path.join(value.appRoot, 'ios catalog');
	await fs.writeFile(settingsPath, JSON.stringify({ COCREATE_APPS_ASSETS: prepared.output, COCREATE_IOS_ASSET_CATALOG: catalogPath }));
	await prepareIcon(settingsPath);
	assert.deepEqual(await fs.readFile(path.join(catalogPath, 'AppIcon.appiconset/AppIcon.png')), sourceBytes.get('1024x1024.png'));

	const windows = await prepareWindowsArtwork(prepared.output, path.join(value.appRoot, 'windows project'));
	assert.equal(windows.length, 3);
	assert.deepEqual(await fs.readFile(path.join(value.appRoot, 'windows project/Assets/Square44x44Logo.png')), sourceBytes.get('windows/Square44x44Logo.scale-100.png'));
	assert.deepEqual(await fs.readFile(path.join(value.appRoot, 'windows project/Assets/Square150x150Logo.png')), sourceBytes.get('windows/Square150x150Logo.scale-100.png'));
	assert.deepEqual(await fs.readFile(path.join(value.appRoot, 'windows project/Assets/StoreLogo.png')), sourceBytes.get('windows/StoreLogo.scale-100.png'));
});

test('applications without CoCreate.icons.js retain existing preparation behavior', async t => {
	const value = await fixture(t);
	const prepared = await prepare(value);
	assert.equal(prepared.manifest.artwork, undefined);
	assert.equal(prepared.manifest.webManifest, 'manifest.webmanifest');
});

test('absolute artwork output paths are staged as relative prepared resources', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps artwork absolute output-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const outputDirectory = path.join(appRoot, 'artwork outside web');
	const value = await fixture(t, { output: outputDirectory, icons: [
		{ src: '1024x1024.png', sizes: '1024x1024', type: 'image/png' }
	] });
	await fs.mkdir(outputDirectory, { recursive: true });
	const bytes = png(1024, 1024, 41);
	await saveResource(outputDirectory, '1024x1024.png', bytes);
	const prepared = await prepare(value);
	assert.equal(prepared.manifest.artwork.icons[0].path, '_cocreate/artwork/1024x1024.png');
	assert.deepEqual(await fs.readFile(path.join(prepared.output, prepared.manifest.artwork.icons[0].path)), bytes);
});

test('prepared artwork inside webDir is reused and external artwork remains self-contained', async t => {
	const resources = new Map();
	for (const [index, declaration] of configuredIcons.entries()) {
		const [width, height] = declaration.sizes.split('x').map(Number);
		resources.set(declaration.src, png(width, height, index + 1));
	}
	const scenarios = [
		{ name: 'nested relative', output: './web/assets/images/icons', internal: true, native: true },
		{ name: 'equal to webDir', output: './web', internal: true, native: true },
		{ name: 'nested absolute', output: './web/assets/absolute artwork', absolute: true, internal: true },
		{ name: 'external absolute', output: './generated artwork', absolute: true, native: true },
		{ name: 'similar directory prefix', output: './web-artwork' }
	];
	const nativeOutputs = [];
	for (const scenario of scenarios) {
		const value = await fixture(t, { icons: configuredIcons, output: scenario.output });
		const configuredOutput = scenario.absolute ? value.outputDirectory : scenario.output;
		await fs.writeFile(path.join(value.appRoot, 'CoCreate.icons.js'), `module.exports = ${JSON.stringify({
			source: './missing-master.png', output: configuredOutput, icons: configuredIcons
		})};\n`);
		for (const [src, bytes] of resources) await saveResource(value.outputDirectory, src, bytes);
		const prepared = await prepare(value);
		assert.equal(prepared.manifest.artwork.icons.length, 70, scenario.name);
		for (const declaration of configuredIcons) {
			const outputRelative = scenario.internal
				? path.relative(value.webRoot, value.outputDirectory).split(path.sep).join('/')
				: undefined;
			const expectedPath = scenario.internal
				? path.posix.join(outputRelative, declaration.src)
				: path.posix.join('_cocreate/artwork', declaration.src);
			const item = prepared.manifest.artwork.icons.find(icon => icon.src === declaration.src);
			assert.equal(item.path, expectedPath, `${scenario.name}: ${declaration.src}`);
			assert.deepEqual(await fs.readFile(path.join(prepared.output, item.path)), resources.get(declaration.src));
		}
		const artworkStage = path.join(prepared.output, '_cocreate/artwork');
		if (scenario.internal) {
			assert.equal(await fs.stat(artworkStage).then(() => true, () => false), false, scenario.name);
		} else {
			assert.equal(await fs.stat(path.join(artworkStage, '432x432-foreground.png')).then(() => true, () => false), true, scenario.name);
		}
		if (scenario.native) {
			const nativeRoot = path.join(value.appRoot, 'native outputs');
			const android = await prepareAndroidLauncherArtwork(prepared.output, path.join(nativeRoot, 'android'));
			const iosSettings = path.join(value.appRoot, 'ios-settings.json');
			const iosCatalog = path.join(nativeRoot, 'ios catalog');
			await fs.writeFile(iosSettings, JSON.stringify({
				COCREATE_APPS_ASSETS: prepared.output, COCREATE_IOS_ASSET_CATALOG: iosCatalog
			}));
			await prepareIcon(iosSettings);
			const windows = await prepareWindowsArtwork(prepared.output, path.join(nativeRoot, 'windows'));
			const outputs = [
				[android.foregroundPath, '432x432-foreground.png'],
				[path.join(iosCatalog, 'AppIcon.appiconset/AppIcon.png'), '1024x1024.png'],
				...windows.map(item => [
					path.join(nativeRoot, 'windows/Assets', item.destination),
					configuredIcons.find(declaration => item.source.endsWith(declaration.src)).src
				])
			];
			for (const [file, src] of outputs) assert.deepEqual(await fs.readFile(file), resources.get(src), `${scenario.name}: ${src}`);
			nativeOutputs.push(outputs.map(([file]) => path.basename(file)));
		}
	}
	assert.deepEqual(nativeOutputs[0], nativeOutputs[1]);
	assert.deepEqual(nativeOutputs[0], nativeOutputs[2]);
});

test('Android uses a declared maskable background when the web manifest has none', async t => {
	const value = await fixture(t, { manifestBackground: null, icons: [
		{ src: '432x432-foreground.png', sizes: '432x432', type: 'image/png', safeArea: '264px' },
		{ src: '512x512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable', background: '#aabbcc' }
	] });
	await saveResource(value.outputDirectory, '432x432-foreground.png', png(432, 432, 42));
	const prepared = await prepare(value);
	const android = await prepareAndroidLauncherArtwork(prepared.output, path.join(value.appRoot, 'android resources'));
	assert.equal(android.backgroundColor, '#aabbcc');
});

test('missing optional inventory files do not prevent preparation and invalid present configs fail clearly', async t => {
	const value = await fixture(t, { icons: [
		{ src: 'unrelated/missing.png', sizes: '16x16', type: 'image/png' }
	] });
	const prepared = await prepare(value);
	assert.equal(prepared.manifest.artwork.icons[0].path, '_cocreate/artwork/unrelated/missing.png');
	assert.equal(await fs.stat(path.join(prepared.output, prepared.manifest.artwork.icons[0].path)).then(() => true, () => false), false);

	const missingInternal = await fixture(t, { output: './web/assets/images/icons', icons: [
		{ src: 'unrelated/missing.png', sizes: '16x16', type: 'image/png' }
	] });
	await fs.mkdir(missingInternal.outputDirectory, { recursive: true });
	const missingPrepared = await prepare(missingInternal);
	assert.equal(missingPrepared.manifest.artwork.icons[0].path, '_cocreate/artwork/unrelated/missing.png');
	assert.equal(await fs.stat(path.join(missingPrepared.output, '_cocreate/artwork/unrelated/missing.png')).then(() => true, () => false), false);

	const invalid = await fixture(t);
	await fs.writeFile(path.join(invalid.appRoot, 'CoCreate.icons.js'), 'export default { icons: ;');
	Config.clear();
	await assert.rejects(prepareApp({
		configPath: path.join(invalid.appRoot, 'CoCreate.config.js'), repoRoot: appsRoot,
		bundlePath: invalid.bundlePath, outputDir: path.join(invalid.appRoot, 'invalid output')
	}), /Could not load artwork configuration/);
});

test('unsafe and symlink-escaping artwork resources are rejected', async t => {
	for (const [src, expected] of [
		['../outside.png', /escapes webDir/],
		['/outside.png', /src must be relative/],
		['link.png', /must not use symlinks/]
	]) {
		const value = await fixture(t, { icons: [{ src, sizes: '1024x1024', type: 'image/png' }] });
		await fs.mkdir(value.outputDirectory, { recursive: true });
		if (src === 'link.png') {
			const outside = path.join(value.appRoot, 'outside.png');
			await fs.writeFile(outside, png(1024, 1024, 51));
			await fs.symlink(outside, path.join(value.outputDirectory, src));
		}
		await assert.rejects(prepare(value), expected);
	}
});

test('selected iOS inventory resources retain existing PNG signature and dimension validation', async t => {
	for (const [bytes, expected] of [
		[png(512, 512, 61), /actual dimensions are 512x512/],
		[Buffer.from('not a PNG'), /valid PNG header/]
	]) {
		const value = await fixture(t, { icons: [{ src: '1024x1024.png', sizes: '1024x1024', type: 'image/png' }] });
		await saveResource(value.outputDirectory, '1024x1024.png', bytes);
		const prepared = await prepare(value);
		const settingsPath = path.join(value.appRoot, 'ios-settings.json');
		const catalogPath = path.join(value.appRoot, 'ios catalog');
		await fs.writeFile(settingsPath, JSON.stringify({ COCREATE_APPS_ASSETS: prepared.output, COCREATE_IOS_ASSET_CATALOG: catalogPath }));
		await assert.rejects(prepareIcon(settingsPath), expected);
	}
});
