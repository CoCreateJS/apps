import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { createWindowsPackageMetadata } from '../scripts/windows/package-metadata.mjs';
import { createIOSBuildSettings, createIOSBuildPaths, writeIOSBuildSettings, resolveLocalEntry, resolveIconSource } from '../scripts/ios/build-metadata.mjs';
import { createAssetCatalog } from '../scripts/ios/prepare-icon.mjs';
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
  CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: ''
 });
 assert.equal(a.manifest.publisher, undefined);
 assert.equal(a.manifest.publisherDisplayName, undefined);
 assert.equal(a.manifest.icon, undefined);
 const isolatedOutput = path.join(temp, 'build/ios-input/app.cocreate.test/1.0.0/build-1/Debug/simulator/test-run/web');
 const isolated = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js'), outputDir: isolatedOutput });
 assert.equal(isolated.output, isolatedOutput);
 assert.equal(await fs.readFile(path.join(isolated.output, '_cocreate/apps.js'), 'utf8'), 'native bootstrap');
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
  CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: ''
 });
 assert.deepEqual(createIOSBuildSettings(app, { action: 'simulator' }), createIOSBuildSettings(app, { action: 'simulator' }));
 assert.deepEqual(createIOSBuildSettings(app, { action: 'archive', buildNumber: '42' }), {
  PRODUCT_BUNDLE_IDENTIFIER: app.appId,
  APP_DISPLAY_NAME: app.name,
  MARKETING_VERSION: app.version,
  CURRENT_PROJECT_VERSION: '42', CODE_SIGN_STYLE: 'Automatic'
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
test('iOS signing is external, validated for devices, and disabled for simulators', () => {
 const app = { appId: 'com.example.signing', name: 'Signing', version: '1.0.0' };
 const simulator = createIOSBuildSettings(app, { action: 'simulator', configuration: 'Release', signing: { developmentTeam: 'ABCDEFGHIJ' } });
 assert.equal(simulator.CODE_SIGNING_ALLOWED, 'NO'); assert.equal(simulator.CODE_SIGN_IDENTITY, ''); assert.equal(simulator.DEVELOPMENT_TEAM, undefined);
 for (const configuration of ['Debug', 'Release']) {
  const automatic = createIOSBuildSettings(app, { action: 'device', configuration, signing: { developmentTeam: 'ABCDEFGHIJ' } });
  assert.equal(automatic.CODE_SIGN_STYLE, 'Automatic'); assert.equal(automatic.DEVELOPMENT_TEAM, 'ABCDEFGHIJ');
 }
 const manual = createIOSBuildSettings(app, { action: 'device', signing: {
  codeSignStyle: 'Manual', developmentTeam: 'ABCDEFGHIJ', codeSignIdentity: 'Apple Development: Example',
  provisioningProfileSpecifier: 'CoCreate Development'
 } });
 assert.equal(manual.CODE_SIGN_STYLE, 'Manual'); assert.equal(manual.CODE_SIGN_IDENTITY, 'Apple Development: Example');
 assert.equal(manual.PROVISIONING_PROFILE_SPECIFIER, 'CoCreate Development');
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', signing: { codeSignStyle: 'Manual' } }), /requires COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', signing: { codeSignIdentity: 'Developer ID' } }), /Set COCREATE_IOS_CODE_SIGN_STYLE=Manual/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', signing: { codeSignStyle: 'Automatic', provisioningProfileSpecifier: 'Profile' } }), /Set COCREATE_IOS_CODE_SIGN_STYLE=Manual/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', signing: { codeSignStyle: 'sometimes' } }), /must be Automatic or Manual/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', signing: { developmentTeam: 'bad-team' } }), /10-character Apple team ID/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'device', configuration: 'Profile' }), /Debug or Release/);
 assert.throws(() => createIOSBuildSettings(app, { action: 'archive', buildNumber: '8', configuration: 'Debug' }), /require Release/);
});
test('iOS metadata files isolate applications and preserve prepared app.json', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-metadata-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const first = { appId: 'com.example.first', name: 'First App', version: '1.0.0', entry: 'nested/index.html#home', icon: 'images/icon.png', description: 'First description', capabilities: ['apps.ios'] };
 const second = { appId: 'com.example.second', name: 'Second App', version: '2.3.4', entry: 'index.html', description: 'Second description', capabilities: ['apps.ios'] };
 const firstRoot = path.join(temp, 'first'); const secondRoot = path.join(temp, 'second');
 await fs.mkdir(path.join(firstRoot, 'nested'), { recursive: true }); await fs.mkdir(path.join(firstRoot, 'images'), { recursive: true }); await fs.mkdir(secondRoot);
 await fs.writeFile(path.join(firstRoot, 'app.json'), JSON.stringify(first)); await fs.writeFile(path.join(firstRoot, 'nested/index.html'), '<html>first</html>');
 await fs.writeFile(path.join(firstRoot, 'images/icon.png'), Buffer.from([1, 2, 3]));
 await fs.writeFile(path.join(secondRoot, 'app.json'), JSON.stringify(second)); await fs.writeFile(path.join(secondRoot, 'index.html'), '<html>second</html>');
 const outputRoot = path.join(temp, 'metadata');
 const firstOutput = await writeIOSBuildSettings(path.join(firstRoot, 'app.json'), { outputRoot });
 const secondOutput = await writeIOSBuildSettings(path.join(secondRoot, 'app.json'), { outputRoot });
 assert.notEqual(firstOutput, secondOutput);
 assert.deepEqual(JSON.parse(await fs.readFile(firstOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: first.appId, APP_DISPLAY_NAME: first.name,
  MARKETING_VERSION: first.version, CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: '', COCREATE_APPS_ASSETS: firstRoot,
  COCREATE_IOS_ICON_SOURCE: path.join(firstRoot, 'images/icon.png'),
  COCREATE_IOS_BUILD_ROOT: path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator'),
  COCREATE_IOS_ASSET_CATALOG: path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets'),
  COCREATE_IOS_DERIVED_DATA: path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'DerivedData'),
  COCREATE_IOS_ARCHIVE_PATH: path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'archive', `${first.appId}-${first.version}-1.xcarchive`),
  COCREATE_IOS_EXPORT_PATH: path.join(root, 'dist/ios', first.appId, first.version, 'build-1')
 });
 assert.deepEqual(JSON.parse(await fs.readFile(secondOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: second.appId, APP_DISPLAY_NAME: second.name,
  MARKETING_VERSION: second.version, CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: '', COCREATE_APPS_ASSETS: secondRoot,
  COCREATE_IOS_ICON_SOURCE: '',
  COCREATE_IOS_BUILD_ROOT: path.join(root, 'build/ios/apps', second.appId, second.version, 'build-1', 'Debug', 'simulator'),
  COCREATE_IOS_ASSET_CATALOG: path.join(root, 'build/ios/apps', second.appId, second.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets'),
  COCREATE_IOS_DERIVED_DATA: path.join(root, 'build/ios/apps', second.appId, second.version, 'build-1', 'Debug', 'simulator', 'DerivedData'),
  COCREATE_IOS_ARCHIVE_PATH: path.join(root, 'build/ios/apps', second.appId, second.version, 'build-1', 'Debug', 'simulator', 'archive', `${second.appId}-${second.version}-1.xcarchive`),
  COCREATE_IOS_EXPORT_PATH: path.join(root, 'dist/ios', second.appId, second.version, 'build-1')
 });
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(firstRoot, 'app.json'), 'utf8')), first);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(secondRoot, 'app.json'), 'utf8')), second);
 assert.equal(await fs.readFile(path.join(firstRoot, 'images/icon.png'), 'utf8'), '\u0001\u0002\u0003');
 const encoded = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--xcodebuild', firstOutput]);
 assert.equal(encoded.status, 0, encoded.stderr.toString());
 assert.deepEqual(encoded.stdout.toString().split('\0').filter(Boolean), [
  `PRODUCT_BUNDLE_IDENTIFIER=${first.appId}`, `APP_DISPLAY_NAME=${first.name}`,
  `MARKETING_VERSION=${first.version}`, 'CURRENT_PROJECT_VERSION=1', 'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO', 'CODE_SIGN_IDENTITY=', `COCREATE_APPS_ASSETS=${firstRoot}`,
  `COCREATE_IOS_ICON_SOURCE=${path.join(firstRoot, 'images/icon.png')}`,
  `COCREATE_IOS_BUILD_ROOT=${path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator')}`,
  `COCREATE_IOS_ASSET_CATALOG=${path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets')}`,
  `COCREATE_IOS_DERIVED_DATA=${path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'DerivedData')}`,
  `COCREATE_IOS_ARCHIVE_PATH=${path.join(root, 'build/ios/apps', first.appId, first.version, 'build-1', 'Debug', 'simulator', 'archive', `${first.appId}-${first.version}-1.xcarchive`)}`,
  `COCREATE_IOS_EXPORT_PATH=${path.join(root, 'dist/ios', first.appId, first.version, 'build-1')}`
 ]);
});

