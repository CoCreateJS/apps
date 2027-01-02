import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildChromeDistribution } from '../scripts/chrome/build.mjs';
import { findPythonZipTool } from '../scripts/chrome/archive.mjs';
import { resolveApplicationDefinition } from '../scripts/application-definition.mjs';
import { collectChromeDiagnostics } from '../scripts/doctor.mjs';

const packageRoot = path.resolve(import.meta.dirname, '..');

function pngHeader(width, height) {
	const header = Buffer.alloc(33);
	Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
	header.writeUInt32BE(13, 8);
	header.write('IHDR', 12, 'ascii');
	header.writeUInt32BE(width, 16);
	header.writeUInt32BE(height, 20);
	return header;
}

async function appFixture(t, { id, output = undefined, host = 'app.example.test', includeDist = true, version = '2.4.1' } = {}) {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-chrome-build-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const webRoot = path.join(appRoot, 'src');
	await fs.mkdir(path.join(webRoot, 'admin'), { recursive: true });
	await fs.writeFile(path.join(webRoot, 'index.html'), '<html><head><link rel="manifest" href="/manifest.webmanifest"></head></html>');
	await fs.writeFile(path.join(webRoot, 'admin/index.html'), '<html><head></head><body><script src="/dist/main.js"></script></body></html>');
	const serviceWorker = Buffer.from('// application PWA worker fixture\n');
	await fs.writeFile(path.join(webRoot, 'service-worker.js'), serviceWorker);
	await fs.writeFile(path.join(webRoot, 'manifest.webmanifest'), JSON.stringify({
		name: 'ZIP Fixture', description: 'Chrome archive test', start_url: '/admin/index.html',
		icons: [{ src: '/assets/icons/16x16.png', sizes: '16x16', type: 'image/png', purpose: 'any' }]
	}));
	await fs.mkdir(path.join(webRoot, 'assets/icons'), { recursive: true });
	await fs.writeFile(path.join(webRoot, 'assets/icons/16x16.png'), pngHeader(16, 16));
	const js = Buffer.from('globalThis.chromeBuildFixture = true;\n');
	if (includeDist) {
		await fs.mkdir(path.join(webRoot, 'dist/chunks'), { recursive: true });
		await fs.writeFile(path.join(webRoot, 'dist/main.js'), js);
		await fs.writeFile(path.join(webRoot, 'dist/chunks/lazy.js'), Buffer.from('globalThis.lazyFixture = true;\n'));
	}
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({
		host,
		apps: { chrome: {}, ...(id === undefined ? {} : { id }), ...(output === undefined ? {} : { output }) }
	})};\n`);
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ name: 'zip-fixture', version }));
	return { appRoot, configPath, webRoot, js, serviceWorker };
}

function inspectArchive(archivePath, sourceDirectory) {
	const script = [
		'import json, pathlib, sys, zipfile',
		'archive = zipfile.ZipFile(sys.argv[1])',
		'root = pathlib.Path(sys.argv[2])',
		'names = archive.namelist()',
		'expected = sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())',
		'print(json.dumps({"names": names, "expected": expected, "bad": archive.testzip(), "equal": all(archive.read(n) == (root / n).read_bytes() for n in names)}))'
	].join('; ');
	const result = spawnSync('python3', ['-c', script, archivePath, sourceDirectory], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	return JSON.parse(result.stdout);
}

test('builds ZIP at the default distribution path with root manifest and byte-identical staged files', async t => {
	const value = await appFixture(t);
	const result = await buildChromeDistribution({ configPath: value.configPath, packageRoot });
	assert.equal(result.archivePath, path.join(value.appRoot, 'apps/chrome/app.example.test.app-2.4.1.zip'));
	assert.equal(path.basename(result.archivePath), 'app.example.test.app-2.4.1.zip');
	assert.equal(await fs.stat(path.join(result.output, 'manifest.json')).then(stat => stat.isFile()), true);
	assert.equal(await fs.readFile(path.join(result.output, 'dist/main.js')).then(bytes => bytes.equals(value.js)), true);
	const inspected = inspectArchive(result.archivePath, result.output);
	assert.ok(inspected.names.includes('manifest.json'));
	assert.ok(inspected.names.includes('service-worker.js'));
	assert.ok(inspected.names.includes('dist/icons/16.png'));
	assert.equal(inspected.names.some(name => name.startsWith('chrome/')), false);
	assert.ok(inspected.names.includes('dist/chunks/lazy.js'));
	assert.equal(result.manifest.background.service_worker, 'service-worker.js');
	assert.equal(result.manifest.icons['16'], 'dist/icons/16.png');
	assert.deepEqual(await fs.readFile(path.join(result.output, 'service-worker.js')), value.serviceWorker);
	assert.deepEqual(inspected.names, inspected.expected);
	assert.equal(inspected.bad, null);
	assert.equal(inspected.equal, true);
	assert.ok(result.archiveBytes > 0);
	assert.equal(await fs.stat(result.output).then(stat => stat.isDirectory()), true, 'unpacked build remains available');
});

test('uses configured output path, repeats without stale assets, and excludes stale staged files', async t => {
	const value = await appFixture(t, { id: 'com.example.zip', output: './release-artifacts' });
	const first = await buildChromeDistribution({ configPath: value.configPath, packageRoot });
	assert.equal(first.archivePath, path.join(value.appRoot, 'release-artifacts/chrome/com.example.zip-2.4.1.zip'));
	await fs.writeFile(path.join(first.output, 'obsolete.js'), 'stale');
	const second = await buildChromeDistribution({ configPath: value.configPath, packageRoot });
	assert.equal(second.archivePath, first.archivePath);
	const inspected = inspectArchive(second.archivePath, second.output);
	assert.equal(inspected.names.includes('obsolete.js'), false);
	assert.equal(inspected.equal, true);
});

test('does not create an archive when preparation or archive generation fails', async t => {
	const missing = await appFixture(t, { includeDist: false });
	const expectedArchive = path.join(missing.appRoot, 'apps/chrome/app.example.test.app-2.4.1.zip');
	await assert.rejects(buildChromeDistribution({ configPath: missing.configPath, packageRoot }), /Required application distribution directory is missing/);
	await assert.rejects(fs.access(expectedArchive), { code: 'ENOENT' });
	const archiveFailure = await appFixture(t);
	const destination = path.join(archiveFailure.appRoot, 'apps/chrome/app.example.test.app-2.4.1.zip');
	await assert.rejects(buildChromeDistribution({
		configPath: archiveFailure.configPath,
		packageRoot,
		archiveTool: { available: true, command: 'python3', prefix: [] },
		archiveRun: () => ({ status: 19, stdout: '', stderr: '' })
	}), /exit code 19/);
	await assert.rejects(fs.access(destination), { code: 'ENOENT' });
});

test('Chrome doctor reports ZIP prerequisites, build paths, output and normalized application host', async t => {
	const value = await appFixture(t, { output: './release-artifacts', host: 'wss://app.example.test:8443' });
	const application = await resolveApplicationDefinition({ configPath: value.configPath, cwd: value.appRoot, packageRoot });
	const run = (command, args) => command === 'python3' && args.join(' ').includes('zipfile-ready')
		? { status: 0, stdout: '3.12.3\nzipfile-ready\n', stderr: '' }
		: { status: 127, stdout: '', stderr: '', error: { code: 'ENOENT' } };
	const ready = collectChromeDiagnostics({
		packageRoot, application, env: {}, run
	});
	assert.equal(ready.readiness, 'ready-for-zip-build');
	assert.equal(ready.tools.pythonZip.available, true);
	assert.equal(ready.compiledDistribution.status, 'available');
	assert.equal(ready.archive.path, path.join(value.appRoot, 'release-artifacts/chrome/app.example.test.app-2.4.1.zip'));
	assert.equal(ready.origin.status, 'valid');
	assert.equal(ready.origin.value, 'https://app.example.test:8443');
	assert.deepEqual(ready.warnings, []);
	const missing = collectChromeDiagnostics({
		packageRoot, appRoot: value.appRoot,
		env: {}, application: { ...application, host: '' },
		run: () => ({ status: 127, stdout: '', stderr: '', error: { code: 'ENOENT' } })
	});
	assert.equal(missing.readiness, 'missing-prerequisites');
	assert.equal(missing.tools.pythonZip.available, false);
	assert.match(missing.missing.join(' '), /Python 3/);
	assert.equal(missing.origin.status, 'not-configured');
	assert.match(missing.missing.join(' '), /required top-level host is not configured/);
	const invalidHost = collectChromeDiagnostics({
		packageRoot, appRoot: value.appRoot, env: {}, application: { ...application, host: 'ftp://app.example.test' }, run
	});
	assert.equal(invalidHost.origin.status, 'invalid');
	assert.match(invalidHost.missing.join(' '), /configured host must be a valid hostname/);
});

test('Python ZIP tool detection accepts the Windows launcher and reports unavailable candidates', () => {
	const calls = [];
	const available = findPythonZipTool({ host: 'win32', run(command, args) {
		calls.push([command, args]);
		return command === 'py' ? { status: 0, stdout: '3.12.3\nzipfile-ready\n' } : { status: 1, stdout: '' };
	} });
	assert.deepEqual(calls[0][0], 'py');
	assert.deepEqual(calls[0][1].slice(0, 1), ['-3']);
	assert.equal(available.available, true);
	assert.equal(available.version, '3.12.3');
	const unavailable = findPythonZipTool({ host: 'linux', run: () => ({ status: 127, error: { code: 'ENOENT' } }) });
	assert.equal(unavailable.available, false);
	const tooOld = findPythonZipTool({ host: 'linux', run: () => ({ status: 0, stdout: '3.7.9\nzipfile-ready\n' }) });
	assert.equal(tooOld.available, false);
	assert.match(tooOld.error, /Python 3\.8 or newer/);
});
