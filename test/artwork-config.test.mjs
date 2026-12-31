import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadArtworkConfig } from '../scripts/artwork-config.mjs';

async function fixture(t, name = 'artwork config app') {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), `${name.replaceAll(' ', '-')}-`));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    return directory;
}

const sample = ({ source = './missing master.png', output = './generated artwork' } = {}) => ({
    source,
    output,
    icons: [{ src: '512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }]
});

test('discovers the default config in the invocation directory without requiring artwork', async t => {
    const app = await fixture(t, 'artwork default app with spaces');
    const configPath = path.join(app, 'CoCreate.icons.js');
    const config = sample();
    await fs.writeFile(configPath, `export default ${JSON.stringify(config)};\n`);
    const loaded = await loadArtworkConfig(undefined, { cwd: app });
    assert.equal(loaded.configPath, configPath);
    assert.equal(loaded.configDirectory, app);
    assert.equal(loaded.sourcePath, path.join(app, 'missing master.png'));
    assert.equal(loaded.outputDirectory, path.join(app, 'generated artwork'));
    assert.deepEqual(loaded.config, config);
    await assert.rejects(fs.stat(loaded.sourcePath), { code: 'ENOENT' });
    await assert.rejects(fs.stat(loaded.outputDirectory), { code: 'ENOENT' });
});

test('default discovery honors npm INIT_CWD', async t => {
    const app = await fixture(t, 'artwork npm invocation app');
    const other = await fixture(t, 'artwork package cwd');
    const configPath = path.join(app, 'CoCreate.icons.js');
    await fs.writeFile(configPath, `export default ${JSON.stringify(sample())};\n`);
    const modulePath = new URL('../scripts/artwork-config.mjs', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import {loadArtworkConfig} from ${JSON.stringify(modulePath)}; console.log((await loadArtworkConfig()).configPath);`], {
        cwd: other,
        env: { ...process.env, INIT_CWD: app },
        encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), configPath);
});

test('loads explicit relative and absolute JavaScript configs from paths with spaces', async t => {
    const app = await fixture(t, 'artwork explicit app with spaces');
    const nested = path.join(app, 'nested configs', 'with spaces');
    const configPath = path.join(nested, 'artwork.js');
    const config = sample({ source: './source with spaces.png', output: '../generated output' });
    await fs.mkdir(nested, { recursive: true });
    await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ type: 'module' }));
    await fs.writeFile(configPath, `export default ${JSON.stringify(config)};\n`);

    const relative = await loadArtworkConfig(path.relative(app, configPath), { cwd: app });
    const absolute = await loadArtworkConfig(configPath, { cwd: os.tmpdir() });
    for (const loaded of [relative, absolute]) {
        assert.equal(loaded.configPath, configPath);
        assert.equal(loaded.sourcePath, path.join(nested, 'source with spaces.png'));
        assert.equal(loaded.outputDirectory, path.resolve(nested, '../generated output'));
        assert.deepEqual(loaded.config, config);
        assert.equal(loaded.config.icons[0].src, '512x512.png');
    }
});

test('loads CommonJS and JSON configs alongside the existing ESM conventions', async t => {
    const app = await fixture(t, 'artwork legacy module app');
    const commonJsPath = path.join(app, 'legacy.js');
    const jsonPath = path.join(app, 'icons.json');
    const config = sample();
    await fs.writeFile(commonJsPath, `module.exports = ${JSON.stringify(config)};\n`);
    await fs.writeFile(jsonPath, JSON.stringify(config));
    assert.deepEqual((await loadArtworkConfig(commonJsPath)).config, config);
    await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ type: 'module' }));
    assert.deepEqual((await loadArtworkConfig(jsonPath)).config, config);
});

test('preserves absolute source and output paths without mutating declarations', async t => {
    const app = await fixture(t, 'artwork absolute path app');
    const configPath = path.join(app, 'CoCreate.icons.js');
    const config = sample({ source: path.join(app, 'outside master.png'), output: path.join(app, 'absolute output') });
    await fs.writeFile(configPath, `export default ${JSON.stringify(config)};\n`);
    const loaded = await loadArtworkConfig(configPath);
    assert.equal(loaded.sourcePath, config.source);
    assert.equal(loaded.outputDirectory, config.output);
    assert.deepEqual(loaded.config, config);
});

test('reports missing config, invalid syntax, and invalid exports clearly', async t => {
    const app = await fixture(t, 'artwork invalid config app');
    await assert.rejects(loadArtworkConfig(undefined, { cwd: app }), /Artwork configuration was not found.*CoCreate\.icons\.js/);
    await assert.rejects(loadArtworkConfig('missing.js', { cwd: app }), /Selected artwork configuration does not exist/);

    const syntaxPath = path.join(app, 'syntax.js');
    await fs.writeFile(syntaxPath, 'export default { source: ;');
    await assert.rejects(loadArtworkConfig(syntaxPath), /Could not load artwork configuration.*Unexpected token/);

    const invalidPath = path.join(app, 'invalid-export.js');
    await fs.writeFile(invalidPath, 'export default 42;');
    await assert.rejects(loadArtworkConfig(invalidPath), /must export a nonempty object/);
});

test('loading is independent of master, output, browser, and Canvas availability', async t => {
    const app = await fixture(t, 'artwork independent app');
    const configPath = path.join(app, 'CoCreate.icons.js');
    const outputDirectory = path.join(app, 'not created');
    await fs.writeFile(configPath, `export default ${JSON.stringify(sample({ source: './absent.png', output: './not created' }))};\n`);
    const modulePath = new URL('../scripts/artwork-config.mjs', import.meta.url).href;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', `import {loadArtworkConfig} from ${JSON.stringify(modulePath)}; const loaded=await loadArtworkConfig(); console.log(JSON.stringify({sourcePath:loaded.sourcePath,outputDirectory:loaded.outputDirectory}));`], {
        cwd: app,
        env: { ...process.env, INIT_CWD: app, CHROMIUM_PATH: path.join(app, 'no browser'), COCREATE_CANVAS_PATH: path.join(app, 'no Canvas bundle') },
        encoding: 'utf8'
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout.trim()), { sourcePath: path.join(app, 'absent.png'), outputDirectory });
    await assert.rejects(fs.stat(path.join(app, 'absent.png')), { code: 'ENOENT' });
    await assert.rejects(fs.stat(outputDirectory), { code: 'ENOENT' });
});

test('generator reports a missing master after loading configuration without creating output', async t => {
    const app = await fixture(t, 'artwork generator missing master app');
    const configPath = path.join(app, 'CoCreate.icons.js');
    const outputDirectory = path.join(app, 'generated output');
    await fs.writeFile(configPath, `export default ${JSON.stringify(sample({ source: './missing master.png', output: './generated output' }))};\n`);
    const generatorPath = new URL('../scripts/generate-assets.mjs', import.meta.url).pathname;
    const result = spawnSync(process.execPath, [generatorPath], {
        cwd: app,
        env: { ...process.env, INIT_CWD: app, CHROMIUM_PATH: path.join(app, 'no browser'), COCREATE_CANVAS_PATH: path.join(app, 'no Canvas bundle') },
        encoding: 'utf8'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Master artwork not found/);
    assert.doesNotMatch(result.stderr, /browser build not found|Canvas browser build not found/);
    await assert.rejects(fs.stat(outputDirectory), { code: 'ENOENT' });
});
