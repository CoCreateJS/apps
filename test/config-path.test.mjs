import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolveAppConfigPath, resolveAppDistributionPath } from '../scripts/config-path.mjs';

const root = path.resolve(import.meta.dirname, '..');

async function fixture(t, name = 'external application') {
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), `apps-${name.replaceAll(' ', '-')}-`));
	t.after(() => fs.rm(directory, { recursive: true, force: true }));
	return directory;
}

test('application configuration selection honors explicit and invoking-application precedence without a bundled fallback', async t => {
	const temp = await fixture(t);
	const invocation = path.join(temp, 'invocation with spaces');
	await fs.mkdir(invocation);
	const localConfig = path.join(invocation, 'CoCreate.config.js');
	const explicitConfig = path.join(temp, 'explicit app', 'CoCreate.config.js');
	await fs.mkdir(path.dirname(explicitConfig), { recursive: true });
	await fs.writeFile(localConfig, 'module.exports = {};');
	await fs.writeFile(explicitConfig, 'module.exports = {};');
	assert.equal(resolveAppConfigPath(undefined, { cwd: invocation }), localConfig);
	assert.equal(resolveAppConfigPath(explicitConfig, { cwd: invocation }), explicitConfig);
	assert.equal(resolveAppConfigPath(path.relative(invocation, explicitConfig), { cwd: invocation }), explicitConfig);
	assert.equal(resolveAppConfigPath(undefined, { cwd: invocation }), localConfig);
	assert.throws(() => resolveAppConfigPath(undefined, { cwd: temp }), /not found in the invoking application directory/);
	assert.throws(() => resolveAppConfigPath('missing config.js', { cwd: invocation }), /Selected application configuration does not exist/);
	assert.throws(() => resolveAppConfigPath('', { cwd: invocation }), /must be nonempty/);
});

test('distribution paths share apps.output defaults, relative and absolute roots, and platform overrides', async t => {
	const appRoot = await fixture(t, 'distribution paths');
	const absolute = path.join(appRoot, 'absolute output');
	for (const platform of ['android', 'windows', 'ios', 'chrome']) {
		assert.equal(resolveAppDistributionPath({}, platform, { appRoot }), path.join(appRoot, 'dist', platform));
		assert.equal(resolveAppDistributionPath({ output: './releases' }, platform, { appRoot }), path.join(appRoot, 'releases', platform));
		assert.equal(resolveAppDistributionPath({ output: '../releases' }, platform, { appRoot }), path.join(path.dirname(appRoot), 'releases', platform));
		assert.equal(resolveAppDistributionPath({ output: absolute }, platform, { appRoot }), path.join(absolute, platform));
		assert.equal(resolveAppDistributionPath({ output: './releases' }, platform, { appRoot, override: 'custom output' }), path.join(appRoot, 'custom output'));
	}
	for (const output of ['', '  ', null, 42, {}, './bad\npath']) {
		assert.throws(() => resolveAppDistributionPath({ output }, 'android', { appRoot }), /apps\.output must be a nonempty filesystem path string/);
	}
	assert.throws(() => resolveAppDistributionPath({}, 'linux', { appRoot }), /Unsupported distribution platform: linux/);
	assert.throws(() => resolveAppDistributionPath({}, 'toString', { appRoot }), /Unsupported distribution platform: toString/);
});

