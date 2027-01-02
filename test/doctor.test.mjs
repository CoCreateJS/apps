import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectAndroidDiagnostics, collectChromeDiagnostics, collectIOSDiagnostics, collectWindowsDiagnostics } from '../scripts/doctor.mjs';

const root = path.resolve(import.meta.dirname, '..');

const app = { appId: 'com.example.doctor', name: 'Doctor Fixture', version: '1.2.3', entry: 'index.html', icon: 'icon.png' };

async function fixture() {
	const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-doctor-'));
	const project = path.join(repoRoot, 'src/native/ios/CoCreateApps.xcodeproj/xcshareddata/xcschemes');
	const prepared = path.join(repoRoot, 'build', app.appId, 'web');
	await fs.mkdir(project, { recursive: true });
	await fs.mkdir(prepared, { recursive: true });
	await fs.writeFile(path.join(repoRoot, 'src/native/ios/CoCreateApps.xcodeproj/project.pbxproj'), '// fixture project');
	await fs.writeFile(path.join(project, 'CoCreateApps.xcscheme'), '<Scheme/>');
	await fs.writeFile(path.join(prepared, 'app.json'), JSON.stringify({ ...app, entry: 'index.html#home' }));
	await fs.writeFile(path.join(prepared, app.entry), '<html/>');
	await fs.writeFile(path.join(prepared, app.icon), 'icon');
	await fs.mkdir(path.join(prepared, '_cocreate'));
	await fs.writeFile(path.join(prepared, '_cocreate/apps.js'), 'bridge');
	await fs.mkdir(path.join(repoRoot, 'dist/native'), { recursive: true });
	await fs.writeFile(path.join(repoRoot, 'dist/native/CoCreate-apps.native.min.js'), 'bundle');
	return { repoRoot, cleanup: () => fs.rm(repoRoot, { recursive: true, force: true }) };
}

function successfulTools(overrides = {}) {
	const values = {
		'xcodebuild -version': 'Xcode 16.4\nBuild version 16F6',
		'xcodebuild -checkFirstLaunchStatus': '',
		'xcode-select --print-path': '/Applications/Xcode.app/Contents/Developer',
		'swift --version': 'Apple Swift version 6.1.2',
		'xcrun --sdk iphoneos --show-sdk-path': '/Applications/Xcode.app/Contents/Developer/Platforms/iPhoneOS.platform/Developer/SDKs/iPhoneOS.sdk',
		'xcrun --sdk iphonesimulator --show-sdk-path': '/Applications/Xcode.app/Contents/Developer/Platforms/iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator.sdk',
		'xcrun simctl list runtimes': '== Runtimes ==\niOS 18.5 (18.5 - 22F76) - com.apple.CoreSimulator.SimRuntime.iOS-18-5 (available)'
	};
	return (command, args) => {
		const key = `${command} ${args.join(' ')}`;
		if (Object.hasOwn(overrides, key)) return overrides[key];
		return Object.hasOwn(values, key) ? { status: 0, stdout: values[key], stderr: '' } : { status: 1, stdout: '', stderr: '', error: { code: 'ENOENT' } };
	};
}

test('iOS doctor reports Linux without Xcode as unavailable and does not require signing', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'linux', architecture: 'x64', app, run: successfulTools() });
	assert.deepEqual(report.host, { os: 'linux', architecture: 'x64' });
	assert.equal(report.localBuild, 'unavailable-host-requires-macos');
	assert.equal(report.signing.simulator, 'not-required');
	assert.equal(report.signing.configuration, 'not-configured');
	assert.equal(report.assets.nativeBundle, true);
	assert.equal(report.assets.prepared.status, 'available');
	assert.equal(report.assets.prepared.bridge, true);
	assert.equal(report.workspace.directory, path.join(value.repoRoot, 'build', app.appId, 'ios'));
	assert.equal(report.workspace.exists, false);
	assert.equal(report.distributionDirectory, path.join(value.repoRoot, 'dist/ios'));
	assert.equal(report.remote.status, 'not-configured');
});

