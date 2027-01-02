import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import Config from '@cocreate/config';
import { resolveApplicationDefinition } from '../scripts/application-definition.mjs';
import { generateChromeManifest, resolveChromeManifest } from '../scripts/chrome/manifest.mjs';

test.beforeEach(() => Config.clear());

function pngHeader(width, height) {
	const header = Buffer.alloc(33);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
	header.writeUInt32BE(13, 8);
	header.write('IHDR', 12, 'ascii');
	header.writeUInt32BE(width, 16);
	header.writeUInt32BE(height, 20);
	return header;
}

async function fixture(t, { apps = {}, host = 'app.example.test', packageMetadata = {}, webManifest = {}, artwork = true, serviceWorker = true } = {}) {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-chrome-manifest-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const webRoot = path.join(appRoot, 'src');
	await fs.mkdir(path.join(webRoot, 'admin'), { recursive: true });
	await fs.writeFile(path.join(webRoot, 'index.html'), '<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body></body></html>');
	await fs.writeFile(path.join(webRoot, 'admin/index.html'), '<html><head></head><body></body></html>');
	const serviceWorkerBytes = Buffer.from('// application PWA service worker\n');
	if (serviceWorker) await fs.writeFile(path.join(webRoot, 'service-worker.js'), serviceWorkerBytes);
	await fs.writeFile(path.join(webRoot, 'manifest.webmanifest'), JSON.stringify({
		name: 'Manifest Application',
		description: 'Manifest description',
		start_url: '/admin/index.html',
		icons: [
			{ src: '/assets/icons/192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: '/assets/icons/512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
		],
		...webManifest
	}));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'package-application', description: 'Package description', version: '2.1.0', ...packageMetadata }));
	const configuration = { apps: { ...apps }, host };
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), `module.exports = ${JSON.stringify(configuration)};\n`);
	if (artwork) {
		const output = path.join(webRoot, 'assets/icons');
		await fs.mkdir(output, { recursive: true });
		for (const size of [16, 32, 48, 192, 512]) await fs.writeFile(path.join(output, `${size}x${size}.png`), pngHeader(size, size));
		await fs.writeFile(path.join(appRoot, 'CoCreate.icons.js'), `module.exports = { output: './src/assets/icons', icons: ${JSON.stringify([16, 32, 48].map(size => ({ src: `${size}x${size}.png`, sizes: `${size}x${size}`, type: 'image/png' }))) } };\n`);
	}
	return { appRoot, configPath: path.join(appRoot, 'CoCreate.config.js'), serviceWorkerBytes };
}

test('generates a default MV3 manifest from resolved app metadata, entry, and compatible artwork', async t => {
	const { appRoot, configPath } = await fixture(t);
	const result = await resolveChromeManifest({ configPath });
	assert.equal(result.application.metadata.name, 'Manifest Application');
	assert.equal(result.application.metadata.description, 'Manifest description');
	assert.equal(result.application.metadata.version, '2.1.0');
	assert.equal(result.application.id, 'app.example.test.app');
	assert.equal(result.manifest.manifest_version, 3);
	assert.equal(result.manifest.name, 'Manifest Application');
	assert.equal(result.manifest.description, 'Manifest description');
	assert.equal(result.manifest.version, '2.1.0');
	assert.deepEqual(result.manifest.action, { default_title: 'Manifest Application' });
	assert.deepEqual(result.manifest.permissions, ['sidePanel', 'storage']);
	assert.deepEqual(result.manifest.side_panel, { default_path: 'admin/index.html' });
	assert.deepEqual(result.manifest.background, { service_worker: 'service-worker.js' });
	assert.deepEqual(result.manifest.icons, {
		'16': 'dist/icons/16.png',
		'32': 'dist/icons/32.png',
		'48': 'dist/icons/48.png',
		'192': 'dist/icons/192.png',
		'512': 'dist/icons/512.png'
	});
	assert.deepEqual(result.chromeIcons, {
		'16': { source: 'assets/icons/16x16.png', path: 'dist/icons/16.png' },
		'32': { source: 'assets/icons/32x32.png', path: 'dist/icons/32.png' },
		'48': { source: 'assets/icons/48x48.png', path: 'dist/icons/48.png' },
		'192': { source: 'assets/icons/192x192.png', path: 'dist/icons/192.png' },
		'512': { source: 'assets/icons/512x512.png', path: 'dist/icons/512.png' }
	});
	assert.deepEqual(result.chromeConfig.sidePanel, { openPanelOnActionClick: true });
	if (result.chromeConfig.origin) {
		assert.deepEqual(result.manifest.host_permissions, [`${result.chromeConfig.origin}/*`]);
		assert.notEqual(result.chromeConfig.origin, 'https://com.example.chrome', 'appId is not used to infer a host permission');
	} else assert.equal(result.manifest.host_permissions, undefined);
	const generated = await generateChromeManifest({ configPath });
	assert.equal(generated.output, path.join(appRoot, 'build/app.example.test.app/chrome/manifest.json'));
	assert.deepEqual(JSON.parse(await fs.readFile(generated.output, 'utf8')), generated.manifest);
	await assert.rejects(fs.access(path.join(path.dirname(generated.output), 'service-worker.js')), { code: 'ENOENT' });
});

