import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(packageRoot, 'bin/cocreate-apps.mjs');

async function appFixture(t, name = 'apps cli app with spaces') {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), `${name.replaceAll(' ', '-')}-`));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	return appRoot;
}

function invoke(appRoot, args, env = {}) {
	return spawnSync(process.execPath, [cliPath, ...args], {
		cwd: appRoot,
		env: { ...process.env, INIT_CWD: appRoot, ...env },
		encoding: 'utf8'
	});
}

const artworkConfig = (source = './missing master.png') => ({
	source,
	output: './generated artwork',
	icons: [{ src: '512x512.png', sizes: '512x512', type: 'image/png' }]
});

test('CLI help advertises artwork generation and missing or unsupported targets fail clearly', () => {
	const appRoot = process.cwd();
	const help = invoke(appRoot, ['--help']);
	assert.equal(help.status, 0, help.stderr);
	assert.match(help.stdout, /cocreate-apps generate icons/);

	const missing = invoke(appRoot, ['generate']);
	assert.equal(missing.status, 2);
	assert.match(missing.stderr, /Missing generation target/);

	const unsupported = invoke(appRoot, ['generate', 'images']);
	assert.equal(unsupported.status, 2);
	assert.match(unsupported.stderr, /Unsupported generation target: images/);
});

test('default and explicit relative or absolute configs reach the existing generator', async t => {
	const appRoot = await appFixture(t);
	const defaultConfig = path.join(appRoot, 'CoCreate.icons.js');
	await fs.writeFile(defaultConfig, `export default ${JSON.stringify(artworkConfig())};\n`);
	const defaultRun = invoke(appRoot, ['generate', 'icons']);
	assert.notEqual(defaultRun.status, 0);
	assert.match(defaultRun.stderr, /Master artwork not found: .*missing master\.png/);

	const nestedDirectory = path.join(appRoot, 'nested config');
	await fs.mkdir(nestedDirectory);
	const explicitConfig = path.join(nestedDirectory, 'artwork.json');
	await fs.writeFile(explicitConfig, JSON.stringify(artworkConfig('./also missing.png')));
	for (const args of [
		['generate', 'icons', path.relative(appRoot, explicitConfig)],
		['generate', 'icons', '--config', explicitConfig]
	]) {
		const result = invoke(appRoot, args);
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /Master artwork not found: .*nested config.*also missing\.png/);
	}
});

test('missing default artwork configuration produces a nonzero actionable diagnostic', async t => {
	const appRoot = await appFixture(t, 'apps cli missing config app');
	const result = invoke(appRoot, ['generate', 'icons']);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Artwork configuration was not found.*CoCreate\.icons\.js/);
});

test('npm apps script retains the invoking application directory', async t => {
	const appRoot = await appFixture(t, 'apps npm cli app with spaces');
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ scripts: { apps: `node ${JSON.stringify(cliPath)}` } }));
	await fs.writeFile(path.join(appRoot, 'CoCreate.icons.js'), `export default ${JSON.stringify(artworkConfig())};\n`);
	const result = spawnSync('npm', ['run', 'apps', '--', 'generate', 'icons'], {
		cwd: appRoot,
		env: { ...process.env },
		encoding: 'utf8'
	});
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Master artwork not found: .*missing master\.png/);
});

test('generator prerequisite errors propagate through the CLI', async t => {
	const appRoot = await appFixture(t, 'apps cli prerequisites');
	const configPath = path.join(appRoot, 'CoCreate.icons.js');
	await fs.writeFile(path.join(appRoot, 'master.png'), 'controlled placeholder');
	await fs.writeFile(configPath, `export default ${JSON.stringify(artworkConfig('./master.png'))};\n`);

	const missingCanvas = invoke(appRoot, ['generate', 'icons'], { COCREATE_CANVAS_PATH: path.join(appRoot, 'missing Canvas bundle') });
	assert.notEqual(missingCanvas.status, 0);
	assert.match(missingCanvas.stderr, /CoCreate Canvas browser build not found/);

	const canvasPath = path.join(appRoot, 'Canvas bundle.js');
	await fs.writeFile(canvasPath, '');
	const missingBrowser = invoke(appRoot, ['generate', 'icons'], {
		COCREATE_CANVAS_PATH: canvasPath,
		CHROMIUM_PATH: path.join(appRoot, 'missing browser'),
		PATH: ''
	});
	assert.notEqual(missingBrowser.status, 0);
	assert.match(missingBrowser.stderr, /Chromium executable failed its version check/);
});

test('unrelated preparation does not dispatch artwork generation', async t => {
	const appRoot = await appFixture(t, 'apps cli isolated commands');
	const result = invoke(appRoot, ['prepare'], {
		COCREATE_APPS_CONFIG: path.join(appRoot, 'missing app config'),
		CHROMIUM_PATH: path.join(appRoot, 'missing browser'),
		COCREATE_CANVAS_PATH: path.join(appRoot, 'missing Canvas bundle')
	});
	assert.notEqual(result.status, 0);
	assert.doesNotMatch(result.stderr, /Master artwork not found|Chromium unavailable|Canvas browser build not found/);
});
