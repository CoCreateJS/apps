import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const projectRoot = path.resolve(import.meta.dirname, '..');
const generatorPath = path.join(projectRoot, 'scripts/generate-assets.mjs');
const canvasPath = path.resolve(projectRoot, '../canvas/dist/CoCreate-canvas.min.js');
const chromiumCandidates = [process.env.CHROMIUM_PATH, 'chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'];
try {
	for (const directory of await fs.readdir(path.join(os.homedir(), '.cache/ms-playwright'))) {
		if (!directory.startsWith('chromium_headless_shell-') && !directory.startsWith('chromium-')) continue;
		chromiumCandidates.push(path.join(os.homedir(), '.cache/ms-playwright', directory, 'chrome-headless-shell-linux64/chrome-headless-shell'));
		chromiumCandidates.push(path.join(os.homedir(), '.cache/ms-playwright', directory, 'chrome-linux64/chrome'));
	}
} catch {}
const chromiumPath = chromiumCandidates.filter(Boolean).find(candidate => spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 2000 }).status === 0);
const environmentUnavailable = !chromiumPath ? 'Chromium is unavailable' : !await fs.access(canvasPath).then(() => true, () => false) ? 'CoCreate Canvas browser build is unavailable' : false;
const environmentOptions = { skip: environmentUnavailable };
const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');

async function fixture(t) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cocreate-assets-filesystem-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	const app = path.join(root, 'app with spaces');
	const output = path.join(app, 'output with spaces');
	await fs.mkdir(app, { recursive: true });
	const master = path.join(app, 'master.png');
	await fs.writeFile(master, onePixelPng);
	return { root, app, output, master };
}

async function generate(value, { output = value.output, icons = [], relativeConfigOutput = false } = {}) {
	const configPath = path.join(value.app, 'CoCreate.icons.js');
	const configuredOutput = relativeConfigOutput ? path.relative(value.app, output) : output;
	const config = { source: value.master, output: configuredOutput, icons };
	await fs.writeFile(configPath, `export default ${JSON.stringify(config)};\n`);
	return spawnSync(process.execPath, [generatorPath, configPath], {
		cwd: value.app,
		encoding: 'utf8',
		env: { ...process.env, CHROMIUM_PATH: chromiumPath, COCREATE_CHROMIUM_NO_SANDBOX: '1', COCREATE_CANVAS_PATH: canvasPath }
	});
}

const icon = (src, sizes = '16x16') => ({ src, sizes, type: 'image/png' });