test('resolves explicit Chrome API configuration separately and recursively merges manifest overrides', async t => {
	const { configPath } = await fixture(t, {
		host: 'service.example.test:8443',
		apps: {
			name: 'Configured Application',
			description: 'Configured description',
			version: '3.2.1',
			chrome: {
				sidePanel: { openPanelOnActionClick: false },
				manifest: {
					name: 'Chrome Display Name',
					key: 'existing-store-key',
					action: { default_popup: 'popup.html' },
					externally_connectable: { matches: ['https://example.test/*'] },
					permissions: ['storage'],
					side_panel: { default_path: 'panel/index.html' }
				}
			}
		}
	});
	const result = await resolveChromeManifest({ configPath });
	assert.equal(result.application.metadata.name, 'Configured Application');
	assert.equal(result.application.metadata.description, 'Configured description');
	assert.equal(result.manifest.name, 'Chrome Display Name');
	assert.equal(result.manifest.key, 'existing-store-key');
	assert.deepEqual(result.manifest.externally_connectable, { matches: ['https://example.test/*'] });
	assert.equal(result.manifest.description, 'Configured description');
	assert.equal(result.manifest.version, '3.2.1');
	assert.deepEqual(result.manifest.action, { default_title: 'Configured Application', default_popup: 'popup.html' });
	assert.deepEqual(result.manifest.permissions, ['storage'], 'override arrays replace defaults');
	assert.deepEqual(result.manifest.side_panel, { default_path: 'panel/index.html' });
	assert.deepEqual(result.manifest.host_permissions, ['https://service.example.test:8443/*']);
	assert.deepEqual(result.chromeConfig, {
		origin: 'https://service.example.test:8443',
		sidePanel: { openPanelOnActionClick: false }
	});
});

test('normalizes protocol-independent and explicit host values for Chrome HTTP resources', async t => {
	for (const [host, origin] of [
		['app.example.test', 'https://app.example.test'],
		['wss://dev.example.test:8443', 'https://dev.example.test:8443'],
		['ws://localhost:5173', 'http://localhost:5173'],
		['localhost:3000', 'http://localhost:3000'],
		['127.0.0.1:8080', 'http://127.0.0.1:8080'],
		['http://local.example.test:8081', 'http://local.example.test:8081']
	]) {
		const { configPath } = await fixture(t, { host });
		const result = await resolveChromeManifest({ configPath });
		assert.equal(result.chromeConfig.origin, origin, host);
		assert.deepEqual(result.manifest.host_permissions, [`${origin}/*`], host);
	}
});

test('isolates resolved host values between consuming applications', async t => {
	const first = await fixture(t, { host: 'first.example.test' });
	const second = await fixture(t, { host: 'second.example.test' });
	const firstResult = await resolveChromeManifest({ configPath: first.configPath });
	const secondResult = await resolveChromeManifest({ configPath: second.configPath });
	assert.deepEqual(firstResult.manifest.host_permissions, ['https://first.example.test/*']);
	assert.deepEqual(secondResult.manifest.host_permissions, ['https://second.example.test/*']);
});

test('uses one supplied normalized definition without prompting or resolving shared values again', async t => {
	const value = await fixture(t, { apps: { scope: './src/', id: 'custom.application.id' } });
	const application = await resolveApplicationDefinition({ configPath: value.configPath, cwd: value.appRoot });
	const result = await resolveChromeManifest({ application });
	assert.equal(result.application, application);
	assert.equal(result.application.id, 'custom.application.id');
	assert.equal(result.manifest.side_panel.default_path, 'admin/index.html');
	assert.deepEqual(result.manifest.host_permissions, ['https://app.example.test/*']);
});

