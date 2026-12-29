import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareWindowsArtwork } from '../scripts/windows/prepare-artwork.mjs';

const root = path.resolve(import.meta.dirname, '..');
const sizes = [44, 50, 63, 75, 100, 150, 200];

function png(width, height, marker = 0) {
	const image = Buffer.alloc(33, marker);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(image);
	image.writeUInt32BE(13, 8);
	image.write('IHDR', 12, 'ascii');
	image.writeUInt32BE(width, 16);
	image.writeUInt32BE(height, 20);
	return image;
}

async function fixture(t) {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-windows-artwork-'));
	t.after(() => fs.rm(temp, { recursive: true, force: true }));
	const web = path.join(temp, 'web');
	const project = path.join(temp, 'package');
	await fs.mkdir(path.join(web, 'assets/images/icons'), { recursive: true });
	await fs.mkdir(project, { recursive: true });
	return { web, project };
}

async function appJson(web, value = {}) {
	await fs.writeFile(path.join(web, 'app.json'), JSON.stringify(value));
}

test('stages exact canonical Windows base and optional StoreLogo resources byte-for-byte', async t => {
	const { web, project } = await fixture(t);
	const originals = new Map();
	for (const size of sizes) {
		const bytes = png(size, size, size);
		const name = `${size}x${size}.png`;
		originals.set(size, bytes);
		await fs.writeFile(path.join(web, 'assets/images/icons', name), bytes);
	}
	await appJson(web);
	const staged = await prepareWindowsArtwork(web, project);
	assert.deepEqual(staged.map(item => item.destination), [
		'Square44x44Logo.png', 'Square150x150Logo.png', 'StoreLogo.png',
		'StoreLogo.scale-125.png', 'StoreLogo.scale-150.png',
		'StoreLogo.scale-200.png', 'StoreLogo.scale-400.png'
	]);
	const destinations = ['Square44x44Logo.png', 'StoreLogo.png', 'StoreLogo.scale-125.png',
		'StoreLogo.scale-150.png', 'StoreLogo.scale-200.png', 'Square150x150Logo.png', 'StoreLogo.scale-400.png'];
	for (const [index, size] of [44, 50, 63, 75, 100, 150, 200].entries()) {
		assert.deepEqual(await fs.readFile(path.join(project, 'Assets', destinations[index])), originals.get(size));
	}
});

