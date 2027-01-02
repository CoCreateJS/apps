import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { normalizeApplicationDefinition, resolveApplicationDefinition } from '../scripts/application-definition.mjs';

async function fixture(t, { scope = 'src', manifest = { name: 'Fixture App', start_url: '/admin/index.html', scope: '/' } } = {}) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-application-definition-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const source = path.join(root, scope);
	await fs.mkdir(path.join(source, 'admin'), { recursive: true });
	await fs.writeFile(path.join(source, 'admin/index.html'), '<!doctype html><html><head></head><body>admin</body></html>');
	if (manifest !== null) await fs.writeFile(path.join(source, 'manifest.webmanifest'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
	await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture-app', version: '2.1.0', description: 'Fixture package', author: 'CoCreate LLC' }));
	return { root, source, configPath: path.join(root, 'CoCreate.config.js') };
}

async function normalize(value, apps = {}, host = 'dev.cocreatejs.com') {
	return normalizeApplicationDefinition({ config: { apps, host }, projectRoot: value.root, configPath: value.configPath });
}

test('minimal config defaults to src, src manifest, manifest start_url, hostname id, and apps output', async t => {
	const value = await fixture(t);
	const result = await normalize(value, { chrome: {}, android: {}, ios: {}, windows: {} });
	assert.equal(result.host, 'dev.cocreatejs.com');
	assert.equal(result.id, 'dev.cocreatejs.com.app');
	assert.equal(result.sourceScope, value.source);
	assert.equal(result.webManifest.path, 'manifest.webmanifest');
	assert.equal(result.start.path, 'admin/index.html');
	assert.equal(result.start.url, 'admin/index.html');
	assert.equal(result.outputRoot, path.join(value.root, 'apps'));
	assert.equal(result.metadata.name, 'Fixture App');
	assert.equal(result.metadata.version, '2.1.0');
	assert.equal(result.metadata.publisherDisplayName, 'CoCreate LLC');
	for (const platform of ['chrome', 'android', 'ios', 'windows']) assert.deepEqual(result.platforms[platform], {});
});

test('custom scope, scope-relative explicit start URL, output, and shared metadata overrides normalize', async t => {
	const value = await fixture(t, { scope: 'website', manifest: { name: 'Manifest Name', description: 'Manifest Description', start_url: '/admin/index.html' } });
	const result = await normalize(value, {
		scope: './website/', start_url: 'admin/?mode=app#launch', id: 'custom.example.app', output: './release/apps/',
		name: 'Configured Name', description: 'Configured Description', short_name: 'Configured',
		theme_color: '#123456', background_color: '#abcdef', icons: [{ src: 'icons/custom.png' }],
		publisher: 'CN=Configured Publisher', publisherDisplayName: 'Configured Publisher'
	});
	assert.equal(result.sourceScope, value.source);
	assert.equal(result.start.path, 'admin/index.html');
	assert.equal(result.start.url, 'admin/index.html?mode=app#launch');
	assert.equal(result.id, 'custom.example.app');
	assert.equal(result.outputRoot, path.join(value.root, 'release/apps'));
	assert.equal(result.metadata.name, 'Configured Name');
	assert.equal(result.metadata.description, 'Configured Description');
	assert.equal(result.metadata.short_name, 'Configured');
	assert.deepEqual(result.metadata.icons, [{ src: 'icons/custom.png' }]);
	assert.equal(result.metadata.theme_color, '#123456');
	assert.equal(result.metadata.background_color, '#abcdef');
	assert.equal(result.metadata.publisher, 'CN=Configured Publisher');
	assert.equal(result.metadata.publisherDisplayName, 'Configured Publisher');
});

test('conventional manifest allows manifest start_url without source index.html', async t => {
	const value = await fixture(t);
	const result = await normalize(value);
	assert.equal(result.start.filesystemPath, path.join(value.source, 'admin/index.html'));
	assert.equal(result.webManifest.contents.start_url, '/admin/index.html');
});

test('explicit nested HTML manifest link and relative manifest start_url resolve safely', async t => {
	const value = await fixture(t, { scope: 'nested', manifest: null });
	await fs.mkdir(path.join(value.source, 'config'), { recursive: true });
	await fs.writeFile(path.join(value.source, 'index.html'), '<html><head><link rel="manifest" href="config/manifest.webmanifest"></head></html>');
	await fs.writeFile(path.join(value.source, 'config/manifest.webmanifest'), JSON.stringify({ name: 'Nested', start_url: '../admin/index.html?x=1#top' }));
	const result = await normalize(value, { scope: './nested' });
	assert.equal(result.webManifest.path, 'config/manifest.webmanifest');
	assert.equal(result.start.path, 'admin/index.html');
	assert.equal(result.start.url, 'admin/index.html?x=1#top');
	assert.deepEqual(JSON.parse(await fs.readFile(path.join(value.source, 'config/manifest.webmanifest'), 'utf8')),
		{ name: 'Nested', start_url: '../admin/index.html?x=1#top' });
});

test('explicit start_url overrides manifest start_url; directory entry selects index.html', async t => {
	const value = await fixture(t, { manifest: { name: 'Fixture', start_url: '/missing.html' } });
	await fs.mkdir(path.join(value.source, 'launch'), { recursive: true });
	await fs.writeFile(path.join(value.source, 'launch/index.html'), '<html><head></head></html>');
	const result = await normalize(value, { start_url: './src/launch/?view=compact#home' });
	assert.equal(result.start.path, 'launch/index.html');
	assert.equal(result.start.url, 'launch/index.html?view=compact#home');
});

test('manifest start_url falls back to scope index.html', async t => {
	const value = await fixture(t, { manifest: { name: 'Fixture' } });
	await fs.writeFile(path.join(value.source, 'index.html'), '<html><head></head></html>');
	assert.equal((await normalize(value)).start.path, 'index.html');
});

test('Config resolves a branch host from the consuming fixture project CWD', async t => {
	const value = await fixture(t);
	execFileSync('git', ['init', '--initial-branch=dev'], { cwd: value.root, stdio: 'ignore' });
	await fs.writeFile(value.configPath, `module.exports = ${JSON.stringify({ apps: {}, host: { $branch: { dev: 'dev.fixture.test', test: 'test.fixture.test' } } })};\n`);
	const script = `import { resolveApplicationDefinition } from ${JSON.stringify(new URL(`file://${path.resolve(import.meta.dirname, '../scripts/application-definition.mjs')}`).href)};\nconst app = await resolveApplicationDefinition({ configPath: ${JSON.stringify(value.configPath)}, cwd: process.cwd() });\nconsole.log(app.host + '|' + app.id);`;
	const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { cwd: value.root, encoding: 'utf8' });
	assert.equal(child.status, 0, child.stderr);
	assert.match(child.stdout, /dev\.fixture\.test\|dev\.fixture\.test\.app/);
});

