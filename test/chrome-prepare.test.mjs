import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { prepareChromeAssets } from '../scripts/chrome/prepare.mjs';
import { createHostBootstrapScript } from '../scripts/host-bootstrap.mjs';

function pngHeader(width, height) {
	const header = Buffer.alloc(33);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
	header.writeUInt32BE(13, 8);
	header.write('IHDR', 12, 'ascii');
	header.writeUInt32BE(width, 16);
	header.writeUInt32BE(height, 20);
	return header;
}

async function fixture(t, { chrome = {}, host = 'app.example.test', includeDist = true, conflictingDistIcon = false } = {}) {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-chrome-prepare-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const webRoot = path.join(appRoot, 'src');
	await fs.mkdir(path.join(webRoot, 'admin'), { recursive: true });
	await fs.mkdir(path.join(webRoot, 'assets/icons'), { recursive: true });
	const entry = Buffer.from('<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body><script src="/dist/main.js"></script></body></html>\n');
	await fs.writeFile(path.join(webRoot, 'admin/index.html'), entry);
	await fs.writeFile(path.join(webRoot, 'index.html'), '<html><head><link rel="manifest" href="/manifest.webmanifest"></head><body>wrong entry</body></html>');
	const serviceWorkerBytes = Buffer.from('// application PWA service worker\n');
	await fs.writeFile(path.join(webRoot, 'service-worker.js'), serviceWorkerBytes);
	await fs.writeFile(path.join(webRoot, 'manifest.webmanifest'), JSON.stringify({
		name: 'Chrome Staging Fixture', description: 'Selective staging test', start_url: '/admin/index.html',
		icons: [{ src: '/assets/icons/16x16.png', sizes: '16x16', type: 'image/png', purpose: 'any' }]
	}));
	await fs.writeFile(path.join(webRoot, 'assets/icons/16x16.png'), pngHeader(16, 16));
	await fs.writeFile(path.join(webRoot, 'unrelated.js'), 'must not be copied');
	const distribution = new Map([
		['main.js', Buffer.from('window.main = true;\n')],
		['chunks/lazy.js', Buffer.from('window.lazy = true;\n')],
		['assets/fonts.woff2', Buffer.from([0, 1, 2, 255])]
	]);
	if (conflictingDistIcon) distribution.set('icons/16.png', Buffer.from('existing distribution icon'));
	if (includeDist) for (const [relative, bytes] of distribution) {
		const target = path.join(webRoot, 'dist', relative);
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, bytes);
	}
	const extraResources = {
		background: { service_worker: 'extension/worker.js', type: 'module' },
		side_panel: { default_path: 'panels/side.html' },
		action: { default_popup: 'popup/index.html' },
		options_page: 'settings/index.html',
		content_scripts: [{ matches: ['https://example.test/*'], js: ['content/start.js'], css: ['content/style.css'] }],
		web_accessible_resources: [{ resources: ['exposed/*'], matches: ['https://example.test/*'] }]
	};
	for (const [relative, contents] of Object.entries({
		'extension/worker.js': 'self.workerOwned = true;\n',
		'panels/side.html': '<html><body>Panel</body></html>\n',
		'popup/index.html': '<html><body>Popup</body></html>\n',
		'settings/index.html': '<html><body>Settings</body></html>\n',
		'content/start.js': 'void 0;\n',
		'content/style.css': 'body { color: blue; }\n',
		'exposed/asset-a.svg': '<svg/>\n',
		'exposed/nested/asset-b.json': '{}\n'
	})) {
		const target = path.join(webRoot, relative);
		await fs.mkdir(path.dirname(target), { recursive: true });
		await fs.writeFile(target, contents);
	}
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({
		host,
		apps: { appId: 'com.example.staging', webDir: './src', chrome: { manifest: extraResources, ...chrome } }
	})};\n`);
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'chrome-staging-fixture', version: '1.2.3' }));
	return { appRoot, webRoot, configPath, entry, distribution, serviceWorkerBytes };
}

test('resolves config from invoking CWD and selectively stages nested entry, full dist, artwork, and local manifest resources', async t => {
	const value = await fixture(t);
	const result = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	assert.equal(result.output, path.join(value.appRoot, 'build/com.example.staging/chrome'));
	assert.equal(result.manifest.side_panel.default_path, 'panels/side.html');
	assert.deepEqual(await fs.readFile(path.join(value.webRoot, 'admin/index.html')), value.entry);
	const stagedEntry = await fs.readFile(path.join(result.output, 'admin/index.html'), 'utf8');
	assert.match(stagedEntry, /<script data-cocreate-host src="\.\.\/_cocreate\/host\.js"><\/script>/);
	assert.ok(stagedEntry.indexOf('data-cocreate-host') < stagedEntry.indexOf('/dist/main.js'));
	assert.equal(await fs.readFile(path.join(result.output, '_cocreate/host.js'), 'utf8'), createHostBootstrapScript('app.example.test'));
	for (const [relative, bytes] of value.distribution)
		assert.deepEqual(await fs.readFile(path.join(result.output, 'dist', relative)), bytes, relative);
	for (const relative of ['dist/icons/16.png', 'extension/worker.js', 'panels/side.html', 'popup/index.html',
		'settings/index.html', 'content/start.js', 'content/style.css', 'exposed/asset-a.svg', 'exposed/nested/asset-b.json'])
		assert.equal((await fs.stat(path.join(result.output, relative))).isFile(), true, relative);
	await assert.rejects(fs.access(path.join(result.output, 'chrome')), { code: 'ENOENT' });
	await assert.rejects(fs.access(path.join(result.output, 'assets/icons/16x16.png')), { code: 'ENOENT' });
	assert.equal(await fs.readFile(path.join(result.output, 'extension/worker.js'), 'utf8'), 'self.workerOwned = true;\n');
	assert.match(await fs.readFile(path.join(result.output, 'manifest.json'), 'utf8'), /"service_worker": "extension\/worker.js"/);
	assert.doesNotMatch(await fs.readFile(path.join(result.output, 'admin/index.html'), 'utf8'), /data-cocreate-apps|_cocreate\/apps\.js/);
	await assert.rejects(fs.access(path.join(result.output, 'unrelated.js')), { code: 'ENOENT' });
	assert.equal((await fs.readFile(path.join(value.webRoot, 'admin/index.html'))).equals(value.entry), true);
	assert.equal(result.files, 16);
});

test('stages the application PWA service worker and selected icons at the extension root and dist path', async t => {
	const value = await fixture(t, { chrome: { manifest: {} } });
	const result = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	assert.equal(result.manifest.side_panel.default_path, 'admin/index.html');
	assert.equal(result.manifest.background.service_worker, 'service-worker.js');
	assert.deepEqual(await fs.readFile(path.join(result.output, 'service-worker.js')), value.serviceWorkerBytes);
	for (const iconPath of Object.values(result.manifest.icons))
		assert.equal((await fs.stat(path.join(result.output, iconPath))).isFile(), true, iconPath);
	assert.equal((await fs.readdir(path.join(result.output, 'dist/icons'))).length, Object.keys(result.manifest.icons).length);
	await assert.rejects(fs.access(path.join(result.output, 'chrome')), { code: 'ENOENT' });
	assert.equal((await fs.stat(path.join(result.output, 'admin/index.html'))).isFile(), true);
});

test('keeps explicitly configured custom icons and worker resources at their declared paths', async t => {
	const value = await fixture(t, { chrome: { manifest: {
		icons: { '16': 'custom/chrome-icon.png' },
		background: { service_worker: 'custom/worker.js', type: 'module' }
	} } });
	await fs.mkdir(path.join(value.webRoot, 'custom'), { recursive: true });
	await fs.writeFile(path.join(value.webRoot, 'custom/chrome-icon.png'), pngHeader(16, 16));
	await fs.writeFile(path.join(value.webRoot, 'custom/worker.js'), 'self.customWorker = true;\n');
	const result = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	assert.equal(result.manifest.icons['16'], 'custom/chrome-icon.png');
	assert.equal(result.manifest.background.service_worker, 'custom/worker.js');
	assert.equal(await fs.readFile(path.join(result.output, 'custom/worker.js'), 'utf8'), 'self.customWorker = true;\n');
	assert.equal((await fs.stat(path.join(result.output, 'custom/chrome-icon.png'))).isFile(), true);
	await assert.rejects(fs.access(path.join(result.output, 'dist/icons/16.png')), { code: 'ENOENT' });
	await assert.rejects(fs.access(path.join(result.output, 'service-worker.js')), { code: 'ENOENT' });
});

test('rejects generated icons that conflict with existing compiled distribution files', async t => {
	const value = await fixture(t, { conflictingDistIcon: true });
	await assert.rejects(prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() }),
		/Chrome artwork conflicts with an existing packaged distribution file: dist\/icons\/16\.png/);
	await assert.rejects(fs.access(path.join(value.appRoot, 'build/com.example.staging/chrome')), { code: 'ENOENT' });
});

test('rewrites only staged HTML resource references against configured origin and preserves source bytes', async t => {
	const value = await fixture(t, { host: 'wss://app.example.test:8443' });
	const sourcePath = path.join(value.webRoot, 'admin/index.html');
	const sourceBefore = await fs.readFile(sourcePath, 'utf8');
	const sourceWithResources = sourceBefore.replace('</body>', '<div src="/components/menu.html?tab=users#top"></div><div onload.src="../auth/index.html?from=admin#sign-in"></div><a href="/auth/">Navigate</a></body>');
	await fs.writeFile(sourcePath, sourceWithResources);
	const result = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	const staged = await fs.readFile(path.join(result.output, 'admin/index.html'), 'utf8');
	assert.match(staged, /src="https:\/\/app\.example\.test:8443\/components\/menu\.html\?tab=users#top"/);
	assert.match(staged, /onload\.src="https:\/\/app\.example\.test:8443\/auth\/index\.html\?from=admin#sign-in"/);
	assert.match(staged, /href="\/auth\/"/);
	assert.deepEqual(result.manifest.host_permissions, ['https://app.example.test:8443/*']);
	assert.deepEqual(result.htmlRewrites.map(item => item.original), [
		'/components/menu.html?tab=users#top', '../auth/index.html?from=admin#sign-in'
	]);
	assert.equal(await fs.readFile(sourcePath, 'utf8'), sourceWithResources);
});

test('repeated staging removes stale assets and preserves byte-identical distribution output', async t => {
	const value = await fixture(t);
	const first = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	const distBefore = await fs.readFile(path.join(first.output, 'dist/chunks/lazy.js'));
	const hostScriptBefore = await fs.readFile(path.join(first.output, '_cocreate/host.js'));
	await fs.writeFile(path.join(first.output, 'obsolete-generated.js'), 'stale');
	const second = await prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() });
	assert.deepEqual(await fs.readFile(path.join(second.output, 'dist/chunks/lazy.js')), distBefore);
	assert.deepEqual(await fs.readFile(path.join(second.output, '_cocreate/host.js')), hostScriptBefore);
	assert.equal((await fs.readFile(path.join(second.output, 'admin/index.html'), 'utf8')).match(/data-cocreate-host/g)?.length, 1);
	await assert.rejects(fs.access(path.join(second.output, 'obsolete-generated.js')), { code: 'ENOENT' });
	assert.equal(second.files, first.files);
});

test('missing host preserves Chrome preparation behavior without a host script', async t => {
	const value = await fixture(t, { host: '' });
	const home = path.join(value.appRoot, 'empty-home');
	await fs.mkdir(home);
	const script = `import { prepareChromeAssets } from ${JSON.stringify(new URL('../scripts/chrome/prepare.mjs', import.meta.url).href)};
