import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { transformHTMLResources } from '../scripts/chrome/transform-html.mjs';

async function makeStagedRoot(t) {
	const root = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-chrome-transform-'));
	t.after(() => fs.rm(root, { recursive: true, force: true }));
	for (const [relative, contents] of [
		['dist/app.js', 'window.app = true;'],
		['assets/local.png', 'image bytes'],
		['admin/theme.css', 'body { color: red; }']
	]) {
		const file = path.join(root, relative);
		await fs.mkdir(path.dirname(file), { recursive: true });
		await fs.writeFile(file, contents);
	}
	return root;
}

test('keeps staged and absolute resources, remotes unstaged root and document-relative resources, and preserves URL state', async t => {
	const stagedRoot = await makeStagedRoot(t);
	const source = [
		'<link rel="stylesheet" href="./theme.css?theme=1#main">',
		'<img src="/assets/local.png?size=2#preview">',
		'<img src="../images/remote.png?width=4#crop">',
		'<div src="/components/menu.html?source=dashboard#section"></div>',
		'<div onload.src="../auth/index.html?tab=sign-in#form"></div>',
		'<img srcset="/assets/local.png 1x, ../images/remote.png?scale=2 2x">',
		'<script src="/dist/app.js"></script>',
		'<a href="/auth/">navigation</a><a state.href="/admin/">state navigation</a>',
		'<div onload.src="$data.view"></div><div src="{{page.path}}"></div>',
		'<img src="https://cdn.example.test/image.png"><img src="//cdn.example.test/other.png">',
		'<img src="data:image/svg+xml,%3Csvg%3E"><img src="#icon"><img src="mailto:help@example.test">',
		'<!-- <img src="/commented.png"> -->',
		'<script>const markup = \'<img src="/inside-script.png">\';</script>'
	].join('\n');
	const result = await transformHTMLResources(source, {
		documentPath: 'admin/index.html', stagedRoot, origin: 'https://app.example.test'
	});
	assert.match(result.html, /href="\.\/theme\.css\?theme=1#main"/);
	assert.match(result.html, /src="\/assets\/local\.png\?size=2#preview"/);
	assert.match(result.html, /src="https:\/\/app\.example\.test\/images\/remote\.png\?width=4#crop"/);
	assert.match(result.html, /src="https:\/\/app\.example\.test\/components\/menu\.html\?source=dashboard#section"/);
	assert.match(result.html, /onload\.src="https:\/\/app\.example\.test\/auth\/index\.html\?tab=sign-in#form"/);
	assert.match(result.html, /srcset="\/assets\/local\.png 1x, https:\/\/app\.example\.test\/images\/remote\.png\?scale=2 2x"/);
	assert.match(result.html, /<script src="\/dist\/app\.js"><\/script>/);
	assert.match(result.html, /href="\/auth\/"/);
	assert.match(result.html, /state\.href="\/admin\/"/);
	assert.match(result.html, /onload\.src="\$data\.view"/);
	assert.match(result.html, /src="\{\{page\.path\}\}"/);
	assert.match(result.html, /https:\/\/cdn\.example\.test\/image\.png/);
	assert.match(result.html, /\/\/cdn\.example\.test\/other\.png/);
	assert.match(result.html, /data:image\/svg\+xml,%3Csvg%3E/);
	assert.match(result.html, /src="#icon"/);
	assert.match(result.html, /src="mailto:help@example\.test"/);
	assert.match(result.html, /\/commented\.png/);
	assert.match(result.html, /\/inside-script\.png/);
	assert.equal(result.missingExecutables.length, 0);
	assert.equal(result.unresolved.length, 0);
	assert.equal(result.rewrites.length, 4);
});

test('does not redirect missing JavaScript and reports it as a required local executable', async t => {
	const staged = await makeStagedRoot(t);
	const result = await transformHTMLResources('<script src="../dist/missing.js?v=1#part"></script>', {
		documentPath: 'admin/index.html', stagedRoot: staged, origin: 'https://app.example.test'
	});
	assert.equal(result.html, '<script src="../dist/missing.js?v=1#part"></script>');
	assert.deepEqual(result.missingExecutables, [{
		document: 'admin/index.html', reference: '../dist/missing.js?v=1#part', resolvedPath: 'dist/missing.js'
	}]);
});

test('reports missing top-level host without guessing from application paths and preserves source text', async t => {
	const staged = await makeStagedRoot(t);
	const source = '<div src="/components/menu.html"></div><a href="/admin/">Navigate</a>';
	const result = await transformHTMLResources(source, { documentPath: 'admin/index.html', stagedRoot: staged });
	assert.equal(result.html, source);
	assert.equal(result.rewrites.length, 0);
	assert.deepEqual(result.unresolved, [{
		document: 'admin/index.html', reference: '/components/menu.html', resolvedPath: 'components/menu.html',
		reason: 'top-level host is not configured'
	}]);
});

test('reports invalid traversal references and produces deterministic transformed bytes', async t => {
	const staged = await makeStagedRoot(t);
	const source = '<img src="../../outside.png"><img src="../images/a.png?x=1&amp;y=2">';
	const first = await transformHTMLResources(source, { documentPath: 'admin/index.html', stagedRoot: staged, origin: 'https://app.example.test' });
	const second = await transformHTMLResources(source, { documentPath: 'admin/index.html', stagedRoot: staged, origin: 'https://app.example.test' });
	assert.equal(first.html, second.html);
	assert.match(first.html, /https:\/\/app\.example\.test\/images\/a\.png\?x=1&amp;y=2/);
	assert.equal(first.unresolved[0].reason, 'unsafe-or-invalid-local-path');
});