test('iOS paths isolate application, version, build, configuration, destination, and remote runs', () => {
 const app = { appId: 'com.example.one', name: 'One', version: '1.2.3' };
 const options = { buildNumber: '7', runId: 'run-a', buildDirectory: '/tmp/ios-build', distributionDirectory: '/tmp/ios-dist', remoteRoot: '/remote/apps' };
 const debug = createIOSBuildPaths(app, { ...options, action: 'simulator' });
 const debugRepeated = createIOSBuildPaths(app, { ...options, action: 'simulator', runId: 'run-b' });
 const simulatorRelease = createIOSBuildPaths(app, { ...options, action: 'simulator', configuration: 'Release' });
 const deviceDebug = createIOSBuildPaths(app, { ...options, action: 'device' });
 const deviceRelease = createIOSBuildPaths(app, { ...options, action: 'device', configuration: 'Release' });
 const archive = createIOSBuildPaths(app, { ...options, action: 'archive' });
 const otherBuild = createIOSBuildPaths(app, { ...options, action: 'archive', buildNumber: '8' });
 const otherVersion = createIOSBuildPaths({ ...app, version: '1.2.4' }, { ...options, action: 'archive' });
 const otherApp = createIOSBuildPaths({ ...app, appId: 'com.example.two' }, { ...options, action: 'archive' });
 const exportPaths = createIOSBuildPaths(app, { ...options, action: 'export' });
 assert.equal(debug.configuration, 'Debug'); assert.equal(debug.destination, 'simulator');
 assert.equal(simulatorRelease.configuration, 'Release'); assert.equal(simulatorRelease.destination, 'simulator');
 assert.equal(deviceDebug.configuration, 'Debug'); assert.equal(deviceDebug.destination, 'device');
 assert.equal(deviceRelease.configuration, 'Release'); assert.equal(deviceRelease.destination, 'device');
 assert.notEqual(deviceDebug.buildRoot, deviceRelease.buildRoot); assert.notEqual(deviceDebug.buildRoot, debug.buildRoot);
 assert.equal(archive.configuration, 'Release'); assert.equal(archive.destination, 'device');
 assert.equal(debug.buildRoot, debugRepeated.buildRoot);
 assert.notEqual(debug.remoteAssetsPath, debugRepeated.remoteAssetsPath);
 assert.notEqual(debug.buildRoot, archive.buildRoot);
 assert.notEqual(archive.buildRoot, otherBuild.buildRoot);
 assert.notEqual(archive.buildRoot, otherVersion.buildRoot);
 assert.notEqual(archive.buildRoot, otherApp.buildRoot);
 assert.equal(exportPaths.archivePath, archive.archivePath);
 assert.equal(exportPaths.exportPath, path.join('/tmp/ios-dist/ios', app.appId, app.version, 'build-7'));
 assert.equal(debug.localStagingPath, path.join('/tmp/ios-build/ios-input', app.appId, app.version, 'build-7', 'Debug', 'simulator', 'run-a', 'web'));
 assert.equal(debug.remoteAssetsPath, path.join('/remote/apps/build/ios-input', app.appId, app.version, 'build-7', 'Debug', 'simulator', 'run-a', 'web'));
});