test('prefers exact compatible manifest declarations and resolves them relative to the manifest', async t => {
	const { web, project } = await fixture(t);
	await fs.mkdir(path.join(web, 'nested/marks'), { recursive: true });
	const chosen = png(44, 44, 201);
	await fs.writeFile(path.join(web, 'nested/marks/44.png'), chosen);
	await fs.writeFile(path.join(web, 'assets/images/icons/150x150.png'), png(150, 150));
	await fs.writeFile(path.join(web, 'assets/images/icons/50x50.png'), png(50, 50));
	await fs.writeFile(path.join(web, 'nested/icons.webmanifest'), JSON.stringify({
		icons: [
			{ src: 'marks/wrong-size.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: 'marks/44.png', sizes: '44x44', type: 'image/png', purpose: 'any' }
		]
	}));
	await appJson(web, { webManifest: 'nested/icons.webmanifest' });
	await prepareWindowsArtwork(web, project);
	assert.deepEqual(await fs.readFile(path.join(project, 'Assets/Square44x44Logo.png')), chosen);
});

test('uses a legacy explicit icon only when its actual PNG dimensions exactly match', async t => {
	const { web, project } = await fixture(t);
	const icon = png(44, 44, 91);
	await fs.writeFile(path.join(web, 'legacy.png'), icon);
	await fs.writeFile(path.join(web, 'assets/images/icons/150x150.png'), png(150, 150));
	await fs.writeFile(path.join(web, 'assets/images/icons/50x50.png'), png(50, 50));
	await appJson(web, { icon: 'legacy.png' });
	await prepareWindowsArtwork(web, project);
	assert.deepEqual(await fs.readFile(path.join(project, 'Assets/Square44x44Logo.png')), icon);
});

test('does not require optional scales and clears stale optional outputs on repeated preparation', async t => {
	const { web, project } = await fixture(t);
	for (const size of [44, 50, 150]) await fs.writeFile(path.join(web, `assets/images/icons/${size}x${size}.png`), png(size, size));
	await fs.mkdir(path.join(project, 'Assets'), { recursive: true });
	await fs.writeFile(path.join(project, 'Assets/StoreLogo.scale-400.png'), 'stale prior app');
	await appJson(web);
	const staged = await prepareWindowsArtwork(web, project);
	assert.equal(staged.length, 3);
	await assert.rejects(fs.access(path.join(project, 'Assets/StoreLogo.scale-400.png')), { code: 'ENOENT' });
});

test('fails clearly when a required canonical base resource is missing', async t => {
	const { web, project } = await fixture(t);
	await appJson(web);
	await assert.rejects(prepareWindowsArtwork(web, project), /Required manifest resource \/assets\/images\/icons\/44x44\.png/);
});

test('rejects missing required, malformed, mismatched and unsafe artwork while ignoring unrelated resources', async t => {
	const { web, project } = await fixture(t);
	await appJson(web, { webManifest: 'icons.webmanifest' });
	await fs.writeFile(path.join(web, 'icons.webmanifest'), JSON.stringify({
		icons: [
			{ src: 'not-44.png', sizes: '44x44', type: 'image/png', purpose: 'any' },
			{ src: 'unsafe.png', sizes: '50x50', type: 'image/png', purpose: 'any' }
		],
		screenshots: [{ src: 'missing-store-shot.png', sizes: '1024x500', type: 'image/png' }]
	}));
	await fs.writeFile(path.join(web, 'not-44.png'), png(45, 45));
	await fs.writeFile(path.join(web, 'unsafe.png'), png(44, 44));
	await fs.symlink(path.join(web, 'unsafe.png'), path.join(web, 'link.png'));
	await fs.writeFile(path.join(web, 'icons.webmanifest'), JSON.stringify({
		icons: [{ src: 'link.png', sizes: '44x44', type: 'image/png', purpose: 'any' }]
	}));
	await assert.rejects(prepareWindowsArtwork(web, project), /must not use symlinks/);
	await fs.writeFile(path.join(web, 'icons.webmanifest'), JSON.stringify({
		icons: [{ src: 'not-44.png', sizes: '44x44', type: 'image/png', purpose: 'any' }]
	}));
	const canonical = png(44, 44, 44);
	await fs.writeFile(path.join(web, 'assets/images/icons/44x44.png'), canonical);
	await fs.writeFile(path.join(web, 'assets/images/icons/50x50.png'), png(50, 50));
	await fs.writeFile(path.join(web, 'assets/images/icons/150x150.png'), png(150, 150));
	await prepareWindowsArtwork(web, project);
	assert.deepEqual(await fs.readFile(path.join(project, 'Assets/Square44x44Logo.png')), canonical);
	await fs.rm(path.join(web, 'assets/images/icons/44x44.png'));
	await fs.writeFile(path.join(web, 'assets/images/icons/44x44.png'), png(45, 45));
	await assert.rejects(prepareWindowsArtwork(web, project), /actual dimensions are 45x45/);
	await fs.writeFile(path.join(web, 'assets/images/icons/44x44.png'), Buffer.from('not an image'));
	await assert.rejects(prepareWindowsArtwork(web, project), /valid PNG header/);
	await fs.writeFile(path.join(web, 'icons.webmanifest'), JSON.stringify({
		icons: [{ src: '../outside.png', sizes: '44x44', type: 'image/png', purpose: 'any' }]
	}));
	await assert.rejects(prepareWindowsArtwork(web, project), /escapes webDir/);
});

test('falls back from wrong-format or wrong-size manifest entries to the canonical exact resource', async t => {
	const { web, project } = await fixture(t);
	const canonical = png(44, 44, 44);
	await fs.writeFile(path.join(web, 'wrong.png'), png(88, 88));
	await fs.writeFile(path.join(web, 'assets/images/icons/44x44.png'), canonical);
	await fs.writeFile(path.join(web, 'assets/images/icons/50x50.png'), png(50, 50));
	await fs.writeFile(path.join(web, 'assets/images/icons/150x150.png'), png(150, 150));
	await fs.writeFile(path.join(web, 'icons.webmanifest'), JSON.stringify({
		icons: [{ src: 'wrong.png', sizes: '44x44', type: 'image/jpeg', purpose: 'any' }]
	}));
	await appJson(web, { webManifest: 'icons.webmanifest' });
	await prepareWindowsArtwork(web, project);
	assert.deepEqual(await fs.readFile(path.join(project, 'Assets/Square44x44Logo.png')), canonical);
});

test('Windows packaging stages artwork in Node and no longer invokes System.Drawing', async () => {
	const build = await fs.readFile(path.join(root, 'scripts/windows/build.ps1'), 'utf8');
	const prepare = await fs.readFile(path.join(root, 'scripts/windows/prepare-package.ps1'), 'utf8');
	assert.match(build, /prepare-artwork\.mjs/);
	assert.match(build, /Windows package artwork preparation failed/);
	assert.doesNotMatch(prepare, /System\.Drawing|DrawImage|DrawString|New-Object.*Bitmap/);
	assert.match(prepare, /Identity\.Name = \$PackageIdentityName/);
	assert.match(prepare, /Identity\.Version = \$PackageVersion/);
});