test('distribution path CLI reads the selected external config and reports invalid output clearly', async t => {
	const appRoot = await fixture(t, 'distribution cli');
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.mkdir(path.join(appRoot, 'src'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/index.html'), '<html></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'CLI Fixture', start_url: 'index.html' }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	const run = platform => spawnSync(process.execPath, [path.join(root, 'scripts/config-path.mjs'), '--distribution', platform], {
		cwd: appRoot, env: { ...process.env, INIT_CWD: appRoot, COCREATE_APPS_CONFIG: configPath }, encoding: 'utf8'
	});
	await fs.writeFile(configPath, `module.exports = { host: 'app.example.test', apps: { output: '../releases', chrome: {} } };\n`);
	let result = run('ios');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), path.join(path.dirname(appRoot), 'releases', 'ios'));
	result = run('chrome');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), path.join(path.dirname(appRoot), 'releases', 'chrome'));
	result = run('android');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), path.join(path.dirname(appRoot), 'releases', 'android'));
	await fs.writeFile(configPath, `module.exports = { host: 'app.example.test', apps: { chrome: {} } };\n`);
	result = run('chrome');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), path.join(appRoot, 'apps', 'chrome'));
	result = run('android');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), path.join(appRoot, 'apps', 'android'));
	await fs.writeFile(configPath, `module.exports = { host: 'app.example.test', apps: { output: 17, chrome: {} } };\n`);
	result = run('chrome');
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /apps\.output must be a nonempty filesystem path/);
});

test('application-root CLI honors invoking, explicit, and environment configuration selection', async t => {
	const temp = await fixture(t, 'application root cli');
	const appRoot = path.join(temp, 'application with spaces');
	const explicitRoot = path.join(appRoot, 'explicit config');
	const environmentRoot = path.join(temp, 'environment config');
	const packageConfig = path.join(root, 'CoCreate.config.js');
	const cli = path.join(root, 'scripts/config-path.mjs');
	const configAt = async directory => {
		await fs.mkdir(directory, { recursive: true });
		const configPath = path.join(directory, 'CoCreate.config.js');
		await fs.writeFile(configPath, 'module.exports = {};\n');
		return configPath;
	};
	const appConfig = await configAt(appRoot);
	const explicitConfig = await configAt(explicitRoot);
	const environmentConfig = await configAt(environmentRoot);
	const cleanEnv = () => {
		const env = { ...process.env };
		delete env.INIT_CWD;
		delete env.COCREATE_APPS_CONFIG;
		return env;
	};
	const run = (args, cwd, env = {}) => spawnSync(process.execPath, [cli, ...args], {
		cwd, env: { ...cleanEnv(), ...env }, encoding: 'utf8'
	});

	let result = run(['--app-root'], appRoot);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), appRoot);

	result = run(['--app-root'], root, { INIT_CWD: appRoot });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), appRoot, 'package-directory invocation uses INIT_CWD application config');

	const relativeConfig = path.relative(appRoot, explicitConfig);
	result = run(['--app-root', '--config', relativeConfig], appRoot);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), explicitRoot);

	result = run(['--app-root', '--config', explicitConfig], root);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), explicitRoot, 'absolute explicit config path is resolved from the config file');

	result = run(['--app-root'], root, { COCREATE_APPS_CONFIG: environmentConfig });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), environmentRoot);

	result = run(['--app-root', '--config', explicitConfig], root, { COCREATE_APPS_CONFIG: environmentConfig });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout.trim(), explicitRoot, 'explicit config takes precedence over COCREATE_APPS_CONFIG');

	result = run(['--app-root', '--config', path.join(temp, 'missing config.js')], root);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Selected application configuration does not exist/);

	result = run(['--app-root', '--config', temp], root);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Selected application configuration is not a file/);

	result = run(['--app-root', '--config', ''], root);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /must be nonempty/);

	assert.equal(await fs.stat(packageConfig).then(stat => stat.isFile()), true, 'repository deployment config remains available but is not an application fallback');
	assert.equal(appConfig, path.join(appRoot, 'CoCreate.config.js'));
});

test('external preparation resolves app-relative paths from an unrelated invocation directory', async t => {
	const temp = await fixture(t);
	const app = path.join(temp, 'external app with spaces');
	const unrelated = path.join(temp, 'unrelated working directory');
	const web = path.join(app, 'web source');
	const output = path.join(app, 'build output', 'prepared web');
	const bundle = path.join(temp, 'native bundle.js');
	const configPath = path.join(app, 'CoCreate.config.js');
	await fs.mkdir(web, { recursive: true });
	await fs.mkdir(unrelated);
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ host: 'app.example.external', apps: {
		id: 'com.example.external', name: 'External fixture', version: '2.1.0',
		scope: './web source', capabilities: []
	} })};\n`);
	await fs.writeFile(path.join(web, 'index.html'), '<html><head><link rel="manifest" href="manifest.webmanifest"></head><body></body></html>');
	await fs.writeFile(path.join(web, 'manifest.webmanifest'), JSON.stringify({ name: 'External fixture', icons: [] }));
	await fs.writeFile(bundle, 'fixture bridge');
	const script = `import { prepareApp } from ${JSON.stringify(pathToFileURL(path.join(root, 'scripts/prepare.mjs')).href)};