test('iOS output reset removes only the selected build and preserves explicit overrides and unrelated apps', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-reset-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const build = path.join(temp, 'build/ios/apps/one/1.0.0/build-1/Release/device');
 const unrelated = path.join(temp, 'build/ios/apps/two/1.0.0/build-1/Release/device/keep');
 const derived = path.join(build, 'DerivedData');
 const archive = path.join(build, 'archive/app.xcarchive'); const exported = path.join(temp, 'dist/ios/one/1.0.0/build-1');
 for (const directory of [derived, archive, exported, path.dirname(unrelated)]) await fs.mkdir(directory, { recursive: true });
 await fs.writeFile(unrelated, 'keep'); await fs.writeFile(path.join(derived, 'stale'), 'stale'); await fs.writeFile(path.join(archive, 'stale'), 'stale');
 const reset = (action, archiveOverride = '', exportOverride = '') => spawnSync('bash', [path.join(root, 'scripts/ios/reset-build-outputs.sh'), action, derived, archive, archiveOverride, exported, exportOverride], { encoding: 'utf8' });
 let result = reset('archive'); assert.equal(result.status, 0, result.stderr);
 for (const directory of [derived, archive]) await assert.rejects(fs.stat(directory));
 assert.equal(await fs.readFile(unrelated, 'utf8'), 'keep');
 await fs.mkdir(archive, { recursive: true }); await fs.writeFile(path.join(archive, 'custom'), 'keep override');
 await fs.mkdir(exported, { recursive: true }); await fs.writeFile(path.join(exported, 'custom'), 'keep export override');
 result = reset('archive', archive, exported); assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(path.join(archive, 'custom'), 'utf8'), 'keep override');
 assert.equal(await fs.readFile(path.join(exported, 'custom'), 'utf8'), 'keep export override');
 result = reset('export'); assert.equal(result.status, 0, result.stderr); await assert.rejects(fs.stat(exported));
});