test('resolves branch-specific hosts for Chrome permissions in the consuming application context', async t => {
	const branchHosts = { main: 'main.example.test', dev: 'dev.example.test:8443', test: 'wss://test.example.test' };
	const manifestUrl = new URL('../scripts/chrome/manifest.mjs', import.meta.url).href;
	for (const [branch, expected] of [
		['main', ['https://main.example.test/*']],
		['dev', ['https://dev.example.test:8443/*']],
		['test', ['https://test.example.test/*']],
		['unmapped', ['https://prompted.example.test/*']]
	]) {
		const value = await fixture(t, { host: { $branch: branchHosts } });
		const home = path.join(value.appRoot, 'empty-home');
		await fs.mkdir(home);
		const initialized = spawnSync('git', ['init', '--quiet', '-b', branch, value.appRoot], { encoding: 'utf8' });
		assert.equal(initialized.status, 0, initialized.stderr);
		const source = `import { resolveChromeManifest } from ${JSON.stringify(manifestUrl)};\n` +
			`const result = await resolveChromeManifest({ configPath: ${JSON.stringify(value.configPath)} });\n` +
			`console.log(JSON.stringify(result.manifest.host_permissions ?? null));`;
		const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
			cwd: value.appRoot, input: branch === 'unmapped' ? 'prompted.example.test\n' : undefined,
			env: { ...process.env, HOME: home }, encoding: 'utf8'
		});
		assert.equal(result.status, 0, result.stderr);
		if (branch === 'unmapped') assert.match(result.stdout, /Application backend host:/);
		const output = result.stdout.trim().replace(/^Application backend host:\s*/, '');
		assert.deepEqual(JSON.parse(output), expected, branch);
	}
});

test('uses package metadata when the local web manifest omits shared metadata', async t => {
	const { configPath } = await fixture(t, {
		webManifest: { name: undefined, description: undefined },
		packageMetadata: { name: 'Package Name', description: 'Package fallback' }
	});
	const result = await resolveChromeManifest({ configPath });
	assert.equal(result.manifest.name, 'Package Name');
	assert.equal(result.manifest.description, 'Package fallback');
});

test('rejects invalid configured hosts, API settings, metadata, and manifest overrides', async t => {
	for (const [configuration, pattern] of [
		[{ host: 'ftp://example.test' }, /Configured host/],
		[{ host: 'https://example.test/path' }, /without credentials, path, query, or fragment/],
		[{ host: 'https://example.test', apps: { chrome: { manifest: { host_permissions: [] } } } }, /host_permissions must include/],
		[{ host: 'one.example.test,two.example.test' }, /Configured host is ambiguous/],
		[{ apps: { chrome: { sidePanel: { openPanelOnActionClick: 'yes' } } } }, /must be a boolean/],
		[{ apps: { version: '2.1.0-beta' } }, /not valid for a Chrome extension manifest/],
		[{ apps: { chrome: { manifest: { manifest_version: 2 } } } }, /manifest_version must be 3/],
		[{ apps: { chrome: { manifest: { name: 'x'.repeat(76) } } } }, /at most 75 characters/],
		[{ apps: { chrome: { manifest: { description: 'x'.repeat(133) } } } }, /at most 132 characters/],
		[{ apps: { chrome: { manifest: { side_panel: { default_path: '../outside.html' } } } } }, /relative packaged HTML path/]
	]) {
		const { configPath } = await fixture(t, configuration);
		await assert.rejects(resolveChromeManifest({ configPath }), pattern);
	}
});

test('keeps Chrome generation optional when an application has no artwork declarations', async t => {
	const { configPath } = await fixture(t, { artwork: false });
	const result = await resolveChromeManifest({ configPath });
	assert.equal(result.manifest.icons, undefined);
});

test('does not replace an application-defined background service worker', async t => {
	const { configPath } = await fixture(t, {
		apps: { chrome: { manifest: { background: { service_worker: 'application/worker.js', type: 'module' } } } }
	});
	const generated = await generateChromeManifest({ configPath });
	assert.deepEqual(generated.manifest.background, { service_worker: 'application/worker.js', type: 'module' });
	await assert.rejects(fs.access(path.join(path.dirname(generated.output), 'service-worker.js')), { code: 'ENOENT' });
	await assert.rejects(fs.access(path.join(path.dirname(generated.output), 'application/worker.js')), { code: 'ENOENT' });
});

test('requires the consuming application root service worker for the generated background path', async t => {
	const { configPath } = await fixture(t, { serviceWorker: false });
	await assert.rejects(generateChromeManifest({ configPath }), /requires the application root service worker: service-worker\.js/);
});
