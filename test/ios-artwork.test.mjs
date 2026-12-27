import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { prepareIcon } from '../scripts/ios/prepare-icon.mjs';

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

function png(width, height, marker = 0) {
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header[8] = 8; header[9] = 2;
	const pixels = Buffer.alloc((width * 3 + 1) * height, marker & 255);
	for (let row = 0; row < height; row++) pixels[row * (width * 3 + 1)] = 0;
	return Buffer.concat([
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
		chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))
	]);
}

async function fixture(t) {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-artwork-'));
	t.after(() => fs.rm(temp, { recursive: true, force: true }));
	const web = path.join(temp, 'web');
	const output = path.join(temp, 'build/Assets.xcassets');
	const settings = path.join(temp, 'build/settings.json');
	await fs.mkdir(web, { recursive: true });
	return { temp, web, output, settings };
}

async function configure(web, settings, app, output) {
	await fs.writeFile(path.join(web, 'app.json'), JSON.stringify(app));
	await fs.mkdir(path.dirname(settings), { recursive: true });
	await fs.writeFile(settings, JSON.stringify({ COCREATE_APPS_ASSETS: web, COCREATE_IOS_ASSET_CATALOG: output }));
}

function iconPath(output) {
	return path.join(output, 'AppIcon.appiconset/AppIcon.png');
}

test('stages canonical 1024 PNG byte-for-byte with the existing universal AppIcon metadata', async t => {
	const { web, output, settings } = await fixture(t);
	const bytes = png(1024, 1024, 71);
	await fs.mkdir(path.join(web, 'assets/images/icons'), { recursive: true });
	await fs.writeFile(path.join(web, 'assets/images/icons/1024x1024.png'), bytes);
	await configure(web, settings, { appId: 'com.example.icon' }, output);
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), bytes);
	assert.deepEqual(JSON.parse(await fs.readFile(path.join(output, 'AppIcon.appiconset/Contents.json'))), {
		images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
		info: { author: 'xcode', version: 1 }
	});
});

test('prefers exact any-purpose manifest artwork resolved relative to its nested manifest', async t => {
	const { web, output, settings } = await fixture(t);
	const selected = png(1024, 1024, 19);
	await fs.mkdir(path.join(web, 'nested/icons'), { recursive: true });
	await fs.writeFile(path.join(web, 'nested/icons/app.png'), selected);
	await fs.writeFile(path.join(web, 'legacy.png'), png(1024, 1024, 20));
	await fs.writeFile(path.join(web, 'nested/icons.webmanifest'), JSON.stringify({
		icons: [
			{ src: 'missing.png', sizes: '1024x1024', type: 'image/png', purpose: 'maskable' },
			{ src: 'icons/app.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }
		],
		screenshots: [{ src: 'missing-store-shot.png', sizes: '1024x500', type: 'image/png' }]
	}));
	await configure(web, settings, { icon: 'legacy.png', webManifest: 'nested/icons.webmanifest' }, output);
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), selected);
});

test('uses an exact-size legacy icon and falls back to canonical artwork for incompatible legacy icons', async t => {
	const { web, output, settings } = await fixture(t);
	const legacy = png(1024, 1024, 45);
	await fs.writeFile(path.join(web, 'legacy.png'), legacy);
	await configure(web, settings, { icon: 'legacy.png' }, output);
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), legacy);

	const canonical = png(1024, 1024, 88);
	await fs.mkdir(path.join(web, 'assets/images/icons'), { recursive: true });
	await fs.writeFile(path.join(web, 'assets/images/icons/1024x1024.png'), canonical);
	await fs.writeFile(path.join(web, 'legacy.png'), png(512, 512));
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), canonical);
});

test('fails for missing, wrong-size, unsupported, or malformed required artwork and removes stale catalog contents', async t => {
	const { web, output, settings } = await fixture(t);
	await fs.mkdir(path.join(output, 'AppIcon.appiconset'), { recursive: true });
	await fs.writeFile(iconPath(output), 'old app artwork');
	await configure(web, settings, { appId: 'com.example.icon' }, output);
	await assert.rejects(prepareIcon(settings), /Required manifest resource \/assets\/images\/icons\/1024x1024\.png/);
	await assert.rejects(fs.access(iconPath(output)), { code: 'ENOENT' });

	const canonicalPath = path.join(web, 'assets/images/icons/1024x1024.png');
	await fs.mkdir(path.dirname(canonicalPath), { recursive: true });
	await fs.writeFile(canonicalPath, png(512, 512));
	await assert.rejects(prepareIcon(settings), /actual dimensions are 512x512/);
	await fs.writeFile(canonicalPath, Buffer.from('not PNG'));
	await assert.rejects(prepareIcon(settings), /valid PNG header/);
});

test('rejects unsafe and symlinked manifest artwork without needing unrelated resources', async t => {
	const { web, output, settings } = await fixture(t);
	await fs.mkdir(path.join(web, 'nested'), { recursive: true });
	await fs.writeFile(path.join(web, 'nested/link.png'), png(1024, 1024));
	await fs.symlink(path.join(web, 'nested/link.png'), path.join(web, 'nested/symlink.png'));
	await fs.writeFile(path.join(web, 'nested/icons.webmanifest'), JSON.stringify({
		icons: [{ src: 'symlink.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }]
	}));
	await configure(web, settings, { webManifest: 'nested/icons.webmanifest' }, output);
	await assert.rejects(prepareIcon(settings), /must not use symlinks/);

	await fs.writeFile(path.join(web, 'nested/icons.webmanifest'), JSON.stringify({
		icons: [{ src: '../../outside.png', sizes: '1024x1024', type: 'image/png', purpose: 'any' }]
	}));
	await assert.rejects(prepareIcon(settings), /escapes webDir/);
});

test('repeated catalog preparation replaces prior application artwork', async t => {
	const { temp, web, output, settings } = await fixture(t);
	await fs.mkdir(path.join(web, 'assets/images/icons'), { recursive: true });
	const canonicalPath = path.join(web, 'assets/images/icons/1024x1024.png');
	const first = png(1024, 1024, 1);
	await fs.writeFile(canonicalPath, first);
	await configure(web, settings, { appId: 'com.example.first' }, output);
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), first);

	const secondWeb = path.join(temp, 'second-web');
	await fs.mkdir(path.join(secondWeb, 'assets/images/icons'), { recursive: true });
	const second = png(1024, 1024, 2);
	await fs.writeFile(path.join(secondWeb, 'assets/images/icons/1024x1024.png'), second);
	await configure(secondWeb, settings, { appId: 'com.example.second' }, output);
	await prepareIcon(settings);
	assert.deepEqual(await fs.readFile(iconPath(output)), second);
	assert.deepEqual(JSON.parse(await fs.readFile(path.join(output, 'AppIcon.appiconset/Contents.json'))).images, [
		{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }
	]);
});