test('iOS build locks serialize identical builds and shared explicit output overrides', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-lock-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const lockScript = path.join(root, 'scripts/ios/build-lock.sh');
 const buildRoot = path.join(temp, 'build/one'); const sharedOutput = path.join(temp, 'custom/archive.xcarchive');
 const ready = path.join(temp, 'ready');
 const command = `source "$1"; acquire_ios_build_lock "$2" "$3"; touch "$4"; sleep 0.4`;
 const owner = spawn('/bin/bash', ['-c', command, 'lock-test', lockScript, buildRoot, sharedOutput, ready], { stdio: 'ignore' });
 for (let i = 0; i < 100; i++) { try { await fs.stat(ready); break; } catch { await new Promise(resolve => setTimeout(resolve, 5)); } }
 await fs.stat(ready);
 let conflict = spawnSync('/bin/bash', ['-c', 'source "$1"; acquire_ios_build_lock "$2" "$3"', 'lock-test', lockScript, buildRoot, path.join(temp, 'other.xcarchive')], { encoding: 'utf8' });
 assert.notEqual(conflict.status, 0); assert.match(conflict.stderr, /already owns output lock/);
 conflict = spawnSync('/bin/bash', ['-c', 'source "$1"; acquire_ios_build_lock "$2" "$3"', 'lock-test', lockScript, path.join(temp, 'build/two'), sharedOutput], { encoding: 'utf8' });
 assert.notEqual(conflict.status, 0); assert.match(conflict.stderr, /already owns output lock/);
 await new Promise((resolve, reject) => { owner.once('error', reject); owner.once('close', code => code === 0 ? resolve() : reject(new Error(`lock owner exited ${code}`))); });
 conflict = spawnSync('/bin/bash', ['-c', 'source "$1"; acquire_ios_build_lock "$2"', 'lock-test', lockScript, buildRoot], { encoding: 'utf8' });
 assert.equal(conflict.status, 0, conflict.stderr);
});

