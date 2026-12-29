import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectIOSDiagnostics } from '../scripts/doctor.mjs';

const root = path.resolve(import.meta.dirname, '..');

const app = { appId: 'com.example.doctor', name: 'Doctor Fixture', version: '1.2.3', entry: 'index.html', icon: 'icon.png' };

async function fixture() {
	const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-doctor-'));
	const project = path.join(repoRoot, 'src/native/ios/CoCreateApps.xcodeproj/xcshareddata/xcschemes');
	const prepared = path.join(repoRoot, 'build', app.appId, 'web');
	await fs.mkdir(project, { recursive: true });
	await fs.mkdir(prepared, { recursive: true });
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
		env: { COCREATE_IOS_BUILD_DIR: 'custom iOS work', COCREATE_IOS_DIST_DIR: 'custom iOS output' }, run: successfulTools() });
	assert.equal(report.project.directory, true);
	assert.equal(report.workspace.directory, path.join(value.repoRoot, 'custom iOS work'));
	assert.equal(report.distributionDirectory, path.join(value.repoRoot, 'custom iOS output'));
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
	await fs.writeFile(configPath, 'module.exports = { apps: { appId: "com.example.androiddoctor" } };\n');
	const result = spawnSync(process.execPath, ['scripts/doctor.mjs', 'android'], { encoding: 'utf8', env: { ...process.env, COCREATE_APPS_CONFIG: configPath } });
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.equal(report.android.templateDirectory, path.join(root, 'src/native/android'));
	assert.equal(report.android.buildWorkspace, path.join(appRoot, 'build/com.example.androiddoctor/android'));
	assert.equal(report.android.distributionDirectory, path.join(appRoot, 'dist/android'));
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
	assert.equal(report.windows.distributionDirectory, path.join(appRoot, 'dist/windows'));
	assert.equal(report.windows.workspaceExists, false);
});