async function snapshot(directory) {
	const entries = [];
	const visit = async current => {
		for (const entry of (await fs.readdir(current, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
			const filename = path.join(current, entry.name);
			const relativeName = path.relative(directory, filename);
			if (entry.isSymbolicLink()) entries.push([relativeName, 'symlink', await fs.readlink(filename)]);
			else if (entry.isDirectory()) { entries.push([relativeName, 'directory']); await visit(filename); }
			else entries.push([relativeName, 'file', createHash('sha256').update(await fs.readFile(filename)).digest('hex')]);
		}
	};
	try { await visit(directory); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	return entries;
}

function assertSuccess(result) {
	assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('generator preserves ordinary directories, output root forms, shared paths, and contained directory symlinks', environmentOptions, async t => {
	const value = await fixture(t);
	await fs.mkdir(path.join(value.output, 'already', 'nested'), { recursive: true });
	await fs.writeFile(path.join(value.output, 'replace.png'), 'replace me');
	const result = await generate(value, { icons: [
		icon('replace.png'), icon('new/nested/one.png'), icon('new/nested/two.png'), icon('already/nested/three.png')
	] });
	assertSuccess(result);
	for (const filename of ['replace.png', 'new/nested/one.png', 'new/nested/two.png', 'already/nested/three.png']) {
		assert.equal((await fs.readFile(path.join(value.output, filename))).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
	}

	const relativeOutput = path.join(value.app, 'relative output');
	const relativeResult = await generate(value, { output: relativeOutput, relativeConfigOutput: true, icons: [icon('nested/file.png')] });
	assertSuccess(relativeResult);
	assert.equal((await fs.stat(path.join(relativeOutput, 'nested/file.png'))).isFile(), true);

	const linkTarget = path.join(value.root, 'configured output target');
	const outputLink = path.join(value.app, 'configured output link');
	await fs.mkdir(linkTarget);
	await fs.symlink(linkTarget, outputLink, 'dir');
	const linkedRootResult = await generate(value, { output: outputLink, icons: [icon('root-link/file.png')] });
	assertSuccess(linkedRootResult);
	assert.equal((await fs.stat(path.join(linkTarget, 'root-link/file.png'))).isFile(), true);

	const inside = path.join(value.output, 'inside target');
	await fs.mkdir(inside);
	await fs.symlink(inside, path.join(value.output, 'inside link'), 'dir');
	const internalLinkResult = await generate(value, { icons: [icon('inside link/new/file.png')] });
	assertSuccess(internalLinkResult);
	assert.equal((await fs.stat(path.join(inside, 'new/file.png'))).isFile(), true);
});

test('escaping nested symlinks are rejected before any external mutation', environmentOptions, async t => {
	for (const setup of ['first-component', 'after-existing-components', 'similarly-prefixed-sibling']) {
		const value = await fixture(t);
		await fs.mkdir(value.output);
		const external = setup === 'similarly-prefixed-sibling' ? path.join(value.root, 'output with spaces-sibling') : path.join(value.root, 'external');
		await fs.mkdir(external);
		const linkParent = setup === 'after-existing-components' ? path.join(value.output, 'existing', 'components') : value.output;
		await fs.mkdir(linkParent, { recursive: true });
		const link = path.join(linkParent, 'escape');
		await fs.symlink(external, link, 'dir');
		const before = await snapshot(external);
		const destination = setup === 'first-component'
			? 'escape/new-directory/nested/icon.png'
			: setup === 'after-existing-components'
				? 'existing/components/escape/new-directory/nested/icon.png'
				: 'escape/new-directory/nested/icon.png';
		const result = await generate(value, { icons: [icon(destination)] });
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /resolves outside configured directory/);
		assert.deepEqual(await snapshot(external), before);
	}
});

test('dangling symlinks and symlink loops fail without changing their targets', environmentOptions, async t => {
	for (const kind of ['dangling', 'loop']) {
		const value = await fixture(t);
		await fs.mkdir(value.output);
		const external = path.join(value.root, 'external');
		await fs.mkdir(external);
		await fs.writeFile(path.join(external, 'keep.txt'), 'keep');
		const before = await snapshot(external);
		if (kind === 'dangling') await fs.symlink(path.join(external, 'missing'), path.join(value.output, 'link'));
		else {
			await fs.symlink('loop-two', path.join(value.output, 'loop-one'));
			await fs.symlink('loop-one', path.join(value.output, 'loop-two'));
		}
		const result = await generate(value, { icons: [icon(kind === 'dangling' ? 'link/new/file.png' : 'loop-one/new/file.png')] });
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /output directory|cannot resolve/i);
		assert.deepEqual(await snapshot(external), before);
	}
});

test('final symlinks, file-as-directory, absolute and traversal destinations, and duplicate paths fail safely', environmentOptions, async t => {
	const value = await fixture(t);
	await fs.mkdir(value.output);
	const external = path.join(value.root, 'external');
	await fs.mkdir(external);
	await fs.writeFile(path.join(external, 'keep.png'), 'keep');
	const before = await snapshot(external);
	await fs.symlink(path.join(external, 'keep.png'), path.join(value.output, 'final-link.png'));
	let result = await generate(value, { icons: [icon('final-link.png')] });
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /output file cannot be a symbolic link/);
	assert.deepEqual(await snapshot(external), before);

	await fs.writeFile(path.join(value.output, 'file-component'), 'regular file');
	result = await generate(value, { icons: [icon('file-component/child/icon.png')] });
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /not a directory/);

	for (const destination of ['../outside/icon.png', path.join(value.root, 'absolute.png')]) {
		result = await generate(value, { icons: [icon(destination)] });
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /output escapes configured directory/);
	}

	result = await generate(value, { icons: [icon('duplicate/file.png'), icon('duplicate/file.png')] });
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /duplicate output destination/);

	const inside = path.join(value.output, 'resolved duplicate target');
	await fs.mkdir(inside);
	await fs.symlink(inside, path.join(value.output, 'resolved duplicate link'), 'dir');
	result = await generate(value, { icons: [icon('resolved duplicate target/file.png'), icon('resolved duplicate link/file.png')] });
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /duplicate output destination/);
	assert.deepEqual(await snapshot(external), before);
});