test('iOS artwork paths are confined to prepared assets and invalid configured artwork fails', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-artwork-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'images')); await fs.writeFile(path.join(temp, 'images/icon.png'), 'fixture');
 assert.equal(await resolveIconSource(temp, 'images/icon.png'), path.join(temp, 'images/icon.png'));
 assert.equal(await resolveIconSource(temp, undefined), '');
 for (const value of ['../outside.png', '/outside.png', 'missing.png']) await assert.rejects(resolveIconSource(temp, value));
 const outside = path.join(os.tmpdir(), `apps-ios-icon-link-${process.pid}`); await fs.writeFile(outside, 'outside');
 try { await fs.symlink(outside, path.join(temp, 'escape.png')); await assert.rejects(resolveIconSource(temp, 'escape.png')); }
 finally { await fs.rm(outside, { force: true }); }
});

test('iOS asset catalog generation is isolated, deterministic, and clears prior artwork', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-catalog-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const first = path.join(temp, 'one', 'Assets.xcassets'); const second = path.join(temp, 'two', 'Assets.xcassets');
 const image = await createAssetCatalog(first); await fs.writeFile(image, 'old generated image'); await fs.writeFile(path.join(first, 'stale'), 'old');
 await createAssetCatalog(first); await createAssetCatalog(second);
 const expected = { images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }], info: { author: 'xcode', version: 1 } };
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(first, 'AppIcon.appiconset/Contents.json'))), expected);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(second, 'AppIcon.appiconset/Contents.json'))), expected);
 await assert.rejects(fs.stat(image)); await assert.rejects(fs.stat(path.join(first, 'stale')));
});

test('iOS prepared asset copy preserves complete tree and removes stale files', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-copy-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const source = path.join(temp, 'prepared app'); const target = path.join(temp, 'build');
 await fs.mkdir(path.join(source, '_cocreate'), { recursive: true });
 await fs.mkdir(path.join(source, 'images/nested'), { recursive: true });
 for (const [name, bytes] of [['app.json', '{"entry":"index.html"}\n'], ['index.html', '<script src="_cocreate/apps.js"></script>'], ['_cocreate/apps.js', 'bridge\0bytes'], ['images/nested/a.bin', Buffer.from([0, 1, 2, 255])], ['.hidden', 'hidden']]) {
  const file = path.join(source, name); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, bytes);
 }
 const destination = path.join(target, 'Products/CoCreateApps.app/web');
 await fs.mkdir(destination, { recursive: true }); await fs.writeFile(path.join(destination, 'stale.txt'), 'stale');
 const script = path.join(root, 'scripts/ios/copy-assets.sh');
 const runCopy = () => spawnSync('bash', [script], { encoding: 'utf8', env: { ...process.env, COCREATE_APPS_ASSETS: source, TARGET_BUILD_DIR: path.join(target, 'Products'), UNLOCALIZED_RESOURCES_FOLDER_PATH: 'CoCreateApps.app' } });
 let result = runCopy(); assert.equal(result.status, 0, result.stderr);
 for (const name of ['app.json', 'index.html', '_cocreate/apps.js', 'images/nested/a.bin', '.hidden'])
  assert.deepEqual(await fs.readFile(path.join(destination, name)), await fs.readFile(path.join(source, name)), name);
 await assert.rejects(fs.stat(path.join(destination, 'stale.txt')));
 await fs.rm(source, { recursive: true }); await fs.mkdir(source); await fs.writeFile(path.join(source, 'app.json'), '{}'); await fs.writeFile(path.join(source, 'index.html'), 'second app');
 result = runCopy(); assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(path.join(destination, 'index.html'), 'utf8'), 'second app');
 await assert.rejects(fs.stat(path.join(destination, '_cocreate/apps.js')));
 await fs.rm(source, { recursive: true }); result = runCopy(); assert.notEqual(result.status, 0); assert.match(result.stderr, /prepared web directory/);
});

