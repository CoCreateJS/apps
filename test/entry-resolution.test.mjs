import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { discoverWebManifest, resolveAppEntry } from '../scripts/web-manifest.mjs';

const packageRoot = path.resolve(import.meta.dirname, '..');

async function webFixture(t) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-entry-resolution-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	return root;
}

async function write(root, name, content = '<html><head></head><body></body></html>') {
	const file = path.join(root, ...name.split('/'));
	await fs.mkdir(path.dirname(file), { recursive: true });
	await fs.writeFile(file, content);
	return file;
}

test('manifest discovery and start_url resolution use the manifest URL base', async t => {
	const root = await webFixture(t);
	await write(root, 'index.html', '<html><head><link rel="manifest" href="config/manifest.webmanifest"></head></html>');
	await write(root, 'config/manifest.webmanifest', JSON.stringify({ start_url: '../admin/index.html?from=app#home' }));
	await write(root, 'admin/index.html');
	const discovered = await discoverWebManifest(root, 'index.html', await fs.readFile(path.join(root, 'index.html'), 'utf8'));
	assert.equal(discovered.path, 'config/manifest.webmanifest');
	assert.deepEqual(await resolveAppEntry(root, undefined, discovered), { entry: 'admin/index.html?from=app#home', path: 'admin/index.html' });
	assert.deepEqual(await resolveAppEntry(root, 'index.html', discovered), { entry: 'index.html', path: 'index.html' });
});

test('entry resolver handles root paths, directory URLs, encoded paths, and fallback', async t => {
	const root = await webFixture(t);
	await write(root, 'index.html');
	await write(root, 'admin/index.html');
	await write(root, 'nested/manifest.webmanifest');
	await write(root, 'nested/launch page.html');
	assert.deepEqual(await resolveAppEntry(root, undefined, { path: 'manifest.webmanifest', manifest: { start_url: '/admin/' } }),
		{ entry: 'admin/index.html', path: 'admin/index.html' });
	assert.deepEqual(await resolveAppEntry(root, undefined, { path: 'nested/manifest.webmanifest', manifest: { start_url: './launch%20page.html' } }),
		{ entry: 'nested/launch%20page.html', path: 'nested/launch page.html' });
	assert.deepEqual(await resolveAppEntry(root, undefined, { path: 'manifest.webmanifest', manifest: {} }),
		{ entry: 'index.html', path: 'index.html' });
	assert.deepEqual(await resolveAppEntry(root), { entry: 'index.html', path: 'index.html' });
});

test('entry resolver rejects missing, malformed, traversing, external, and non-HTML entries', async t => {
	const root = await webFixture(t);
	await write(root, 'index.html');
	await write(root, 'outside.html');
	await fs.symlink(path.join(root, 'outside.html'), path.join(root, 'linked.html'));
	for (const [value, message] of [
		['missing.html', /does not exist/], ['%zz.html', /malformed URL encoding/], ['../outside.html', /within webDir/],
		['//example.test/index.html', /local URL path/], ['https://example.test/index.html', /local URL path/], ['image.png', /HTML file/], ['linked.html', /symlinks/]
	]) await assert.rejects(resolveAppEntry(root, value), message);
	await assert.rejects(resolveAppEntry(root, undefined, { path: 'manifest.webmanifest', manifest: { start_url: '../outside.html' } }), /Web manifest start_url.*within webDir/);
	await assert.rejects(resolveAppEntry(root, undefined, { path: 'manifest.webmanifest', manifest: { start_url: 'https://example.test/' } }), /Web manifest start_url.*local URL path/);
});

test('preparation derives entry, injects bootstrap there, and preserves manifest identity metadata', async t => {
	const appRoot = await webFixture(t);
	const webRoot = path.join(appRoot, 'src');
	await write(webRoot, 'index.html', '<html><head><link rel="manifest" href="manifest.webmanifest"></head><body>public</body></html>');
	await write(webRoot, 'admin/index.html', '<html><head></head><body>admin</body></html>');
	const originalManifest = { name: 'Entry Fixture', description: 'Fixture description', start_url: '/admin/index.html?mode=app#launch', scope: '/admin/', id: '/fixture' };
	await write(webRoot, 'manifest.webmanifest', JSON.stringify(originalManifest));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '2.1.0', author: 'CoCreate LLC' }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ host: 'app.cocreate.entryfixture', apps: { id: 'app.cocreate.entryfixture', scope: './src', output: './dist' } })};\n`);
	const bundlePath = path.join(appRoot, 'native.js');
	await fs.writeFile(bundlePath, 'bootstrap fixture');
	const output = path.join(appRoot, 'prepared');
	Config.clear();
	const result = await prepareApp({ configPath, repoRoot: packageRoot, bundlePath, outputDir: output });
	assert.equal(result.manifest.entry, 'admin/index.html?mode=app#launch');
	assert.equal(result.manifest.appId, 'app.cocreate.entryfixture');
	assert.equal(result.manifest.name, 'Entry Fixture');
	assert.equal(result.manifest.description, 'Fixture description');
	assert.equal(result.manifest.version, '2.1.0');
	assert.equal(result.manifest.publisherDisplayName, 'CoCreate LLC');
	const preparedAdmin = await fs.readFile(path.join(output, 'admin/index.html'), 'utf8');
	assert.match(preparedAdmin, /data-cocreate-apps src="\.\.\/_cocreate\/apps\.js"/);
	assert.doesNotMatch(await fs.readFile(path.join(output, 'index.html'), 'utf8'), /data-cocreate-apps/);
	assert.deepEqual(JSON.parse(await fs.readFile(path.join(output, 'manifest.webmanifest'), 'utf8')), originalManifest);
});

test('doctor reports a manifest-derived entry and a useful resolution error', async t => {
	const appRoot = await webFixture(t);
	const webRoot = path.join(appRoot, 'src');
	await write(webRoot, 'index.html', '<html><head><link rel="manifest" href="manifest.webmanifest"></head></html>');
	await write(webRoot, 'admin/index.html');
	await write(webRoot, 'manifest.webmanifest', JSON.stringify({ start_url: '/admin/index.html' }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'app.cocreate.doctorentry', name: 'Doctor Entry', version: '1.0.0', webDir: './src' } })};\n`);
	const result = spawnSync(process.execPath, [path.join(packageRoot, 'scripts/doctor.mjs'), 'ios'], { cwd: appRoot, encoding: 'utf8', env: { ...process.env, COCREATE_APPS_CONFIG: configPath } });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(JSON.parse(result.stdout).configuration.metadata.resolvedEntry, 'admin/index.html');
	await write(webRoot, 'manifest.webmanifest', JSON.stringify({ start_url: '../missing.html' }));
	const invalid = spawnSync(process.execPath, [path.join(packageRoot, 'scripts/doctor.mjs'), 'ios'], { cwd: appRoot, encoding: 'utf8', env: { ...process.env, COCREATE_APPS_CONFIG: configPath } });
	assert.equal(invalid.status, 0, invalid.stderr);
	assert.match(JSON.parse(invalid.stdout).configuration.metadata.entryError, /Web manifest start_url/);
});
