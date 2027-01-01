import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import { createHostBootstrapScript, injectHostBootstrap } from '../scripts/host-bootstrap.mjs';

const packageRoot = path.resolve(import.meta.dirname, '..');

test('host bootstrap serializes only the configured value and preserves existing configuration', () => {
	const host = 'wss://example.test:8443/";window.injected=true;//';
	const source = createHostBootstrapScript(host);
	const window = { CoCreateConfig: { plugins: { existing: { js: '/plugin.js' } }, unrelated: 'preserved' } };
	vm.runInNewContext(source, { window, Array });
	assert.equal(window.CoCreateConfig.host, host);
	assert.deepEqual(window.CoCreateConfig.plugins, { existing: { js: '/plugin.js' } });
	assert.equal(window.CoCreateConfig.unrelated, 'preserved');
	assert.equal(window.injected, undefined);
	assert.match(source, /window\.CoCreateConfig\.host = "wss:\/\/example\.test:8443/);
});

test('host bootstrap initializes a missing global and emits nothing when host is absent', () => {
	const window = {};
	vm.runInNewContext(createHostBootstrapScript('example.test'), { window, Array });
	assert.deepEqual(Object.keys(window.CoCreateConfig), ['host']);
	assert.equal(createHostBootstrapScript(undefined), null);
	assert.equal(createHostBootstrapScript(''), null);
});

test('host bootstrap insertion is nested-path aware, precedes app scripts, and is idempotent', () => {
	const html = '<html><head><script src="../dist/CoCreate.js"></script></head><body></body></html>';
	const inserted = injectHostBootstrap(html, 'admin/index.html');
	assert.match(inserted, /src="\.\.\/_cocreate\/host\.js"/);
	assert.ok(inserted.indexOf('data-cocreate-host') < inserted.indexOf('../dist/CoCreate.js'));
	assert.equal((injectHostBootstrap(inserted, 'admin/index.html').match(/data-cocreate-host/g) || []).length, 1);
	assert.throws(() => injectHostBootstrap('<html><body></body></html>', 'index.html'), /must contain a head element/);
});

test('Chrome and native preparation resolve branch hosts independently in each consuming app context', async t => {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-host-context-'));
	t.after(() => fs.rm(temp, { recursive: true, force: true }));
	const cases = [
		{ branch: 'dev', host: 'wss://dev.example.test:8443' },
		{ branch: 'main', host: 'https://main.example.test' },
		{ branch: 'test' }
	];
	for (const [index, item] of cases.entries()) {
		const appRoot = path.join(temp, `app-${index}`);
		const webRoot = path.join(appRoot, 'src');
		await fs.mkdir(path.join(webRoot, 'admin'), { recursive: true });
		await fs.mkdir(path.join(webRoot, 'dist'), { recursive: true });
		await fs.writeFile(path.join(webRoot, 'admin/index.html'), '<html><head><script src="../dist/CoCreate.js"></script></head><body></body></html>\n');
		await fs.writeFile(path.join(webRoot, 'manifest.webmanifest'), JSON.stringify({ name: `Fixture ${item.branch}`, icons: [] }));
		await fs.writeFile(path.join(webRoot, 'dist/CoCreate.js'), 'compiled bundle');
		await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ name: `host-context-${index}`, version: '1.0.0' }));
		const configPath = path.join(appRoot, 'CoCreate.config.js');
		const config = { apps: { appId: `app.context${index}`, webDir: './src', entry: 'admin/index.html' } };
		if (item.host) config.host = { $branch: { dev: cases[0].host, main: cases[1].host } };
		await fs.writeFile(configPath, `module.exports = ${JSON.stringify(config)};\n`);
		const bundlePath = path.join(appRoot, 'native.js');
		await fs.writeFile(bundlePath, 'native bridge');
		const initialized = spawnSync('git', ['init', '--quiet', '-b', item.branch, appRoot], { encoding: 'utf8' });
		assert.equal(initialized.status, 0, initialized.stderr);
		const script = `import { prepareApp } from ${JSON.stringify(pathToFileURL(path.join(packageRoot, 'scripts/prepare.mjs')).href)};
import { prepareChromeAssets } from ${JSON.stringify(pathToFileURL(path.join(packageRoot, 'scripts/chrome/prepare.mjs')).href)};
const chrome = await prepareChromeAssets({ configPath: process.argv[1], cwd: process.cwd(), packageRoot: ${JSON.stringify(packageRoot)} });
const native = await prepareApp({ configPath: process.argv[1], repoRoot: ${JSON.stringify(packageRoot)}, bundlePath: process.argv[2], outputDir: process.argv[3] });
console.log(JSON.stringify({ chrome: chrome.output, native: native.output }));`;
		const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script, configPath, bundlePath, path.join(appRoot, 'prepared-native')], {
			cwd: appRoot,
			env: { ...process.env, HOME: path.join(temp, `empty-home-${index}`) },
			encoding: 'utf8'
		});
		assert.equal(result.status, 0, result.stderr);
		const outputs = JSON.parse(result.stdout.trim());
		for (const directory of [outputs.chrome, outputs.native]) {
			const html = await fs.readFile(path.join(directory, 'admin/index.html'), 'utf8');
			if (item.host) {
				const source = await fs.readFile(path.join(directory, '_cocreate/host.js'), 'utf8');
				assert.equal(source, createHostBootstrapScript(item.host));
				assert.ok(html.indexOf('data-cocreate-host') < html.indexOf('../dist/CoCreate.js'));
			} else {
				await assert.rejects(fs.access(path.join(directory, '_cocreate/host.js')), { code: 'ENOENT' });
				assert.doesNotMatch(html, /data-cocreate-host/);
			}
		}
		const nativeHTML = await fs.readFile(path.join(outputs.native, 'admin/index.html'), 'utf8');
		if (item.host) assert.ok(nativeHTML.indexOf('data-cocreate-host') < nativeHTML.indexOf('data-cocreate-apps'));
		else assert.ok(nativeHTML.indexOf('data-cocreate-apps') < nativeHTML.indexOf('../dist/CoCreate.js'));
		assert.equal(await fs.readFile(path.join(outputs.chrome, 'dist/CoCreate.js'), 'utf8'), 'compiled bundle');
		assert.equal(await fs.readFile(path.join(outputs.native, 'dist/CoCreate.js'), 'utf8'), 'compiled bundle');
	}
});
