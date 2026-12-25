import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { createWindowsPackageMetadata } from '../scripts/windows/package-metadata.mjs';
import { createIOSBuildSettings, writeIOSBuildSettings } from '../scripts/ios/build-metadata.mjs';
const root = path.resolve(import.meta.dirname, '..');

test('webpack selects separate native entry/output and uploads only with explicit flag', async () => {
 const source = await fs.readFile(path.join(root, 'webpack.config.js'), 'utf8');
 const module = { exports: {} }; const req = createRequire(import.meta.url); let uploads = 0;
 class Plugin {}
 vm.runInNewContext(source, { module, __dirname: root, require(name) {
  if (name === 'path') return req(name);
  if (name === 'mini-css-extract-plugin') return Plugin;
  if (name === 'esbuild-loader') return { EsbuildPlugin: Plugin };
  if (name === '@cocreate/webpack') return { FileUploader: class { constructor() { uploads++; } } };
  throw new Error(name);
 } });
 const browser = await module.exports({}, { mode: 'production' });
 const native = await module.exports({ native: 'true' }, { mode: 'production' });
 assert.equal(browser.entry['CoCreate-apps'], './src/index.js');
 assert.equal(native.entry['CoCreate-apps.native'], './src/native/index.js');
 assert.equal(native.output.path, path.join(root, 'dist/native')); assert.equal(uploads, 0);
 assert(browser.output.clean.keep.test('native')); assert(browser.output.clean.keep.test('native/CoCreate-apps.native.min.js'));
 await module.exports({ upload: 'true' }, {}); assert.equal(uploads, 1);
});
test('app preparation copies assets, inserts native bootstrap first, and records a content digest', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-app-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'app')); await fs.writeFile(path.join(temp, 'app/index.html'), '<html><head><script src="app.js"></script></head></html>');
 await fs.writeFile(path.join(temp, 'app/app.js'), 'app'); await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { appId: 'app.cocreate.test', name: 'Test', version: '1.0.0', webDir: './app', entry: 'index.html' };
 const configPath = path.join(temp, 'CoCreate.config.js'); await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 const a = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.equal(a.manifest.description, 'Test');
 assert.deepEqual(createIOSBuildSettings(a.manifest), {
  PRODUCT_BUNDLE_IDENTIFIER: a.manifest.appId,
  APP_DISPLAY_NAME: a.manifest.name,
  MARKETING_VERSION: a.manifest.version,
  CURRENT_PROJECT_VERSION: '1'
 });
 assert.equal(a.manifest.publisher, undefined);
 assert.equal(a.manifest.publisherDisplayName, undefined);
 assert.equal(a.manifest.icon, undefined);
 const html = await fs.readFile(path.join(a.output, 'index.html'), 'utf8');
 assert(html.indexOf('data-cocreate-apps') < html.indexOf('src="app.js"'));
 assert.equal(await fs.readFile(path.join(a.output, '_cocreate/apps.js'), 'utf8'), 'native bootstrap');
 const b = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.equal(a.manifest.assetsSha256, b.manifest.assetsSha256);
 config.entry = '../outside.html'; await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /within webDir/);
});
test('app preparation normalizes shared metadata and validates configured artwork paths', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-metadata-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'app', 'images'), { recursive: true });
 await fs.writeFile(path.join(temp, 'app/index.html'), '<html><head></head></html>');
 await fs.writeFile(path.join(temp, 'app/images/icon.png'), 'image fixture');
 await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { appId: 'app.cocreate.metadata', name: 'Metadata', version: '1.0.0', description: '  Shared demo  ', publisher: 'CN=Example Publisher', publisherDisplayName: 'Example', icon: 'images/icon.png', webDir: './app', entry: 'index.html' };
 const configPath = path.join(temp, 'CoCreate.config.js');
 const saveConfig = async () => fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 await saveConfig(); Config.clear();
 const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.equal(prepared.manifest.description, 'Shared demo');
 assert.equal(prepared.manifest.publisher, 'CN=Example Publisher');
 assert.equal(prepared.manifest.publisherDisplayName, 'Example');
 assert.equal(prepared.manifest.icon, 'images/icon.png');
 assert.equal(await fs.readFile(path.join(prepared.output, 'images/icon.png'), 'utf8'), 'image fixture');

 config.icon = 'missing.png'; await saveConfig(); Config.clear();
 await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /does not exist/);
 config.icon = '../outside.png'; await saveConfig(); Config.clear();
 await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /inside webDir/);
 config.icon = 'images/icon.svg'; await saveConfig(); Config.clear();
 await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /supported raster image/);
});
test('Windows package metadata maps stable semantic versions and isolates distribution artifacts', () => {
 const metadata = createWindowsPackageMetadata({ appId: 'app.cocreate.example', version: '1.2.3' }, 'x64', 'Release');
 assert.deepEqual(metadata, {
  appId: 'app.cocreate.example', applicationVersion: '1.2.3', packageVersion: '1.2.3.0',
  architecture: 'x64', configuration: 'Release', fileName: 'app.cocreate.example-1.2.3-x64-release.msix'
 });
 assert.equal(createWindowsPackageMetadata({ appId: 'app.cocreate.example', version: '65535.65535.65535' }, 'x86', 'Debug').packageVersion, '65535.65535.65535.0');
 assert.equal(createWindowsPackageMetadata({ appId: 'app.cocreate.example', version: '1.2.3' }, 'arm64', 'Release').fileName,
  'app.cocreate.example-1.2.3-arm64-release.msix');
 for (const version of ['0.1.0', '1.0.0.0', '01.2.3', '1.65536.0', '1.2.65536', '65536.0.0', '1.2.3-beta.1', '1.2.3+build.4']) {
  assert.throws(() => createWindowsPackageMetadata({ appId: 'app.cocreate.example', version }, 'x64', 'Release'), /Windows packages require|Windows package version requires/);
 }
 for (const appId of ['ab', 'a'.repeat(51), 'bad_name.app', 'con', 'CON.tools', 'app.xn--bad', 'xn--bad', 'app.']) {
  assert.throws(() => createWindowsPackageMetadata({ appId, version: '1.0.0' }, 'x64', 'Release'), /valid Windows package identity name/);
 }
 assert.equal(createWindowsPackageMetadata({ appId: 'a'.repeat(50), version: '1.0.0' }, 'x64', 'Release').appId, 'a'.repeat(50));
 assert.throws(() => createWindowsPackageMetadata({ appId: 'app.valid', version: '1.0.0' }, 'x64', 'ReleaseCandidate'), /architecture or configuration/);
});
test('Windows packaging consumes validated metadata, preserves identity and writes under ignored dist', async () => {
 const build = await fs.readFile(path.join(root, 'scripts/windows/build.ps1'), 'utf8');
 const prepare = await fs.readFile(path.join(root, 'scripts/windows/prepare-package.ps1'), 'utf8');
 assert.match(build, /package-metadata\.mjs/);
 assert.match(build, /dist\/windows/);
 assert.match(build, /packageMetadata\.fileName/);
 assert.match(build, /--no-sign/);
 assert.match(prepare, /Identity\.Name = \$PackageIdentityName/);
 assert.match(prepare, /Identity\.Version = \$PackageVersion/);
 assert.match(prepare, /X500DistinguishedName/);
 assert.match(prepare, /match the signing certificate/);
});
test('Android build forwards prepared assets to Gradle as one path-safe property', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps android build ')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const repo = path.join(temp, 'repository with spaces');
 const bin = path.join(temp, 'tools with spaces');
 const javaHome = path.join(temp, 'jdk 17');
 const prepared = path.join(repo, 'prepared app assets');
 const preparedRelative = path.join(repo, 'relative prepared assets');
 const android = path.join(repo, 'src/native/android');
 const scriptDir = path.join(repo, 'scripts/android');
 await fs.mkdir(bin, { recursive: true }); await fs.mkdir(path.join(javaHome, 'bin'), { recursive: true });
 await fs.mkdir(prepared, { recursive: true }); await fs.writeFile(path.join(prepared, 'app.json'), '{}');
 await fs.mkdir(preparedRelative, { recursive: true }); await fs.writeFile(path.join(preparedRelative, 'app.json'), '{}');
 await fs.mkdir(android, { recursive: true }); await fs.mkdir(scriptDir, { recursive: true });
 await fs.copyFile(path.join(root, 'scripts/android/build.sh'), path.join(scriptDir, 'build.sh'));
 await fs.copyFile(path.join(root, 'scripts/android/env.sh'), path.join(scriptDir, 'env.sh'));
 const argsLog = path.join(temp, 'gradle args.log'); const npmLog = path.join(temp, 'npm calls.log');
 const writeTool = async (name, body, destination = bin) => {
  const file = path.join(destination, name); await fs.writeFile(file, `#!/bin/sh\n${body}\n`); await fs.chmod(file, 0o755);
 };
 await writeTool('npm', 'printf "%s\\n" "$*" >> "$NPM_LOG"');
 await writeTool('node', 'printf "%s\\n" "$PREPARED_OUTPUT"');
 await writeTool('java', 'exit 0', path.join(javaHome, 'bin'));
 await writeTool('javac', 'echo "javac 17.0.10"', path.join(javaHome, 'bin'));
 await fs.writeFile(path.join(android, 'gradlew'), '#!/bin/sh\nprintf "%s\\0" "$@" > "$GRADLE_ARGS"\n');
 await fs.chmod(path.join(android, 'gradlew'), 0o755);
 const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, JAVA_HOME: javaHome, ANDROID_SDK_ROOT: path.join(temp, 'Android SDK with spaces'), PREPARED_OUTPUT: prepared, GRADLE_ARGS: argsLog, NPM_LOG: npmLog };
 const run = (variant, extra = {}) => spawnSync('/bin/bash', [path.join(scriptDir, 'build.sh'), variant], { cwd: temp, env: { ...env, ...extra }, encoding: 'utf8' });
 let result = run('debug');
 assert.equal(result.status, 0, result.stderr);
 let args = (await fs.readFile(argsLog)).toString().split('\0').filter(Boolean);
 assert.deepEqual(args, ['--no-daemon', `-PappsAssets=${prepared}`, ':app:assembleDebug']);
 result = run('release', { COCREATE_APPS_ASSETS: path.relative(repo, preparedRelative) });
 assert.equal(result.status, 0, result.stderr);
 args = (await fs.readFile(argsLog)).toString().split('\0').filter(Boolean);
 assert.deepEqual(args, ['--no-daemon', `-PappsAssets=${preparedRelative}`, ':app:bundleRelease']);
 assert.equal((await fs.readFile(npmLog, 'utf8')).trim().split('\n').length, 1);
 result = run('debug', { COCREATE_APPS_ASSETS: path.join(repo, 'missing assets') });
 assert.notEqual(result.status, 0);
 assert.match(result.stderr, /Prepared Android app assets are missing or invalid/);
});
test('project discovery ignores internal Xcode workspaces and rejects ambiguity', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'App.xcodeproj/project.xcworkspace'), { recursive: true });
 const command = 'set -euo pipefail; source "$1"; select_ios_project "$2"; printf "%s\\n" "${PROJECT_ARGS[@]}"';
 let result = spawnSync('bash', ['-c', command, 'test', path.join(root, 'scripts/ios/project.sh'), temp], { encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /^-project\n/);
 await fs.mkdir(path.join(temp, 'Other.xcodeproj'));
 result = spawnSync('bash', ['-c', command, 'test', path.join(root, 'scripts/ios/project.sh'), temp], { encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.match(result.stderr, /one iOS host project/);
});
test('Android build reports missing host without requiring or installing Java', { skip: process.platform !== 'linux' }, () => {
 const result = spawnSync('bash', ['scripts/android/build.sh', 'debug'], { cwd: root, encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.match(result.stderr, /host project is not scaffolded/);
});
test('iOS remote runner rejects a mismatched source revision before invoking a build', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-remote-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 assert.equal(spawnSync('git', ['init', temp]).status, 0);
 // Empty repository has no matching HEAD; no xcodebuild or remote connection is involved.
 const result = spawnSync('bash', ['scripts/ios/build-remote.sh', temp, 'archive', 'CoCreateApps', '', '', '', 'different-revision'], { cwd: root, encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.match(result.stderr, /must be clean and match revision/);
});
test('iOS metadata maps prepared identity and validates Apple bundle and version rules', async t => {
 const app = { appId: 'com.co-create.example-app', name: 'CoCreate Example', version: '1.2.3', publisher: 'not a signing team', publisherDisplayName: 'CoCreate' };
 assert.deepEqual(createIOSBuildSettings(app), {
  PRODUCT_BUNDLE_IDENTIFIER: app.appId,
  APP_DISPLAY_NAME: app.name,
  MARKETING_VERSION: app.version,
  CURRENT_PROJECT_VERSION: '1'
 });
 assert.deepEqual(createIOSBuildSettings(app, { action: 'simulator' }), createIOSBuildSettings(app, { action: 'simulator' }));
 assert.deepEqual(createIOSBuildSettings(app, { action: 'archive', buildNumber: '42' }), {
  PRODUCT_BUNDLE_IDENTIFIER: app.appId,
  APP_DISPLAY_NAME: app.name,
  MARKETING_VERSION: app.version,
  CURRENT_PROJECT_VERSION: '42'
 });
 for (const appId of ['com.example_name.app', '.com.example', 'com..example', 'com.example.', 'com.-example', 'com.example-', 'com example.app'])
  assert.throws(() => createIOSBuildSettings({ ...app, appId }), /bundle identifier/);
 for (const version of ['1.2', '1.2.3-beta', '1.2.3+build.4', '01.2.3', '1.02.3', '1.2.03'])
  assert.throws(() => createIOSBuildSettings({ ...app, version }), /stable three-component numeric/);
 for (const buildNumber of ['0', '01', '-1', '1.2', 'abc', '9007199254740992'])
  assert.throws(() => createIOSBuildSettings(app, { action: 'archive', buildNumber }), /positive safe integer/);
 for (const buildNumber of [undefined, ''])
  assert.throws(() => createIOSBuildSettings(app, { action: 'archive', buildNumber }), /COCREATE_IOS_BUILD_NUMBER/);
 assert.throws(() => createIOSBuildSettings({ ...app, name: 'Bad $(PRODUCT_NAME)' }), /display name/);
});
test('iOS metadata files isolate applications and preserve prepared app.json', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-metadata-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const first = { appId: 'com.example.first', name: 'First App', version: '1.0.0', description: 'First description', capabilities: ['apps.ios'] };
 const second = { appId: 'com.example.second', name: 'Second App', version: '2.3.4', description: 'Second description', capabilities: ['apps.ios'] };
 const firstPath = path.join(temp, 'first.json'); const secondPath = path.join(temp, 'second.json');
 await fs.writeFile(firstPath, JSON.stringify(first)); await fs.writeFile(secondPath, JSON.stringify(second));
 const outputRoot = path.join(temp, 'metadata');
 const firstOutput = await writeIOSBuildSettings(firstPath, { outputRoot });
 const secondOutput = await writeIOSBuildSettings(secondPath, { outputRoot });
 assert.notEqual(firstOutput, secondOutput);
 assert.deepEqual(JSON.parse(await fs.readFile(firstOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: first.appId, APP_DISPLAY_NAME: first.name,
  MARKETING_VERSION: first.version, CURRENT_PROJECT_VERSION: '1'
 });
 assert.deepEqual(JSON.parse(await fs.readFile(secondOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: second.appId, APP_DISPLAY_NAME: second.name,
  MARKETING_VERSION: second.version, CURRENT_PROJECT_VERSION: '1'
 });
 assert.deepEqual(JSON.parse(await fs.readFile(firstPath, 'utf8')), first);
 assert.deepEqual(JSON.parse(await fs.readFile(secondPath, 'utf8')), second);
 const encoded = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--xcodebuild', firstOutput]);
 assert.equal(encoded.status, 0, encoded.stderr.toString());
 assert.deepEqual(encoded.stdout.toString().split('\0').filter(Boolean), [
  `PRODUCT_BUNDLE_IDENTIFIER=${first.appId}`, `APP_DISPLAY_NAME=${first.name}`,
  `MARKETING_VERSION=${first.version}`, 'CURRENT_PROJECT_VERSION=1'
 ]);
});
test('remote iOS build runner forwards explicit build number', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-runner-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 assert.equal(spawnSync('git', ['init', '-q', temp]).status, 0);
 const scriptDir = path.join(temp, 'scripts/ios'); await fs.mkdir(scriptDir, { recursive: true });
 const capture = path.join(temp, 'captured-build-number');
 await fs.writeFile(path.join(scriptDir, 'build-local.sh'), `#!/usr/bin/env bash\nprintf '%s' "$COCREATE_IOS_BUILD_NUMBER" > '${capture}'\n`);
 await fs.chmod(path.join(scriptDir, 'build-local.sh'), 0o755);
 spawnSync('git', ['-C', temp, 'add', '.']);
 spawnSync('git', ['-C', temp, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture']);
 const revision = spawnSync('git', ['-C', temp, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
 const result = spawnSync('bash', [path.join(root, 'scripts/ios/build-remote.sh'), temp, 'archive', 'CoCreateApps', '', '', '', revision, '', '73'], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(capture, 'utf8'), '73');
});
test('app preparation preserves exact native authorization entries and defaults to deny', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-native-auth-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'app')); await fs.writeFile(path.join(temp, 'app/index.html'), '<html><head></head></html>');
 await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { appId: 'app.cocreate.auth', name: 'Test', version: '1.0.0', webDir: './app', entry: 'index.html', nativeAuthorization: ['com.example.NativeFixture', 'com.example.NativeFixture.run'] };
 const configPath = path.join(temp, 'CoCreate.config.js');
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 Config.clear();
 const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 const written = JSON.parse(await fs.readFile(path.join(prepared.output, 'app.json'), 'utf8'));
 assert.deepEqual(written.nativeAuthorization, config.nativeAuthorization);
 config.nativeAuthorization = ['com.example.NativeFixture.*'];
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 Config.clear();
 Config.delete('apps.nativeAuthorization');
 await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /exact fully qualified Java class or member names/);
 delete config.nativeAuthorization;
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: config }) + ';\n');
 Config.clear();
 Config.delete('apps.nativeAuthorization');
 const deniedByDefault = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.deepEqual(deniedByDefault.manifest.nativeAuthorization, []);
});
test('a browser bootstrap that cannot replace navigator exposes its error and preserves the original', () => {
 const code = `
  import assert from 'node:assert/strict';
  const original = {};
  Object.defineProperty(globalThis, 'navigator', { configurable: false, get: () => original });
  globalThis.window = globalThis;
  const { default: NativeApps } = await import('./src/native/index.js');
  assert.equal(NativeApps.initializationError.name, 'NotSupportedError');
  assert.equal(globalThis.navigator, original);
 `;
 const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr);
});