test('iOS doctor resolves package-derived versions for export paths without writing application files', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-derived-version-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const appId = 'com.example.derived';
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId, name: 'Derived app', entry: 'index.html' } })};\n`);
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '3.4.5' }));
	const webRoot = path.join(appRoot, 'build', appId, 'web');
	await fs.mkdir(path.join(webRoot, '_cocreate'), { recursive: true });
	await fs.writeFile(path.join(webRoot, 'app.json'), JSON.stringify({ appId, name: 'Derived app', version: '3.4.5', entry: 'index.html', icon: 'icon.png' }));
	await fs.writeFile(path.join(webRoot, 'index.html'), '<html/>');
	await fs.writeFile(path.join(webRoot, 'icon.png'), 'fixture icon');
	await fs.writeFile(path.join(webRoot, '_cocreate/apps.js'), 'fixture bridge');
	const listFiles = async directory => {
		const files = [];
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			const file = path.join(directory, entry.name);
			files.push(path.relative(appRoot, file));
			if (entry.isDirectory()) files.push(...await listFiles(file));
		}
		return files.sort();
	};
	const before = await listFiles(appRoot);
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'ios'], {
		cwd: appRoot,
		env: { ...process.env, HOME: path.join(appRoot, 'empty home'), COCREATE_APPS_CONFIG: configPath },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.configuration.metadata.version, 'can-be-derived-from-package-json');
	assert.equal(report.ios.outputs.export.path, path.join(appRoot, 'dist/ios', appId, '3.4.5', 'build-<buildNumber>'));
	assert.deepEqual(await listFiles(appRoot), before, 'doctor must not create or remove application files');
});

test('iOS doctor reports missing and invalid package-derived versions without throwing', async t => {
	for (const [packageJSON, expectedError] of [
		[null, /package\.json is missing or malformed/],
		[JSON.stringify({ version: 'invalid' }), /package\.json must contain a semantic version/]
	]) {
		const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-invalid-version-'));
		t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
		const configPath = path.join(appRoot, 'CoCreate.config.js');
		await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ apps: { appId: 'com.example.invalid', name: 'Invalid version', entry: 'index.html' } })};\n`);
		if (packageJSON !== null) await fs.writeFile(path.join(appRoot, 'package.json'), packageJSON);
		const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'ios'], {
			cwd: appRoot,
			env: { ...process.env, HOME: path.join(appRoot, 'empty home'), COCREATE_APPS_CONFIG: configPath },
			encoding: 'utf8'
		});
		assert.equal(result.status, 0, result.stderr);
		const report = JSON.parse(result.stdout);
		assert.equal(report.configuration.status, 'invalid-metadata');
		assert.equal(report.configuration.metadata.version, 'invalid');
		assert.match(report.configuration.metadata.versionError, expectedError);
		assert.equal(report.ios.outputs.export.status, 'unavailable');
		assert.match(report.ios.missing.join(' '), /application metadata requires a valid appId, name, and stable semantic version/);
	}
});

test('iOS doctor reports mocked macOS Xcode, SDK, simulator, scheme, and artwork availability', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', architecture: 'arm64', app, run: successfulTools() });
	assert.equal(report.localBuild, 'available');
	assert.equal(report.tools.xcode.version, 'Xcode 16.4');
	assert.equal(report.tools.selectedDeveloperDirectory.status, 'available');
	assert.equal(report.tools.sdks.iphoneos.status, 'available');
	assert.deepEqual(report.tools.simulator.runtimes, ['iOS 18.5 (18.5 - 22F76) - com.apple.CoreSimulator.SimRuntime.iOS-18-5 (available)']);
	assert.equal(report.project.schemeStatus, 'available');
	assert.equal(report.artwork.generator, false);
	assert.equal(report.artwork.strategy, 'exact-1024x1024-png');
	assert.equal(report.artwork.configuredIcon, true);
	assert.equal(report.artwork.source, 'available');
});

test('iOS doctor distinguishes missing Swift, SDK, project, and scheme tools', async t => {
	const value = await fixture(); t.after(value.cleanup);
	await fs.rm(path.join(value.repoRoot, 'src/native/ios/CoCreateApps.xcodeproj/xcshareddata/xcschemes/CoCreateApps.xcscheme'));
	const run = successfulTools({
		'swift --version': { status: null, stdout: '', stderr: '', error: { code: 'ENOENT' } },
		'xcrun --sdk iphoneos --show-sdk-path': { status: 1, stdout: '', stderr: 'SDK not found' }
	});
	const report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, run });
	assert.equal(report.tools.swift.available, false);
	assert.equal(report.tools.sdks.iphoneos.status, 'unavailable');
	assert.equal(report.project.schemeStatus, 'missing');
	assert.equal(report.localBuild, 'missing-prerequisites');
	await fs.rm(path.join(value.repoRoot, 'src/native/ios/CoCreateApps.xcodeproj'), { recursive: true });
	assert.equal(collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, run }).project.selectedProject, 'missing');
	const invalidProject = path.join(value.repoRoot, 'project.txt');
	await fs.writeFile(invalidProject, 'not an Xcode project');
	assert.equal(collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, env: { COCREATE_IOS_PROJECT: invalidProject }, run }).project.selectedProject, 'invalid');
});