const result = await prepareApp({ configPath: process.argv[1], repoRoot: ${JSON.stringify(root)}, bundlePath: process.argv[2], outputDir: process.argv[3] });
console.log(JSON.stringify({ output: result.output, manifest: result.manifest }));`;
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, configPath, bundle, output], {
		cwd: unrelated,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), INIT_CWD: unrelated },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const prepared = JSON.parse(result.stdout.trim());
	assert.equal(prepared.output, output);
	assert.equal(prepared.manifest.webManifest, 'manifest.webmanifest');
	assert.equal(prepared.manifest.entry, 'index.html');
	assert.deepEqual(prepared.manifest.nativeAuthorization, []);
	assert.equal(await fs.readFile(path.join(output, 'index.html'), 'utf8').then(value => value.includes('data-cocreate-apps')), true);
});

test('preparation CLI rejects missing application configuration and malformed or apps-less selected configurations', async t => {
	const temp = await fixture(t);
	const unrelated = path.join(temp, 'other cwd');
	await fs.mkdir(unrelated);
	const run = configPath => spawnSync(process.execPath, [path.join(root, 'scripts/prepare.mjs'), '--config', configPath, '--output', path.join(temp, 'output')], {
		cwd: unrelated,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), INIT_CWD: unrelated, COCREATE_APPS_CONFIG: undefined },
		encoding: 'utf8'
	});
	const noSelection = spawnSync(process.execPath, [path.join(root, 'scripts/prepare.mjs'), '--output', path.join(temp, 'output')], {
		cwd: unrelated,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), INIT_CWD: undefined, COCREATE_APPS_CONFIG: undefined },
		encoding: 'utf8'
	});
	assert.notEqual(noSelection.status, 0);
	assert.match(noSelection.stderr, /Application configuration was not found in the invoking application directory/);
	let result = run(path.join(temp, 'missing config.js'));
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Selected application configuration does not exist/);
	const malformed = path.join(temp, 'malformed config.js');
	await fs.writeFile(malformed, 'export default { apps: ;');
	result = run(malformed);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Failed to load configuration|Unexpected token/);
	const noApps = path.join(temp, 'no apps config.js');
	await fs.writeFile(noApps, 'module.exports = { host: "app.no-apps.test", name: "not native app config" };');
	result = run(noApps);
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /must contain an apps object/);
	const npmApp = path.join(temp, 'npm invocation app');
	await fs.mkdir(npmApp);
	await fs.writeFile(path.join(npmApp, 'CoCreate.config.js'), 'module.exports = { host: "app.web-only.test", name: "web-only app" };');
	result = spawnSync('npm', ['--prefix', root, 'run', 'apps:prepare:assets'], {
		cwd: npmApp,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), COCREATE_APPS_CONFIG: undefined },
		encoding: 'utf8'
	});
	assert.notEqual(result.status, 0);
	assert.match(result.stdout + result.stderr, /must contain an apps object/);
});

test('platform dispatcher propagates an explicit external configuration without platform flags', async t => {
	const temp = await fixture(t);
	const app = path.join(temp, 'app with spaces');
	await fs.mkdir(app);
	const configPath = path.join(app, 'CoCreate.config.js');
	const capture = path.join(temp, 'captured dispatch.json');
	const fakeNpm = path.join(temp, 'mock npm.mjs');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'com.example.external' } })};\n`);
	await fs.writeFile(fakeNpm, `import fs from 'node:fs'; fs.writeFileSync(process.env.DISPATCH_CAPTURE, JSON.stringify({ args: process.argv.slice(2), config: process.env.COCREATE_APPS_CONFIG, cwd: process.cwd() }));\n`);
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), 'build', 'android', '--config', configPath], {
		cwd: temp,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), INIT_CWD: app, npm_execpath: fakeNpm, DISPATCH_CAPTURE: capture },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const dispatched = JSON.parse(await fs.readFile(capture, 'utf8'));
	assert.deepEqual(dispatched.args, ['run', 'apps:android:build']);
	assert.equal(dispatched.config, configPath);
	assert.equal(dispatched.cwd, root);
});