test('iOS entry validation accepts nested fragments and rejects remote, traversal, missing, and escaping paths', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-entry-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'nested')); await fs.writeFile(path.join(temp, 'nested/index.html'), 'ok');
 const entry = await resolveLocalEntry(temp, 'nested/index.html#section');
 assert.equal(entry.path, path.join(temp, 'nested/index.html')); assert.equal(entry.fragment, '#section');
 for (const value of ['https://example.com/index.html', 'https://ios-entry.invalid/index.html', '../outside.html', '%2e%2e/outside.html', '/absolute.html', 'missing.html'])
  await assert.rejects(resolveLocalEntry(temp, value));
 const outside = path.join(os.tmpdir(), `apps-ios-link-${process.pid}`); await fs.writeFile(outside, 'outside');
 try { await fs.symlink(outside, path.join(temp, 'escape')); await assert.rejects(resolveLocalEntry(temp, 'escape')); }
 finally { await fs.rm(outside, { force: true }); }
});
test('remote iOS build runner forwards configuration and non-secret signing settings', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-runner-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 assert.equal(spawnSync('git', ['init', '-q', temp]).status, 0);
 const scriptDir = path.join(temp, 'scripts/ios'); await fs.mkdir(scriptDir, { recursive: true });
 await fs.writeFile(path.join(temp, '.gitignore'), 'build/\ndist/\n');
 const capture = path.join(temp, 'captured-build-settings');
 await fs.writeFile(path.join(scriptDir, 'build-local.sh'), `#!/usr/bin/env bash\nprintf '%s\\n%s\\n%s\\n%s\\n%s\\n%s\\n%s\\n%s\\n%s' "$COCREATE_IOS_BUILD_NUMBER" "$COCREATE_APPS_ASSETS" "$COCREATE_IOS_EXPORT_PATH" "$COCREATE_IOS_DEVELOPMENT_TEAM" "$COCREATE_IOS_CODE_SIGN_STYLE" "$COCREATE_IOS_CODE_SIGN_IDENTITY" "$COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER" "$1" "$2" > '${capture}'\n`);
 await fs.chmod(path.join(scriptDir, 'build-local.sh'), 0o755);
 spawnSync('git', ['-C', temp, 'add', '.']);
 spawnSync('git', ['-C', temp, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture']);
 const revision = spawnSync('git', ['-C', temp, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
 const assets = path.join(temp, 'build/ios-input/com.example.app/1.0.0/build-73/Release/device/run-1/web');
 const exportPath = path.join(temp, 'dist/ios/com.example.app/1.0.0/build-73');
 await fs.mkdir(assets, { recursive: true }); await fs.writeFile(path.join(assets, 'app.json'), '{}');
 const result = spawnSync('bash', [path.join(root, 'scripts/ios/build-remote.sh'), temp, 'archive', 'CoCreateApps', '', '', exportPath, revision, assets, '73', 'Release', 'ABCDEFGHIJ', 'Manual', 'Apple Development: Fixture', 'Fixture Profile'], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(capture, 'utf8'), `73\n${assets}\n${exportPath}\nABCDEFGHIJ\nManual\nApple Development: Fixture\nFixture Profile\narchive\nRelease`);
 await assert.rejects(fs.stat(assets));
});

test('iOS local build maps simulator, device, archive, configuration, and signing settings to mocked xcodebuild', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-xcode-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const bin = path.join(temp, 'bin'); const assets = path.join(temp, 'web'); const capture = path.join(temp, 'xcode-args');
 const appId = `com.example.command-${randomUUID().replaceAll('-', '')}`;
 await fs.mkdir(bin); await fs.mkdir(assets);
 await fs.writeFile(path.join(assets, 'app.json'), JSON.stringify({ appId, name: 'Command Fixture', version: '1.2.3', entry: 'index.html' }));
 await fs.writeFile(path.join(assets, 'index.html'), '<html><head></head><body></body></html>');
 const executable = async (name, source) => { const file = path.join(bin, name); await fs.writeFile(file, `#!/bin/sh\n${source}\n`); await fs.chmod(file, 0o755); };
 await executable('uname', 'echo Darwin'); await executable('swift', 'exit 0');
 await executable('xcodebuild', 'printf "%s\\0" "$@" > "$IOS_TEST_XCODE_CAPTURE"');
 t.after(() => fs.rm(path.join(root, 'build/ios/apps', appId), { recursive: true, force: true }));
 const cases = [
  { action: 'simulator', configuration: 'Debug', sdk: 'iphonesimulator', destination: 'simulator', signing: 'CODE_SIGNING_ALLOWED=NO', command: 'build' },
  { action: 'simulator', configuration: 'Release', sdk: 'iphonesimulator', destination: 'simulator', signing: 'CODE_SIGNING_ALLOWED=NO', command: 'build' },
  { action: 'device', configuration: 'Debug', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Automatic', command: 'build' },
  { action: 'device', configuration: 'Release', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Manual', command: 'build', manual: true },
  { action: 'archive', configuration: 'Release', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Automatic', command: 'archive' }
 ];
 for (const item of cases) {
  const result = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), item.action, item.configuration], {
   cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture,
    COCREATE_APPS_ASSETS: assets, COCREATE_IOS_BUILD_NUMBER: '76', COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ',
    COCREATE_IOS_CODE_SIGN_STYLE: item.manual ? 'Manual' : 'Automatic',
    COCREATE_IOS_CODE_SIGN_IDENTITY: item.manual ? 'Apple Development: Fixture' : '',
    COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER: item.manual ? 'Fixture Profile' : '' }
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const args = (await fs.readFile(capture, 'utf8')).split('\0').filter(Boolean);
  assert(args.includes('-sdk')); assert.equal(args[args.indexOf('-sdk') + 1], item.sdk);
  assert(args.includes('-configuration')); assert.equal(args[args.indexOf('-configuration') + 1], item.configuration);
  assert(args.includes(item.command)); assert(args.includes(`COCREATE_IOS_BUILD_ROOT=${path.join(root, 'build/ios/apps', appId, '1.2.3/build-76', item.configuration, item.destination === 'simulator' ? 'simulator' : 'device')}`));
  assert(args.includes(item.signing));
  if (item.destination === 'simulator') assert(!args.some(arg => arg.startsWith('DEVELOPMENT_TEAM=')));
  else assert(args.includes('DEVELOPMENT_TEAM=ABCDEFGHIJ'));
 }
});

test('native platform dispatcher forwards iOS destination and configuration while preserving the default command', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-dispatch-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const capture = path.join(temp, 'npm-args'); const npm = path.join(temp, 'npm-mock.mjs');
 await fs.writeFile(npm, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify(process.argv.slice(2)));`);
 const dispatch = (args) => spawnSync(process.execPath, [path.join(root, 'scripts/platform.mjs'), ...args], { encoding: 'utf8', env: { ...process.env, npm_execpath: npm } });
 let result = dispatch(['build', 'ios', 'device', 'Release']); assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(await fs.readFile(capture, 'utf8')), ['run', 'apps:ios:build', '--', 'device', 'Release']);
 result = dispatch(['build', 'ios']); assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(await fs.readFile(capture, 'utf8')), ['run', 'apps:ios:build']);
 result = dispatch(['build', 'ios', 'device', 'Profile']); assert.equal(result.status, 2);
 const scripts = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).scripts;
 assert.equal(scripts['apps:ios:build'], 'bash scripts/ios/build.sh');
 assert.equal(scripts['apps:ios:build:simulator'], 'bash scripts/ios/build.sh simulator');
});

test('remote iOS dispatcher forwards device configuration and signing values without transferring credentials', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-remote-dispatch-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const bin = path.join(temp, 'bin'); const capture = path.join(temp, 'remote-command'); const input = path.join(temp, 'remote-input');
 const assets = path.join(temp, 'web'); const configPath = path.join(temp, 'CoCreate.config.js');
 await fs.mkdir(bin); await fs.mkdir(assets);
 const app = { appId: `com.example.remote-${randomUUID().replaceAll('-', '')}`, name: 'Remote', version: '1.0.0', entry: 'index.html' };
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: app }) + ';\n');
 await fs.writeFile(path.join(assets, 'app.json'), JSON.stringify(app)); await fs.writeFile(path.join(assets, 'index.html'), '<html><head></head></html>');
 const writeCommand = async (name, source) => { const file = path.join(bin, name); await fs.writeFile(file, `#!/bin/sh\n${source}\n`); await fs.chmod(file, 0o755); };
 await writeCommand('git', 'case "$*" in *"rev-parse HEAD"*) echo 1111111111111111111111111111111111111111 ;; *"status --porcelain"*) exit 0 ;; *) exit 2 ;; esac');
 await writeCommand('ssh', `if [ "$2" ]; then case "$2" in 'mkdir -p -- '*) bash -c "$2" ;; *) printf '%s' "$2" > '${capture}'; cat > '${input}' ;; esac; fi`);
 await writeCommand('rsync', 'exit 0');
 const remoteRoot = path.join(temp, 'remote host');
 const result = spawnSync('bash', [path.join(root, 'scripts/ios/build.sh'), 'device', 'Release'], {
  cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, COCREATE_IOS_SSH_HOST: 'fixture',
   COCREATE_IOS_REMOTE_DIR: remoteRoot, COCREATE_APPS_ASSETS: assets, COCREATE_IOS_BUILD_NUMBER: '91',
   COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ', COCREATE_IOS_CODE_SIGN_STYLE: 'Manual',
   COCREATE_IOS_CODE_SIGN_IDENTITY: 'AppleDevelopmentFixture', COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER: 'Profile-91' }
 });
 assert.equal(result.status, 0, result.stderr || result.stdout);
 const command = await fs.readFile(capture, 'utf8');
 for (const value of ['device', 'Release', '91', 'ABCDEFGHIJ', 'Manual', 'AppleDevelopmentFixture', 'Profile-91']) assert(command.includes(value), value);
 assert.equal(await fs.readFile(input, 'utf8'), await fs.readFile(path.join(root, 'scripts/ios/build-remote.sh'), 'utf8'));
});

test('Xcode target compiles the configuration loader and packages prepared web assets', async () => {
 const project = await fs.readFile(path.join(root, 'src/native/ios/CoCreateApps.xcodeproj/project.pbxproj'), 'utf8');
 const build = await fs.readFile(path.join(root, 'scripts/ios/build-local.sh'), 'utf8');
 assert.match(project, /AppConfiguration\.swift in Sources/);
 assert.match(project, /Package prepared web assets/);
 assert.match(project, /scripts\/ios\/copy-assets\.sh/);
 assert.match(project, /COCREATE_IOS_ASSET_CATALOG/);
 assert.match(project, /ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon/);
 assert.match(build, /prepare-icon\.mjs.*METADATA_FILE/);
 assert.match(await fs.readFile(path.join(root, 'scripts/ios/generate-app-icon.swift'), 'utf8'), /hasAlpha: false/);
 assert.match(await fs.readFile(path.join(root, 'scripts/ios/generate-app-icon.swift'), 'utf8'), /min\(side \/ image\.size\.width, side \/ image\.size\.height\)/);
 assert.match(await fs.readFile(path.join(root, 'src/native/ios/App/HostViewController.swift'), 'utf8'), /loadFileURL\(app\.entry, allowingReadAccessTo: app\.webDirectory\)/);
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