test('iOS doctor resolves application-owned workspace and distribution overrides from app root', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const report = collectIOSDiagnostics({ repoRoot: value.repoRoot, appRoot: value.repoRoot, host: 'linux', app,
		env: { COCREATE_IOS_BUILD_DIR: 'custom iOS work', COCREATE_IOS_DIST_DIR: 'custom iOS output', COCREATE_IOS_BUILD_NUMBER: '42', COCREATE_IOS_ARCHIVE_PATH: 'archive override.xcarchive', COCREATE_IOS_EXPORT_PATH: 'export override' }, run: successfulTools() });
	assert.equal(report.project.directory, true);
	assert.equal(report.workspace.directory, path.join(value.repoRoot, 'custom iOS work'));
	assert.equal(report.distributionDirectory, path.join(value.repoRoot, 'custom iOS output'));
	assert.equal(report.outputs.derivedData.path, path.join(value.repoRoot, 'custom iOS work', app.version, 'build-42/Release/device/DerivedData'));
	assert.equal(report.outputs.archive.path, path.resolve('archive override.xcarchive'));
	assert.equal(report.outputs.export.path, path.resolve('export override'));
	assert.equal(report.outputs.archive.status, 'not-created');
});

test('signing, release build number, and local or remote export options are reported without claiming signing readiness', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const exportOptions = path.join(value.repoRoot, 'Export Options.plist');
	await fs.writeFile(exportOptions, '<plist/>');
	let report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, env: { COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ' }, run: successfulTools() });
	assert.equal(report.signing.developmentTeam, true);
	assert.match(report.signing.deviceAndArchive, /unverified/);
	assert.equal(report.release.buildNumberValid, false);
	report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, env: { COCREATE_IOS_CODE_SIGN_STYLE: 'Automatic', COCREATE_IOS_CODE_SIGN_IDENTITY: 'Fixture' }, run: successfulTools() });
	assert.equal(report.signing.configuration, 'invalid');
	report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, env: { COCREATE_IOS_EXPORT_OPTIONS: exportOptions, COCREATE_IOS_BUILD_NUMBER: '42' }, run: successfulTools() });
	assert.equal(report.signing.exportOptions, 'local-file-available');
	assert.equal(report.release.buildNumberValid, true);
	report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'linux', app, env: { COCREATE_IOS_REMOTE_EXPORT_OPTIONS: '/Users/builder/Export Options.plist' }, run: successfulTools() });
	assert.equal(report.signing.exportOptions, 'remote-path-unverified');
	assert.equal(report.remote.status, 'not-configured');
	report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'linux', app, env: { COCREATE_IOS_SSH_HOST: 'builder' }, run: successfulTools() });
	assert.equal(report.remote.status, 'invalid-incomplete-configuration');
	report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'linux', app, env: { COCREATE_IOS_SSH_HOST: 'builder', COCREATE_IOS_REMOTE_DIR: '/Users/builder/apps' }, run: successfulTools() });
	assert.equal(report.remote.status, 'configured-unverified');
	assert.equal(report.remote.workspaceConfigured, true);
	assert.equal(report.remote.readiness, 'not-checked; doctor does not connect to the host');
});

test('existing iOS doctor CLI remains JSON-compatible on Linux', () => {
	const result = spawnSync(process.execPath, ['scripts/doctor.mjs', 'ios'], { encoding: 'utf8' });
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.target, 'ios');
	assert.equal(report.ios.host.os, process.platform);
	assert.equal(report.ios.localBuild, 'unavailable-host-requires-macos');
});

test('Android doctor distinguishes the package template from application-owned outputs', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-doctor-')); t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.mkdir(path.join(appRoot, 'src'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/index.html'), '<html><head></head></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Android Doctor', start_url: 'index.html' }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	await fs.writeFile(configPath, 'module.exports = { host: "android.doctor.test", apps: { android: {} } };\n');
	const result = spawnSync(process.execPath, ['scripts/doctor.mjs', 'android'], { encoding: 'utf8', env: { ...process.env, COCREATE_APPS_CONFIG: configPath } });
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.android.templateDirectory, path.join(root, 'src/native/android'));
	assert.equal(report.android.buildWorkspace, path.join(appRoot, 'build/android.doctor.test.app/android'));
	assert.equal(report.android.distributionDirectory, path.join(appRoot, 'apps/android'));
	assert.equal(report.android.stagedProject, false);
});