test('explicit platform builds ignore missing, empty, and legacy disabled platform settings', async t => {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-platform-selection-'));
	try {
		const configPath = path.join(temp, 'CoCreate.config.js');
		const capture = path.join(temp, 'dispatch.json');
		const fakeNpm = path.join(temp, 'mock npm.mjs');
		await fs.writeFile(fakeNpm, `import fs from 'node:fs'; fs.writeFileSync(process.env.DISPATCH_CAPTURE, JSON.stringify(process.argv.slice(2)));\n`);
		const cases = [
			[{ appId: 'com.example.minimal' }, 'android'],
			[{ appId: 'com.example.empty', platforms: {} }, 'windows'],
			[{ appId: 'com.example.legacy', platforms: { ios: { enabled: false } } }, 'ios']
		];
		for (const [apps, target] of cases) {
			await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps })};\n`);
			const result = spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), 'build', target, '--config', configPath], {
				cwd: temp,
				env: { ...process.env, INIT_CWD: temp, npm_execpath: fakeNpm, DISPATCH_CAPTURE: capture },
				encoding: 'utf8'
			});
			assert.equal(result.status, 0, result.stderr);
			assert.deepEqual(JSON.parse(await fs.readFile(capture, 'utf8')), ['run', `apps:${target}:build`]);
		}
	} finally {
		await fs.rm(temp, { recursive: true, force: true });
	}
});

test('build rejects a missing, unknown, or multiple platform target', async t => {
	const temp = await fixture(t);
	const invocation = path.join(temp, 'app');
	await fs.mkdir(invocation);
	const run = args => spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), ...args], {
		cwd: invocation,
		env: { ...process.env, INIT_CWD: invocation, npm_execpath: path.join(temp, 'unused npm') },
		encoding: 'utf8'
	});
	let result = run(['build']);
	assert.equal(result.status, 2);
	assert.match(result.stderr, /Build requires exactly one platform target/);
	result = run(['build', 'linux']);
	assert.equal(result.status, 2);
	assert.match(result.stderr, /Unknown platform: linux/);
	result = run(['build', 'android', 'windows']);
	assert.equal(result.status, 2);
	assert.match(result.stderr, /exactly one platform target/);
});

test('Chrome build selection discovers the app configuration and dispatches the Chrome build script', async t => {
	const temp = await fixture(t, 'chrome build');
	const configPath = path.join(temp, 'CoCreate.config.js');
	await fs.writeFile(configPath, 'module.exports = { apps: { appId: "com.example.chrome" } };\n');
	const capture = path.join(temp, 'chrome dispatch.json');
	const fakeNpm = path.join(temp, 'mock npm.mjs');
	await fs.writeFile(fakeNpm, `import fs from 'node:fs'; fs.writeFileSync(process.env.DISPATCH_CAPTURE, JSON.stringify(process.argv.slice(2)));\n`);
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), 'build', 'chrome', '--config', configPath], {
		cwd: temp,
		env: { ...process.env, INIT_CWD: temp, npm_execpath: fakeNpm, DISPATCH_CAPTURE: capture },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(await fs.readFile(capture, 'utf8')), ['run', 'apps:chrome:build']);
});

test('doctor without a target reports every platform and targeted doctor reports one', async t => {
	const temp = await fixture(t);
	const capture = path.join(temp, 'doctor dispatches.jsonl');
	const fakeNpm = path.join(temp, 'mock npm.mjs');
	await fs.writeFile(fakeNpm, `import fs from 'node:fs'; fs.appendFileSync(process.env.DISPATCH_CAPTURE, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
	const run = args => spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), ...args], {
		cwd: root,
		env: { ...process.env, npm_execpath: fakeNpm, DISPATCH_CAPTURE: capture },
		encoding: 'utf8'
	});
	const all = run(['doctor']);
	assert.equal(all.status, 0, all.stderr);
	assert.deepEqual((await fs.readFile(capture, 'utf8')).trim().split('\n').map(JSON.parse), [
		['run', 'apps:android:doctor'], ['run', 'apps:ios:doctor'], ['run', 'apps:windows:doctor'], ['run', 'apps:chrome:doctor']
	]);
	await fs.writeFile(capture, '');
	const selected = run(['doctor', 'windows']);
	assert.equal(selected.status, 0, selected.stderr);
	assert.deepEqual((await fs.readFile(capture, 'utf8')).trim().split('\n').map(JSON.parse), [['run', 'apps:windows:doctor']]);
});