test('required unresolved host uses Config prompting even when apps.id is explicit', async t => {
	const value = await fixture(t);
	await fs.writeFile(value.configPath, `module.exports = { apps: { id: 'explicit.example.app' } };\n`);
	const home = path.join(value.root, 'isolated-home');
	await fs.mkdir(home);
	const script = `import { resolveApplicationDefinition } from ${JSON.stringify(new URL(`file://${path.resolve(import.meta.dirname, '../scripts/application-definition.mjs')}`).href)};\nconst app = await resolveApplicationDefinition({ configPath: ${JSON.stringify(value.configPath)}, cwd: process.cwd() });\nconsole.log('RESOLVED_HOST=' + app.host);`;
	const child = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
		cwd: value.root, input: 'prompted.example.test\n', encoding: 'utf8', env: { ...process.env, HOME: home }
	});
	assert.equal(child.status, 0, child.stderr);
	assert.match(child.stdout, /Application backend host:/);
	assert.match(child.stdout, /RESOLVED_HOST=prompted\.example\.test/);
});

test('host rejects missing, ambiguous, malformed, and unsupported values; explicit id does not remove host requirement', async t => {
	const value = await fixture(t);
	await assert.rejects(normalizeApplicationDefinition({ config: { apps: { id: 'explicit.example.app' } }, projectRoot: value.root, configPath: value.configPath }), /Required configuration "host"/);
	for (const host of ['a.example,b.example', 'https://user:pass@example.test', 'https://example.test/path', 'ftp://example.test', 'not a host'])
		await assert.rejects(normalize(value, { id: 'explicit.example.app' }, host), /Configured host/);
	await assert.rejects(normalize(value, { id: '../outside' }), /Application identity/);
	const qualified = await normalize(value, {}, 'wss://Dev.Example.Test:8443');
	assert.equal(qualified.host, 'wss://Dev.Example.Test:8443');
	assert.equal(qualified.hostname, 'dev.example.test');
	assert.equal(qualified.id, 'dev.example.test.app');
});

test('missing scope, missing manifest, malformed manifest, and missing or unsafe entries fail', async t => {
	const value = await fixture(t);
	await assert.rejects(normalize(value, { scope: './missing' }), /source scope.*does not exist/);
	await assert.rejects(normalize(value, { start_url: './src/missing.html' }), /Starting document.*does not exist/);
	await assert.rejects(normalize(value, { start_url: '../outside.html' }), /outside the application source scope/);
	await assert.rejects(normalize(value, { start_url: 'https://example.test/index.html' }), /must be a local URL path/);
	await assert.rejects(normalize(value, { start_url: './src/%zz.html' }), /malformed URL encoding/);
	const noManifest = await fixture(t, { manifest: null });
	await assert.rejects(normalize(noManifest), /required web manifest/);
	const malformed = await fixture(t, { manifest: '{not json' });
	await assert.rejects(normalize(malformed), /manifest\.webmanifest.*malformed JSON/);
});

test('multiple manifest candidates and non-object platform config fail without changing manifest contents', async t => {
	const value = await fixture(t);
	const original = await fs.readFile(path.join(value.source, 'manifest.webmanifest'), 'utf8');
	await fs.writeFile(path.join(value.source, 'admin/index.html'), '<html><head><link rel="manifest" href="/alternate.webmanifest"></head></html>');
	await fs.writeFile(path.join(value.source, 'alternate.webmanifest'), JSON.stringify({ name: 'Alternate' }));
	await assert.rejects(normalize(value), /Conflicting web manifests/);
	await fs.writeFile(path.join(value.source, 'admin/index.html'), '<html><head></head></html>');
	await assert.rejects(normalize(value, { chrome: [] }), /apps\.chrome must be an object/);
	assert.equal(await fs.readFile(path.join(value.source, 'manifest.webmanifest'), 'utf8'), original);
});

test('output root defaults to apps, accepts custom roots, and rejects source overlap', async t => {
	const value = await fixture(t);
	assert.equal((await normalize(value)).outputRoot, path.join(value.root, 'apps'));
	assert.equal((await normalize(value, { output: './release' })).outputRoot, path.join(value.root, 'release'));
	await assert.rejects(normalize(value, { output: './src/generated' }), /inside the application source scope/);
	await assert.rejects(normalize(value, { output: '' }), /apps.output must be a nonempty filesystem path/);
});