test('Windows doctor reports the package template and application-owned workspace and distribution', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-windows-doctor-')); t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, 'module.exports = { apps: { appId: "com.example.windowsdoctor" } };\n');
	const result = spawnSync(process.execPath, ['scripts/doctor.mjs', 'windows'], { encoding: 'utf8', env: { ...process.env, COCREATE_APPS_CONFIG: configPath } });
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.windows.templateDirectory, path.join(root, 'src/native/windows'));
	assert.equal(report.windows.buildWorkspace, path.join(appRoot, 'build/com.example.windowsdoctor/windows'));
	assert.equal(report.windows.paths.packageWorkspace.path, path.join(appRoot, 'build/com.example.windowsdoctor/windows/x64/Release'));
	assert.equal(report.windows.distributionDirectory, path.join(appRoot, 'dist/windows'));
	assert.equal(report.windows.workspaceExists, false);
});

test('all platform doctors report apps.output while preserving platform-specific distribution overrides', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-configured-dist-doctor-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const configured = { ...app, output: '../releases' };
	const chromeRun = successfulTools({
		'python3 -c import sys, zipfile; print(sys.version.split()[0]); print("zipfile-ready")': {
			status: 0,
			stdout: '3.12.3\nzipfile-ready',
			stderr: ''
		}
	});
	const reports = [
		collectAndroidDiagnostics({ appRoot, app: configured, host: 'linux', run: successfulTools() }),
		collectWindowsDiagnostics({ appRoot, app: configured, host: 'linux', run: successfulTools() }),
		collectIOSDiagnostics({ appRoot, app: configured, host: 'linux', run: successfulTools() }),
		collectChromeDiagnostics({
			application: {
				projectRoot: appRoot,
				sourceScope: path.join(appRoot, 'src'),
				outputRoot: path.resolve(appRoot, configured.output),
				id: configured.appId,
				host: 'app.example.test',
				metadata: { version: configured.version }
			},
			host: 'linux', run: chromeRun
		})
	];
	for (const [index, platform] of ['android', 'windows', 'ios', 'chrome'].entries()) {
		const expected = path.join(path.dirname(appRoot), 'releases', platform);
		assert.equal(reports[index].paths.distribution.path, expected);
		assert.equal(reports[index].distributionDirectory, expected);
		assert.equal(fsSync.existsSync(expected), false, 'doctor must not create configured output paths');
	}
	assert.equal(reports[3].readiness, 'missing-prerequisites');
	assert.equal(reports[3].tools.pythonZip.available, true);
	assert.equal(reports[3].tools.pythonZip.version, '3.12.3');
	assert.equal(reports[3].missing.some(item => item.includes('apps.webDir')), false);
	assert.ok(reports[3].missing.some(item => item.startsWith('compiled application distribution is missing')));
	const override = path.join(appRoot, 'release override');
	const report = collectWindowsDiagnostics({ appRoot, app: configured, host: 'linux', env: { COCREATE_WINDOWS_DIST_DIR: override }, run: successfulTools() });
	assert.equal(report.distributionDirectory, override);
	assert.equal(fsSync.existsSync(override), false);
});

test('invalid apps.output produces a descriptive doctor diagnostic', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-invalid-dist-doctor-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.mkdir(path.join(appRoot, 'src'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/index.html'), '<html><head></head></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Invalid Output', start_url: 'index.html' }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	await fs.writeFile(configPath, 'module.exports = { host: "android.invalid.test", apps: { output: 42, android: {} } };\n');
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'android'], {
		cwd: appRoot, env: { ...process.env, COCREATE_APPS_CONFIG: configPath }, encoding: 'utf8'
	});
	assert.notEqual(result.status, 0);
	const report = JSON.parse(result.stdout);
	assert.equal(report.configuration.status, 'invalid');
	assert.match(report.android.missing.join('\n'), /Application configuration is invalid: Apps: apps\.output must be a nonempty filesystem path/);
	assert.equal(fsSync.existsSync(path.join(appRoot, 'dist')), false);
});