test('iOS config-based path metadata uses the selected external configuration and apps.output', async t => {
	const temp = await fixture(t);
	const app = path.join(temp, 'selected app');
	await fs.mkdir(app);
	const configPath = path.join(app, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'com.example.iosfixture', name: 'iOS fixture', version: '1.2.3', output: '../releases' } })};\n`);
	await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ version: '9.8.7' }));
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--paths-config', 'simulator', '', 'fixture-run', '', 'Debug'], {
		cwd: temp,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), COCREATE_APPS_CONFIG: configPath },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const paths = JSON.parse(result.stdout.trim());
	assert.equal(paths.appId, 'com.example.iosfixture');
	assert.equal(paths.version, '1.2.3');
	assert.equal(paths.exportPath, path.join(path.dirname(app), 'releases/ios', 'com.example.iosfixture', '1.2.3', 'build-1'));
});

test('iOS shared distribution override retains precedence over apps.output', async t => {
	const temp = await fixture(t, 'ios output override');
	const appRoot = path.join(temp, 'selected app');
	await fs.mkdir(appRoot);
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'com.example.iosoverride', name: 'iOS fixture', version: '1.2.3', output: './releases' } })};\n`);
	const override = path.join(appRoot, 'custom ios output');
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--paths-config', 'archive', '9', 'fixture-run', '', 'Release'], {
		cwd: temp, env: { ...process.env, COCREATE_APPS_CONFIG: configPath, COCREATE_IOS_DIST_DIR: override }, encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	assert.equal(JSON.parse(result.stdout.trim()).exportPath, path.join(override, 'com.example.iosoverride', '1.2.3', 'build-9'));
});

test('iOS config-based build paths derive the version from the application package', async t => {
	const temp = await fixture(t);
	const app = path.join(temp, 'package version app');
	await fs.mkdir(app);
	const configPath = path.join(app, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'com.example.derived', name: 'Derived app' } })};\n`);
	await fs.writeFile(path.join(app, 'package.json'), JSON.stringify({ version: '3.4.5' }));
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--paths-config', 'simulator', '', 'fixture-run', '', 'Debug'], {
		cwd: temp,
		env: { ...process.env, HOME: path.join(temp, 'empty home'), COCREATE_APPS_CONFIG: configPath },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const paths = JSON.parse(result.stdout.trim());
	assert.equal(paths.version, '3.4.5');
	assert.equal(paths.buildRoot, path.join(app, 'build', 'com.example.derived', 'ios', '3.4.5', 'build-1', 'Debug', 'simulator'));
});

test('Windows build passes the shared selected configuration to preparation', async () => {
	const source = await fs.readFile(path.join(root, 'scripts/windows/build.ps1'), 'utf8');
	assert.match(source, /scripts\/config-path\.mjs/);
	assert.match(source, /--distribution windows/);
	assert.match(source, /\$env:COCREATE_APPS_CONFIG\s*=\s*\$configPath/);
	assert.match(source, /scripts\/prepare\.mjs\s+--config\s+\$configPath/);
});
