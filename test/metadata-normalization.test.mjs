import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';

const appsRoot = path.resolve(import.meta.dirname, '..');

async function fixture(t, { apps = {}, manifest = { name: 'Manifest App', description: 'Manifest description' }, packageJSON = { version: '4.5.6' }, includeAppId = true } = {}) {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-metadata-normalization-'));
	t.after(() => fs.rm(directory, { recursive: true, force: true }));
	const webDirectory = path.join(directory, 'site');
	await fs.mkdir(webDirectory, { recursive: true });
	const entry = manifest === null
		? '<html><head></head></html>'
		: '<html><head><link rel="manifest" href="manifest.webmanifest"></head></html>';
	await fs.writeFile(path.join(webDirectory, 'index.html'), entry);
	if (manifest !== null) await fs.writeFile(path.join(webDirectory, 'manifest.webmanifest'), JSON.stringify(manifest));
	if (packageJSON !== null) {
		const contents = typeof packageJSON === 'string' ? packageJSON : JSON.stringify(packageJSON);
		await fs.writeFile(path.join(directory, 'package.json'), contents);
	}
	const appConfig = { webDir: './site', entry: 'index.html', ...apps };
	if (includeAppId && apps.appId === undefined) appConfig.appId = 'app.cocreate.metadata';
	if (!includeAppId) delete appConfig.appId;
	const configPath = path.join(directory, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: appConfig })};\n`);
	const bundlePath = path.join(directory, 'native.js');
	await fs.writeFile(bundlePath, 'native bootstrap');
	return { directory, webDirectory, configPath, bundlePath, outputDir: path.join(directory, 'prepared') };
}

async function prepare(value, { repoRoot = value.directory } = {}) {
	Config.clear();
	return prepareApp({ configPath: value.configPath, repoRoot, bundlePath: value.bundlePath, outputDir: value.outputDir });
}

test('fully explicit metadata remains authoritative and does not require package.json', async t => {
	const value = await fixture(t, {
		apps: { name: 'Explicit app', version: '1.2.3', description: 'Explicit description', publisherDisplayName: 'Explicit publisher' },
		manifest: null,
		packageJSON: '{ malformed package metadata'
	});
	const { manifest } = await prepare(value, { repoRoot: appsRoot });
	assert.equal(manifest.name, 'Explicit app');
	assert.equal(manifest.version, '1.2.3');
	assert.equal(manifest.description, 'Explicit description');
	assert.equal(manifest.publisherDisplayName, 'Explicit publisher');
	assert.deepEqual(manifest.capabilities, []);
	assert.deepEqual(manifest.nativeAuthorization, []);
	assert.deepEqual(manifest.allowedOrigins, []);
});

test('local manifest name and description plus application package version supply defaults', async t => {
	const icons = [
		{ src: '/assets/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
		{ src: '/assets/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
		{ src: '/assets/icons/512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
	];
	const value = await fixture(t, { manifest: { name: 'Manifest App', description: 'Manifest description', icons } });
	for (const [name, dimension] of [['192.png', 192], ['512.png', 512], ['512-maskable.png', 512]]) {
		const bytes = Buffer.alloc(33);
		Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
		bytes.writeUInt32BE(13, 8);
		bytes.write('IHDR', 12);
		bytes.writeUInt32BE(dimension, 16);
		bytes.writeUInt32BE(dimension, 20);
		const file = path.join(value.webDirectory, 'assets/icons', name);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, bytes);
	}
	const { manifest } = await prepare(value, { repoRoot: appsRoot });
	assert.equal(manifest.name, 'Manifest App');
	assert.equal(manifest.description, 'Manifest description');
	assert.equal(manifest.version, '4.5.6');
	assert.equal(manifest.webManifest, 'manifest.webmanifest');
	assert.equal(manifest.icon, 'assets/icons/512.png');
	assert.equal(manifest.maskableIcon, 'assets/icons/512-maskable.png');
	assert.deepEqual(manifest.capabilities, []);
	assert.deepEqual(manifest.nativeAuthorization, []);
});

test('explicit name, description, and version override manifest and package metadata', async t => {
	const value = await fixture(t, { apps: { name: 'Override', description: 'Override description', version: '9.8.7', publisherDisplayName: 'Explicit publisher' }, packageJSON: { name: 'Package app', description: 'Package description', version: '4.5.6', author: 'Package author' } });
	const { manifest } = await prepare(value);
	assert.equal(manifest.name, 'Override');
	assert.equal(manifest.description, 'Override description');
	assert.equal(manifest.version, '9.8.7');
	assert.equal(manifest.publisherDisplayName, 'Explicit publisher');
});

test('package name and description provide fallbacks after manifest metadata', async t => {
	const packageJSON = { name: 'Package app', description: 'Package description', version: '4.5.6' };
	const packageFallback = await fixture(t, { manifest: { icons: [] }, packageJSON });
	const preparedFallback = await prepare(packageFallback);
	assert.equal(preparedFallback.manifest.name, 'Package app');
	assert.equal(preparedFallback.manifest.description, 'Package description');

	const descriptionFallback = await fixture(t, { apps: { name: 'Explicit name' }, manifest: { name: 'Manifest name' }, packageJSON });
	assert.equal((await prepare(descriptionFallback)).manifest.description, 'Package description');
});

test('package author string supplies publisher display name without email or URL details', async t => {
	const value = await fixture(t, {
		apps: { name: 'Explicit app' },
		manifest: { name: 'Manifest app', description: 'Manifest description' },
		packageJSON: { version: '4.5.6', author: 'CoCreate <support@cocreatejs.com> (https://cocreatejs.com)' }
	});
	const { manifest } = await prepare(value);
	assert.equal(manifest.publisherDisplayName, 'CoCreate');
	assert.equal(manifest.publisher, undefined);
});

test('package author object supplies publisher display name and never signing publisher identity', async t => {
	const value = await fixture(t, {
		apps: { name: 'Explicit app', publisher: 'CN=Example Publisher' },
		manifest: { name: 'Manifest app', description: 'Manifest description' },
		packageJSON: { version: '4.5.6', author: { name: 'CoCreate', email: 'support@cocreatejs.com', url: 'https://cocreatejs.com' } }
	});
	const { manifest } = await prepare(value);
	assert.equal(manifest.publisherDisplayName, 'CoCreate');
	assert.equal(manifest.publisher, 'CN=Example Publisher');
});

test('missing author metadata preserves the existing publisher display name default', async t => {
	const value = await fixture(t, {
		apps: { name: 'Explicit app' },
		manifest: { name: 'Manifest app', description: 'Manifest description' },
		packageJSON: { version: '4.5.6' }
	});
	assert.equal((await prepare(value)).manifest.publisherDisplayName, undefined);
});

test('description falls back to the resolved name when the manifest has none', async t => {
	const value = await fixture(t, { apps: { name: 'Explicit app' }, manifest: { name: 'Manifest App' } });
	assert.equal((await prepare(value)).manifest.description, 'Explicit app');
});

test('explicit invalid metadata is rejected instead of replaced by defaults', async t => {
	for (const [apps, expected] of [
		[{ name: '' }, /nonblank name/],
		[{ name: '   ' }, /nonblank name/],
		[{ name: null }, /nonblank name/],
		[{ description: '' }, /description must be a nonempty string/],
		[{ description: '   ' }, /App description must be a nonempty string/],
		[{ publisher: '' }, /publisher must be a nonempty string/],
		[{ publisherDisplayName: '' }, /publisher display name must be a nonempty string/],
		[{ publisherDisplayName: '   ' }, /publisher display name must be a nonempty string/],
		[{ version: '' }, /semantic version in apps\.version/],
		[{ version: 'not-semver' }, /semantic version in apps\.version/]
	]) {
		const value = await fixture(t, { apps });
		await assert.rejects(prepare(value), expected);
		await assert.rejects(fs.stat(value.outputDir), { code: 'ENOENT' });
	}
});

test('missing optional package metadata does not break explicit application metadata', async t => {
	const value = await fixture(t, {
		apps: { name: 'Explicit app', description: 'Explicit description', version: '1.2.3' },
		manifest: null,
		packageJSON: null
	});
	const { manifest } = await prepare(value);
	assert.equal(manifest.name, 'Explicit app');
	assert.equal(manifest.description, 'Explicit description');
	assert.equal(manifest.version, '1.2.3');
	assert.equal(manifest.publisherDisplayName, undefined);
});

test('missing manifest name requires explicit apps.name', async t => {
	const value = await fixture(t, { manifest: { description: 'A description' } });
	await assert.rejects(prepare(value), /nonblank name/);
	await assert.rejects(fs.stat(value.outputDir), { code: 'ENOENT' });
});

test('missing, malformed, and invalid application package versions fail only when apps.version is omitted', async t => {
	for (const packageJSON of [null, '{ malformed', {}, { version: 'bad' }]) {
		const value = await fixture(t, { apps: { name: 'Explicit app' }, packageJSON });
		await assert.rejects(prepare(value, { repoRoot: appsRoot }), /application package\.json/);
		await assert.rejects(fs.stat(value.outputDir), { code: 'ENOENT' });
	}
	const explicit = await fixture(t, { apps: { name: 'Explicit app', version: '2.3.4' }, packageJSON: null });
	assert.equal((await prepare(explicit, { repoRoot: appsRoot })).manifest.version, '2.3.4');
});

test('external configuration uses its adjacent package.json from an unrelated Apps working directory', async t => {
	const value = await fixture(t, { apps: { name: 'External app' }, packageJSON: { version: '7.6.5' } });
	const { manifest } = await prepare(value, { repoRoot: appsRoot });
	assert.equal(manifest.version, '7.6.5');
});

test('remote entries use explicit names and application package versions without fetching manifests', async t => {
	const value = await fixture(t);
	await fs.writeFile(value.configPath, `module.exports = ${JSON.stringify({ apps: {
		appId: 'app.cocreate.metadata', name: 'Remote app', entry: 'https://example.test/app/',
		allowedOrigins: ['https://example.test']
	} })};\n`);
	const { manifest } = await prepare(value, { repoRoot: appsRoot });
	assert.equal(manifest.name, 'Remote app');
	assert.equal(manifest.version, '4.5.6');
	assert.equal(manifest.entry, 'https://example.test/app/');
	assert.equal(manifest.webManifest, undefined);

	const unnamed = await fixture(t);
	await fs.writeFile(unnamed.configPath, `module.exports = ${JSON.stringify({ apps: {
		appId: 'app.cocreate.metadata', entry: 'https://example.test/app/',
		allowedOrigins: ['https://example.test']
	} })};\n`);
	await assert.rejects(prepare(unnamed), /nonblank name/);
});

test('native application ID remains required and is never inferred', async t => {
	const value = await fixture(t, { includeAppId: false });
	await assert.rejects(prepare(value), /requires appId/);
});