test('platform diagnostics report package and external application ownership with overrides without creating paths', async t => {
	const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-package-'));
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-consumer-'));
	t.after(async () => { await fs.rm(packageRoot, { recursive: true, force: true }); await fs.rm(appRoot, { recursive: true, force: true }); });
	const env = { COCREATE_ANDROID_BUILD_DIR: 'custom/android-build', COCREATE_ANDROID_DIST_DIR: 'release/android', COCREATE_APPS_ASSETS: 'custom/prepared' };
	const configured = { ...app, output: '../releases' };
	const report = collectAndroidDiagnostics({ packageRoot, appRoot, configPath: path.join(appRoot, 'CoCreate.config.js'), host: 'linux', app: configured, env, run: successfulTools() });
	assert.equal(report.package.packageRoot, packageRoot);
	assert.equal(report.package.templateDirectory, path.join(packageRoot, 'src/native/android'));
	assert.equal(report.paths.appRoot, appRoot);
	assert.equal(report.paths.preparedAssets.path, path.join(packageRoot, 'custom/prepared'));
	assert.equal(report.paths.buildWorkspace.path, path.join(appRoot, 'custom/android-build'));
	assert.equal(report.paths.distribution.path, path.join(path.dirname(appRoot), 'releases/android'));
	for (const directory of ['custom/android-build', 'release/android', 'custom/prepared']) assert.equal(fsSync.existsSync(path.join(appRoot, directory)), false);
});

test('missing bridge, native template, and prepared assets are separate actionable diagnostics', async t => {
	const packageRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-missing-package-'));
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-missing-app-'));
	t.after(async () => { await fs.rm(packageRoot, { recursive: true, force: true }); await fs.rm(appRoot, { recursive: true, force: true }); });
	const report = collectWindowsDiagnostics({ packageRoot, appRoot, host: 'win32', app, run: successfulTools() });
	assert.equal(report.package.bridgeAvailable, false);
	assert.equal(report.package.project.status, 'missing');
	assert.match(report.missing.join('\n'), /compiled bridge is missing/);
	assert.match(report.missing.join('\n'), /Windows template resources are missing/);
	assert.match(report.missing.join('\n'), /prepared application assets are not ready/);
	assert.equal(report.readiness, 'missing-prerequisites');
	assert.equal(fsSync.existsSync(path.join(appRoot, 'build')), false);
	assert.equal(fsSync.existsSync(path.join(appRoot, 'dist')), false);
});

test('distribution reporting distinguishes absent, empty, and generated artifact directories', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-dist-')); t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const dist = path.join(appRoot, 'dist/android');
	let report = collectAndroidDiagnostics({ appRoot, app, host: 'linux', env: {}, run: successfulTools() });
	assert.equal(report.paths.distribution.status, 'not-created');
	await fs.mkdir(dist, { recursive: true });
	report = collectAndroidDiagnostics({ appRoot, app, host: 'linux', env: {}, run: successfulTools() });
	assert.equal(report.paths.distribution.status, 'empty');
	await fs.writeFile(path.join(dist, 'app-debug.apk'), 'fixture artifact');
	report = collectAndroidDiagnostics({ appRoot, app, host: 'linux', env: {}, run: successfulTools() });
	assert.equal(report.paths.distribution.status, 'artifacts-present');
	assert.deepEqual(report.paths.distribution.artifacts, ['app-debug.apk']);
});

test('Android doctor resolves the shared application definition and apps.output', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-doctor-normalized-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	await fs.mkdir(path.join(appRoot, 'src/admin'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/admin/index.html'), '<html><head></head></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Normalized Doctor', start_url: 'admin/index.html' }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, 'module.exports = { host: "android.doctor.test", apps: { output: "./release output", android: {} } };\n');
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'android'], {
		cwd: appRoot,
		env: { ...process.env, COCREATE_APPS_CONFIG: configPath, COCREATE_ANDROID_DIST_DIR: path.join(appRoot, 'legacy output') },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.configuration.status, 'available');
	assert.equal(report.configuration.metadata.appId, 'valid');
	assert.equal(report.configuration.metadata.resolvedEntry, 'admin/index.html');
	assert.equal(report.android.paths.preparedAssets.path, path.join(appRoot, 'build/android.doctor.test.app/web'));
	assert.equal(report.android.paths.buildWorkspace.path, path.join(appRoot, 'build/android.doctor.test.app/android'));
	assert.equal(report.android.paths.distribution.path, path.join(appRoot, 'release output/android'));
	for (const directory of ['build/android.doctor.test.app', 'release output', 'legacy output'])
		assert.equal(fsSync.existsSync(path.join(appRoot, directory)), false, 'doctor must not create application paths');
});