const result = await prepareChromeAssets({ cwd: process.cwd(), packageRoot: ${JSON.stringify(process.cwd())} });
console.log(result.output);`;
	const run = (await import('node:child_process')).spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
		cwd: value.appRoot, env: { ...process.env, HOME: home }, encoding: 'utf8'
	});
	assert.equal(run.status, 0, run.stderr);
	const output = run.stdout.trim();
	await assert.rejects(fs.access(path.join(output, '_cocreate/host.js')), { code: 'ENOENT' });
	assert.doesNotMatch(await fs.readFile(path.join(output, 'admin/index.html'), 'utf8'), /data-cocreate-host/);
});

test('fails for missing required distribution and refuses output under webDir', async t => {
	const missing = await fixture(t, { includeDist: false });
	await assert.rejects(prepareChromeAssets({ cwd: missing.appRoot, packageRoot: process.cwd() }), /Required application distribution directory is missing/);
	const value = await fixture(t);
	await assert.rejects(prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd(), outputDir: './src/generated' }), /outside webDir/);
});

test('rejects escaping manifest resources and symlinked distribution contents', async t => {
	const unsafe = await fixture(t, { chrome: { manifest: { action: { default_popup: '../outside.html' } } } });
	await assert.rejects(prepareChromeAssets({ cwd: unsafe.appRoot, packageRoot: process.cwd() }), /relative packaged HTML path/);
	const linked = await fixture(t);
	await fs.symlink(path.join(linked.webRoot, 'dist/main.js'), path.join(linked.webRoot, 'dist/chunks/linked.js'));
	await assert.rejects(prepareChromeAssets({ cwd: linked.appRoot, packageRoot: process.cwd() }), /must not contain symlinks/);
});

test('fails when explicitly configured required local manifest resources are missing', async t => {
	const value = await fixture(t);
	await fs.rm(path.join(value.webRoot, 'extension/worker.js'));
	await assert.rejects(prepareChromeAssets({ cwd: value.appRoot, packageRoot: process.cwd() }), /ENOENT|no such file/i);
});