test('Android doctor CLI resolves branch configuration from the selected project when called through the platform dispatcher', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-doctor-context-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	await fs.mkdir(path.join(appRoot, 'src/admin'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/admin/index.html'), '<html><head></head></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Doctor Fixture', start_url: 'admin/index.html' }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), 'module.exports = { host: { $branch: { dev: "dev.android.example.test", main: "android.example.test" } }, apps: { android: {} } };\n');
	assert.equal(spawnSync('git', ['init', '-b', 'dev', appRoot], { encoding: 'utf8' }).status, 0);
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'android'], {
		cwd: root,
		env: { ...process.env, INIT_CWD: root, COCREATE_APPS_CONFIG: path.join(appRoot, 'CoCreate.config.js') },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.configuration.metadata.host, 'dev.android.example.test');
	assert.equal(report.configuration.metadata.resolvedEntry, 'admin/index.html');
	assert.equal(report.android.distributionDirectory, path.join(appRoot, 'apps/android'));
});

test('Android doctor reports shared configuration failures separately from toolchain failures', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-doctor-invalid-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const configPath = path.join(appRoot, 'CoCreate.config.js');
	await fs.writeFile(configPath, 'module.exports = { host: "https://bad host", apps: { id: "com.example.invalid", android: {} } };\n');
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/doctor.mjs'), 'android'], {
		cwd: appRoot, env: { ...process.env, COCREATE_APPS_CONFIG: configPath }, encoding: 'utf8'
	});
	assert.equal(result.status, 1);
	const report = JSON.parse(result.stdout);
	assert.equal(report.configuration.status, 'invalid');
	assert.match(report.android.missing.join('\n'), /Application configuration is invalid: Apps: Configured host must be a valid hostname/);
	assert.equal(typeof report.android.tools.jdk17, 'boolean', 'toolchain checks remain independent of application configuration validation');
});

test('iOS remote diagnostics remain unverified without connecting or requiring an Apps checkout', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const commands = [];
	const run = (command, args) => { commands.push([command, ...args]); return successfulTools()(command, args); };
	const report = collectIOSDiagnostics({ packageRoot: value.repoRoot, appRoot: value.repoRoot, host: 'linux', app,
		env: { COCREATE_IOS_SSH_HOST: 'mac.example', COCREATE_IOS_REMOTE_DIR: '/Users/builder/workspace' }, run });
	assert.equal(report.remote.status, 'configured-unverified');
	assert.equal(report.remote.appsGitCheckoutRequired, false);
	assert.equal(report.remote.workspaceBase, '/Users/builder/workspace');
	assert.equal(report.remoteBuild, 'configured-unverified');
	assert.equal(commands.some(args => args[0] === 'ssh'), false);
	assert.equal(commands.some(args => args[0] === 'git'), false);
});

test('invalid prepared metadata is distinct from missing prepared assets and symlinked entries are rejected', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-doctor-invalid-app-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	const prepared = path.join(appRoot, 'build', app.appId, 'web');
	await fs.mkdir(prepared, { recursive: true });
	await fs.writeFile(path.join(prepared, 'app.json'), JSON.stringify({ ...app, appId: 'invalid', entry: 'index.html' }));
	await fs.writeFile(path.join(prepared, 'index.html'), '<html/>');
	await fs.mkdir(path.join(prepared, '_cocreate'));
	await fs.writeFile(path.join(prepared, '_cocreate/apps.js'), 'bridge');
	const report = collectAndroidDiagnostics({ appRoot, app, host: 'linux', run: successfulTools() });
	assert.equal(report.paths.preparedAssets.inspection.status, 'invalid-metadata');
	await fs.writeFile(path.join(prepared, 'app.json'), JSON.stringify({ ...app, entry: 'missing.html' }));
	const incomplete = collectAndroidDiagnostics({ appRoot, app, host: 'linux', run: successfulTools() });
	assert.equal(incomplete.paths.preparedAssets.inspection.status, 'incomplete');
	assert.equal(incomplete.paths.preparedAssets.inspection.entry, false);
});

test('diagnostics do not expose signing credential values', async t => {
	const value = await fixture(); t.after(value.cleanup);
	const secret = 'private-fixture-value-should-not-appear';
	const report = collectIOSDiagnostics({ repoRoot: value.repoRoot, host: 'darwin', app, env: {
		COCREATE_IOS_CODE_SIGN_IDENTITY: secret, COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER: secret,
		COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ', COCREATE_IOS_CODE_SIGN_STYLE: 'Manual'
	}, run: successfulTools() });
	assert.equal(JSON.stringify(report).includes(secret), false);
});
