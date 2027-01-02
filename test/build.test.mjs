import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import Config from '@cocreate/config';
import { prepareApp } from '../scripts/prepare.mjs';
import { resolveAndroidBuild } from '../scripts/android/build.mjs';
import { resolveApplicationDefinition } from '../scripts/application-definition.mjs';
import { createWindowsPackageMetadata } from '../scripts/windows/package-metadata.mjs';
import { createIOSBuildSettings, createIOSBuildPaths, writeIOSBuildSettings, resolveLocalEntry } from '../scripts/ios/build-metadata.mjs';
import { createAssetCatalog } from '../scripts/ios/prepare-icon.mjs';
import { prepareAndroidLauncherArtwork } from '../scripts/android/prepare-launcher-artwork.mjs';
import { stageTemplate } from '../scripts/stage-template.mjs';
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
 await fs.writeFile(path.join(temp, 'app/manifest.webmanifest'), JSON.stringify({ name: 'Test', icons: [] }));
 await fs.writeFile(path.join(temp, 'app/app.js'), 'app'); await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { id: 'app.cocreate.test', name: 'Test', version: '1.0.0', scope: './app' };
 const configPath = path.join(temp, 'CoCreate.config.js'); await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.test', apps: config }) + ';\n');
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
	config.start_url = '../outside.html'; await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.test', apps: config }) + ';\n');
	await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /outside the application source scope/);
});

test('native preparation injects only the bridge and preserves compiled application files', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-native-prepare-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const web = path.join(temp, 'src'); await fs.mkdir(path.join(web, 'admin'), { recursive: true });
 await fs.mkdir(path.join(web, 'dist'), { recursive: true });
 const entry = '<html><head><script src="../dist/CoCreate.js"></script></head><body></body></html>\n';
 await fs.writeFile(path.join(web, 'admin/index.html'), entry);
 await fs.writeFile(path.join(web, 'manifest.webmanifest'), JSON.stringify({ name: 'Host fixture', icons: [] }));
 await fs.writeFile(path.join(web, 'dist/CoCreate.js'), 'compiled distribution stays unchanged');
 const bundlePath = path.join(temp, 'native.js'); await fs.writeFile(bundlePath, 'native bridge fixture');
 await fs.writeFile(path.join(temp, 'package.json'), JSON.stringify({ name: 'app.host.fixture', version: '1.0.0' }));
 const configPath = path.join(temp, 'CoCreate.config.js');
 const host = 'wss://dev.example.test:8443';
 await fs.writeFile(configPath, `module.exports = ${JSON.stringify({ host, apps: { id: 'app.host.fixture', scope: './src', start_url: './src/admin/index.html' } })};\n`);
 const prepared = await prepareApp({ configPath, repoRoot: root, bundlePath, outputDir: path.join(temp, 'prepared') });
 const html = await fs.readFile(path.join(prepared.output, 'admin/index.html'), 'utf8');
 assert.doesNotMatch(html, /CoCreateConfig|data-cocreate-host|_cocreate\/host\.js/);
 assert.ok(html.indexOf('data-cocreate-apps') < html.indexOf('../dist/CoCreate.js'));
 await assert.rejects(fs.access(path.join(prepared.output, '_cocreate/host.js')), { code: 'ENOENT' });
 const repeated = await prepareApp({ configPath, repoRoot: root, bundlePath, outputDir: path.join(temp, 'prepared') });
 const repeatedHTML = await fs.readFile(path.join(repeated.output, 'admin/index.html'), 'utf8');
 assert.doesNotMatch(repeatedHTML, /CoCreateConfig|data-cocreate-host|_cocreate\/host\.js/);
 await assert.rejects(fs.access(path.join(repeated.output, '_cocreate/host.js')), { code: 'ENOENT' });
 assert.equal(await fs.readFile(path.join(prepared.output, 'dist/CoCreate.js'), 'utf8'), 'compiled distribution stays unchanged');
 assert.equal(await fs.readFile(path.join(web, 'admin/index.html'), 'utf8'), entry);
});

test('shared native preparation resolves configuration once and accepts an existing normalized definition', async t => {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-native-definition-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
	const source = path.join(temp, 'src'); await fs.mkdir(source);
	await fs.writeFile(path.join(source, 'index.html'), '<html><head></head></html>');
	await fs.writeFile(path.join(source, 'manifest.webmanifest'), JSON.stringify({ name: 'Definition fixture', icons: [] }));
	await fs.writeFile(path.join(temp, 'package.json'), JSON.stringify({ version: '1.0.0' }));
	const configPath = path.join(temp, 'CoCreate.config.js');
	await fs.writeFile(configPath, 'module.exports = { host: "app.native.definition", apps: { chrome: {}, android: {}, ios: {}, windows: {} } };\n');
	const bundlePath = path.join(temp, 'native.js'); await fs.writeFile(bundlePath, 'native bridge');
	const originalPrompt = Config.prompt;
	let promptCalls = 0;
	Config.prompt = async (...args) => { promptCalls++; return originalPrompt(...args); };
	try {
		const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath, outputDir: path.join(temp, 'first prepared') });
		assert.equal(promptCalls, 1);
		assert.equal(prepared.application.id, 'app.native.definition.app');
		assert.deepEqual(prepared.manifest.capabilities, []);
		const second = await prepareApp({ application: prepared.application, repoRoot: temp, bundlePath, outputDir: path.join(temp, 'second prepared') });
		assert.equal(promptCalls, 1);
		assert.equal(second.manifest.appId, prepared.application.id);
	} finally { Config.prompt = originalPrompt; }
});
test('native bridge compilation is explicit, while preparation consumes an existing bundle', async t => {
 const packageJson = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
 assert.match(packageJson.scripts['build:native'], /webpack .*--env native=true/);
 assert.equal(packageJson.scripts.prepack, 'npm run build:native');

 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-bridge-lifecycle-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const webDir = path.join(temp, 'web'); await fs.mkdir(webDir);
 await fs.writeFile(path.join(webDir, 'index.html'), '<html><head></head></html>');
 await fs.writeFile(path.join(webDir, 'manifest.webmanifest'), JSON.stringify({ name: 'Bridge', icons: [] }));
 const configPath = path.join(temp, 'CoCreate.config.js');
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.bridge', apps: {
  id: 'app.cocreate.bridge', name: 'Bridge', version: '1.0.0', scope: './web'
 } }) + ';\n');
 const missingBundle = path.join(temp, 'dist/native/CoCreate-apps.native.min.js');
 await assert.rejects(prepareApp({ configPath, repoRoot: temp }), error => {
  assert(error.message.includes(missingBundle));
  assert.match(error.message, /npm run build:native/);
  return true;
 });

 const explicitBundle = path.join(temp, 'explicit-native.js'); const bytes = Buffer.from('compiled native bridge fixture');
 await fs.writeFile(explicitBundle, bytes);
 const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath: explicitBundle });
 assert.deepEqual(await fs.readFile(path.join(prepared.output, '_cocreate/apps.js')), bytes);
 await assert.rejects(fs.access(missingBundle), { code: 'ENOENT' });
});
test('app preparation normalizes shared metadata and validates configured artwork paths', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-metadata-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'app', 'images'), { recursive: true });
 await fs.writeFile(path.join(temp, 'app/index.html'), '<html><head></head></html>');
 await fs.writeFile(path.join(temp, 'app/manifest.webmanifest'), JSON.stringify({ name: 'Metadata', icons: [] }));
 await fs.writeFile(path.join(temp, 'app/images/icon.png'), 'image fixture');
 await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { id: 'app.cocreate.metadata', name: 'Metadata', version: '1.0.0', description: '  Shared fixture  ', publisher: 'CN=Example Publisher', publisherDisplayName: 'Example', icon: 'images/icon.png', scope: './app' };
 const configPath = path.join(temp, 'CoCreate.config.js');
 const saveConfig = async () => fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.metadata', apps: config }) + ';\n');
 await saveConfig(); Config.clear();
 const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.equal(prepared.manifest.description, 'Shared fixture');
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
 assert.match(build, /COCREATE_WINDOWS_BUILD_DIR/);
	assert.match(build, /--distribution windows/);
 assert.match(build, /scripts\/stage-template\.mjs/);
 assert.match(build, /prepare-artwork\.mjs/);
 assert.match(build, /prepare-package\.ps1/);
	assert.match(build, /scripts\/config-path\.mjs/);
	assert.match(build, /--app-root --config \$configPath/);
	assert.doesNotMatch(build, /node --input-type=module -e/);
	const appRootResolution = build.slice(build.indexOf('$appRootOutput = & node'), build.indexOf('$buildRoot = $env:COCREATE_WINDOWS_BUILD_DIR'));
	assert.ok(appRootResolution.indexOf('$LASTEXITCODE -ne 0') < appRootResolution.indexOf('$appRoot = $appRoot.Trim()'));
	assert.match(appRootResolution, /Application path resolution returned no path/);
 assert.match(build, /packageMetadata\.fileName/);
 assert.match(build, /& winapp run \$project\.FullName -c \$Configuration --arch \$Architecture/);
 assert.match(build, /& winapp pack \$project\.FullName -c \$Configuration --arch \$Architecture --no-sign --output \$outputPath/);
 assert.match(build, /Windows \$Action failed/);
 assert.doesNotMatch(build, /build:native/);
 assert.match(build, /--no-sign/);
 assert.match(prepare, /Identity\.Name = \$PackageIdentityName/);
 assert.match(prepare, /Identity\.Version = \$PackageVersion/);
 assert.match(prepare, /X500DistinguishedName/);
 assert.match(prepare, /match the signing certificate/);
});
test('shared template staging applies Windows exclusions and preserves build caches', async t => {
	const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-windows-template-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
	const template = path.join(temp, 'package/src/native/windows'); const workspace = path.join(temp, 'app/build/test/windows/x64/Release');
	await fs.mkdir(path.join(template, 'bin/Release'), { recursive: true });
	await fs.mkdir(path.join(template, 'obj/Release'), { recursive: true });
	await fs.mkdir(path.join(template, '.vs/settings'), { recursive: true });
	await fs.mkdir(path.join(template, 'Assets'), { recursive: true });
	await fs.writeFile(path.join(template, 'App.csproj'), '<Project/>');
	await fs.writeFile(path.join(template, 'App.xaml.cs'), 'template');
	await fs.writeFile(path.join(template, 'bin/Release/package-cache'), 'must not stage');
	await fs.writeFile(path.join(template, 'obj/Release/package-cache'), 'must not stage');
	await fs.writeFile(path.join(template, '.vs/settings/package-cache'), 'must not stage');
	await fs.writeFile(path.join(template, 'Assets/base.png'), 'source artwork');
	await stageTemplate(template, workspace, { excludeDirectories: ['.vs'] });
	await fs.mkdir(path.join(workspace, 'bin/Release'), { recursive: true });
	await fs.mkdir(path.join(workspace, 'obj/Release'), { recursive: true });
	await fs.writeFile(path.join(workspace, 'bin/Release/app-cache'), 'preserve');
	await fs.writeFile(path.join(workspace, 'obj/Release/app-cache'), 'preserve');
	await fs.writeFile(path.join(workspace, 'App.xaml.cs'), 'obsolete');
	await fs.rm(path.join(template, 'App.xaml.cs'));
	await fs.writeFile(path.join(template, 'App.csproj'), '<Project Updated="true"/>');
	await stageTemplate(template, workspace, { excludeDirectories: ['.vs'] });
	assert.equal(await fs.readFile(path.join(workspace, 'App.csproj'), 'utf8'), '<Project Updated="true"/>');
	await assert.rejects(fs.access(path.join(workspace, 'App.xaml.cs')));
	assert.equal(await fs.readFile(path.join(workspace, 'Assets/base.png'), 'utf8'), 'source artwork');
	assert.equal(await fs.readFile(path.join(workspace, 'bin/Release/app-cache'), 'utf8'), 'preserve');
	assert.equal(await fs.readFile(path.join(workspace, 'obj/Release/app-cache'), 'utf8'), 'preserve');
	for (const excluded of ['bin/Release/package-cache', 'obj/Release/package-cache', '.vs']) await assert.rejects(fs.access(path.join(workspace, excluded)));
});
test('Android build forwards prepared assets and isolated generated artwork to Gradle', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps android build ')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const repo = path.join(temp, 'repository with spaces');
 const bin = path.join(temp, 'tools with spaces');
 const javaHome = path.join(temp, 'jdk 17');
 const application = path.join(temp, 'external app with spaces');
 const prepared = path.join(application, 'build/app.cocreate.test/web');
 const preparedRelative = path.join(repo, 'relative prepared assets');
 const android = path.join(repo, 'src/native/android');
 const scriptDir = path.join(repo, 'scripts/android');
 const configPath = path.join(application, 'CoCreate.config.js');
 await fs.mkdir(bin, { recursive: true }); await fs.mkdir(path.join(javaHome, 'bin'), { recursive: true });
	await fs.mkdir(path.dirname(configPath), { recursive: true }); await fs.writeFile(configPath, 'module.exports = { host: "android.example.test", apps: { id: "app.cocreate.test", output: "./releases" } };\n');
 await fs.mkdir(prepared, { recursive: true }); await fs.writeFile(path.join(prepared, 'app.json'), JSON.stringify({ appId: 'app.cocreate.test', version: '1.0.0' }));
 await fs.mkdir(preparedRelative, { recursive: true }); await fs.writeFile(path.join(preparedRelative, 'app.json'), JSON.stringify({ appId: 'app.cocreate.test', version: '1.0.0' }));
 await fs.mkdir(android, { recursive: true }); await fs.mkdir(scriptDir, { recursive: true });
 await fs.symlink(path.join(root, 'node_modules'), path.join(repo, 'node_modules'), 'dir');
 await fs.copyFile(path.join(root, 'scripts/android/build.sh'), path.join(scriptDir, 'build.sh'));
 await fs.copyFile(path.join(root, 'scripts/android/env.sh'), path.join(scriptDir, 'env.sh'));
 await fs.copyFile(path.join(root, 'scripts/stage-template.mjs'), path.join(repo, 'scripts/stage-template.mjs'));
 await fs.copyFile(path.join(root, 'scripts/android/prepare-launcher-artwork.mjs'), path.join(scriptDir, 'prepare-launcher-artwork.mjs'));
 await fs.mkdir(path.join(android, 'gradle/wrapper'), { recursive: true });
 await fs.mkdir(path.join(android, 'app/src/main/java/com/example'), { recursive: true });
 await fs.writeFile(path.join(android, 'settings.gradle'), 'rootProject.name = "Fixture"\n');
 await fs.writeFile(path.join(android, 'build.gradle'), 'plugins {}\n');
 await fs.writeFile(path.join(android, 'gradle/wrapper/gradle-wrapper.properties'), 'distributionUrl=fixture\n');
 await fs.writeFile(path.join(android, 'gradle/wrapper/gradle-wrapper.jar'), 'fixture wrapper');
 await fs.writeFile(path.join(android, 'app/build.gradle'), 'plugins {}\n');
 await fs.writeFile(path.join(android, 'app/src/main/AndroidManifest.xml'), '<manifest/>');
 await fs.writeFile(path.join(android, 'app/src/main/java/com/example/Main.java'), 'class Main {}\n');
 await fs.writeFile(path.join(android, 'app/src/main/java/com/example/Obsolete.java'), 'class Obsolete {}\n');
 await fs.mkdir(path.join(android, '.gradle/cache'), { recursive: true }); await fs.writeFile(path.join(android, '.gradle/cache/package-only'), 'must not stage');
 await fs.mkdir(path.join(android, 'app/build'), { recursive: true }); await fs.writeFile(path.join(android, 'app/build/package-only'), 'must not stage');
 const argsLog = path.join(temp, 'gradle args.log'); const npmLog = path.join(temp, 'npm calls.log');
 const artworkLog = path.join(temp, 'artwork paths.log'); const artworkUsedLog = path.join(temp, 'gradle artwork paths.log');
 await fs.writeFile(npmLog, '');
 const writeTool = async (name, body, destination = bin) => {
  const file = path.join(destination, name); await fs.writeFile(file, `#!/bin/sh\n${body}\n`); await fs.chmod(file, 0o755);
 };
 await writeTool('npm', 'printf "%s\\n" "$*" >> "$NPM_LOG"');
	await writeTool('node', 'if [ "$1" = "$PREPARE_ARTWORK_SCRIPT" ]; then printf "%s\\n" "$3" >> "$ARTWORK_LOG"; mkdir -p -- "$3"; printf artwork > "$3/generated-resource.xml"; else exec "$REAL_NODE" "$@"; fi');
 await writeTool('java', 'exit 0', path.join(javaHome, 'bin'));
 await writeTool('javac', 'echo "javac 17.0.10"', path.join(javaHome, 'bin'));
	await fs.writeFile(path.join(android, 'gradlew'), '#!/bin/sh\nset -eu\nartwork=\nfor arg in "$@"; do case "$arg" in -PappsArtwork=*) artwork="${arg#-PappsArtwork=}" ;; esac; done\ntest -n "$artwork"\ntest -f "$artwork/generated-resource.xml"\nprintf "%s\\n" "$artwork" >> "$ARTWORK_USED_LOG"\nprintf "%s\\0" "$@" > "$GRADLE_ARGS"\nif [ "${GRADLE_FAIL:-0}" = 1 ]; then exit 1; fi\ncase "$*" in *assembleDebug*) mkdir -p app/build/outputs/apk/debug; printf apk > app/build/outputs/apk/debug/app-debug.apk ;; *bundleRelease*) mkdir -p app/build/outputs/bundle/release; printf aab > app/build/outputs/bundle/release/app-release.aab ;; esac\n');
 await fs.chmod(path.join(android, 'gradlew'), 0o755);
	const defaultBuild = path.join(application, 'build/app.cocreate.test/android');
	const defaultDistribution = path.join(application, 'releases/android');
	const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, JAVA_HOME: javaHome, ANDROID_SDK_ROOT: path.join(temp, 'Android SDK with spaces'), COCREATE_APPS_ASSETS: prepared, COCREATE_ANDROID_BUILD_DIR: defaultBuild, COCREATE_APPS_ANDROID_DIST_DIRECTORY: defaultDistribution, COCREATE_ANDROID_DIST_DIR: path.join(temp, 'legacy output ignored'), REPO_ROOT: repo, REAL_NODE: process.execPath, PREPARE_ARTWORK_SCRIPT: path.join(scriptDir, 'prepare-launcher-artwork.mjs'), GRADLE_ARGS: argsLog, NPM_LOG: npmLog, ARTWORK_LOG: artworkLog, ARTWORK_USED_LOG: artworkUsedLog };
	const run = (variant, extra = {}) => spawnSync('/bin/bash', [path.join(scriptDir, 'build.sh'), variant], { cwd: temp, env: { ...env, ...extra }, encoding: 'utf8' });
 let result = run('debug');
 assert.equal(result.status, 0, result.stderr);
 let args = (await fs.readFile(argsLog)).toString().split('\0').filter(Boolean);
 assert.deepEqual(args.slice(0, 2), ['--no-daemon', `-PappsAssets=${prepared}`]);
 assert.match(args[2], /^-PappsArtwork=/);
 assert.equal(args[3], ':app:assembleDebug');
 const debugArtwork = args[2].slice('-PappsArtwork='.length);
	const workspace = defaultBuild;
	assert.equal(path.dirname(debugArtwork), path.join(workspace, 'app/build/generated'));
	assert.equal(await fs.readFile(path.join(workspace, 'settings.gradle'), 'utf8'), 'rootProject.name = "Fixture"\n');
	assert.equal((await fs.stat(path.join(workspace, 'gradlew'))).mode & 0o111, 0o111);
	assert.equal(await fs.readFile(path.join(workspace, 'gradle/wrapper/gradle-wrapper.jar'), 'utf8'), 'fixture wrapper');
	assert.equal(await fs.readFile(path.join(workspace, 'app/src/main/java/com/example/Main.java'), 'utf8'), 'class Main {}\n');
	await assert.rejects(fs.access(path.join(workspace, '.gradle/cache/package-only')));
	await assert.rejects(fs.access(path.join(workspace, 'app/build/package-only')));
	assert.equal(await fs.readFile(path.join(application, 'releases/android/app-debug.apk'), 'utf8'), 'apk');
	await fs.mkdir(path.join(workspace, '.gradle/cache'), { recursive: true }); await fs.writeFile(path.join(workspace, '.gradle/cache/app-owned'), 'keep');
	await fs.writeFile(path.join(workspace, 'app/src/main/java/com/example/Obsolete.java'), 'stale');
	await fs.rm(path.join(android, 'app/src/main/java/com/example/Obsolete.java'));
	await fs.writeFile(path.join(android, 'app/src/main/java/com/example/Main.java'), 'class Main { /* current */ }\n');
 assert.match(path.basename(debugArtwork), /^native-artwork\./);
 await assert.rejects(fs.stat(debugArtwork), { code: 'ENOENT' });
	result = run('release', { COCREATE_APPS_ASSETS: preparedRelative });
 assert.equal(result.status, 0, result.stderr);
 args = (await fs.readFile(argsLog)).toString().split('\0').filter(Boolean);
	assert.deepEqual(args.slice(0, 2), ['--no-daemon', `-PappsAssets=${preparedRelative}`]);
 assert.match(args[2], /^-PappsArtwork=/);
 assert.equal(args[3], ':app:bundleRelease');
 const releaseArtwork = args[2].slice('-PappsArtwork='.length);
 assert.notEqual(releaseArtwork, debugArtwork);
	assert.equal(path.dirname(releaseArtwork), path.join(workspace, 'app/build/generated'));
	assert.equal(await fs.readFile(path.join(workspace, 'app/src/main/java/com/example/Main.java'), 'utf8'), 'class Main { /* current */ }\n');
	await assert.rejects(fs.access(path.join(workspace, 'app/src/main/java/com/example/Obsolete.java')));
	assert.equal(await fs.readFile(path.join(workspace, '.gradle/cache/app-owned'), 'utf8'), 'keep');
	assert.equal(await fs.readFile(path.join(application, 'releases/android/app-release.aab'), 'utf8'), 'aab');
 assert.match(path.basename(releaseArtwork), /^native-artwork\./);
 await assert.rejects(fs.stat(releaseArtwork), { code: 'ENOENT' });
 assert.deepEqual((await fs.readFile(artworkLog, 'utf8')).trim().split('\n'), (await fs.readFile(artworkUsedLog, 'utf8')).trim().split('\n'));
 assert.equal((await fs.readFile(npmLog, 'utf8')).trim(), '', 'ordinary Android packaging must not compile the native bridge');
	result = run('debug', { COCREATE_APPS_ASSETS: prepared, GRADLE_FAIL: '1' });
 assert.notEqual(result.status, 0);
 args = (await fs.readFile(argsLog)).toString().split('\0').filter(Boolean);
 const failedArtwork = args[2].slice('-PappsArtwork='.length);
 assert.notEqual(failedArtwork, debugArtwork);
 await assert.rejects(fs.stat(failedArtwork), { code: 'ENOENT' });
 assert.equal((await fs.readFile(artworkLog, 'utf8')).trim().split('\n').length, 3);
 assert.deepEqual((await fs.readFile(artworkLog, 'utf8')).trim().split('\n'), (await fs.readFile(artworkUsedLog, 'utf8')).trim().split('\n'));
	const overrideBuild = path.join(temp, 'custom Android workspace'); const overrideDist = path.join(temp, 'custom Android output');
	result = run('debug', { COCREATE_APPS_ASSETS: prepared, COCREATE_ANDROID_BUILD_DIR: overrideBuild, COCREATE_APPS_ANDROID_DIST_DIRECTORY: overrideDist });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(await fs.readFile(path.join(overrideDist, 'app-debug.apk'), 'utf8'), 'apk');
	assert.equal(await fs.readFile(path.join(overrideBuild, 'app/src/main/java/com/example/Main.java'), 'utf8'), 'class Main { /* current */ }\n');
	assert.equal((await fs.readFile(npmLog, 'utf8')).trim(), '', 'ordinary Android packaging must not compile the native bridge');
 result = run('debug', { COCREATE_APPS_ASSETS: path.join(repo, 'missing assets') });
 assert.notEqual(result.status, 0);
 assert.match(result.stderr, /Prepared Android app assets are missing or invalid/);
});

test('Android build resolution normalizes once, prepares with the shared definition, and uses apps.output', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-normalized-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	await fs.mkdir(path.join(appRoot, 'src/admin'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/admin/index.html'), '<html><head></head><body>Android app</body></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Android Fixture', start_url: 'admin/index.html', icons: [] }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '2.3.4' }));
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), 'module.exports = { host: "android.example.test", apps: { android: {} } };\n');
	const originalPrompt = Config.prompt;
	let promptCalls = 0;
	Config.prompt = async (...args) => { promptCalls++; return originalPrompt(...args); };
	try {
		const context = await resolveAndroidBuild({ cwd: appRoot, root, env: { ...process.env, COCREATE_ANDROID_DIST_DIR: path.join(appRoot, 'legacy output') } });
		assert.equal(promptCalls, 1);
		assert.equal(context.application.host, 'android.example.test');
		assert.equal(context.application.id, 'android.example.test.app');
		assert.equal(context.application.start.url, 'admin/index.html');
		assert.equal(context.preparedPath, path.join(appRoot, 'build/android.example.test.app/web'));
		assert.equal(context.buildDirectory, path.join(appRoot, 'build/android.example.test.app/android'));
		assert.equal(context.distributionDirectory, path.join(appRoot, 'apps/android'));
		const prepared = JSON.parse(await fs.readFile(path.join(context.preparedPath, 'app.json'), 'utf8'));
		assert.equal(prepared.appId, context.application.id);
		assert.equal(prepared.version, '2.3.4');
		assert.equal(prepared.entry, 'admin/index.html');
		await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), 'module.exports = { host: "android.example.test", apps: { id: "android-bad.example", android: {} } };\n');
		await assert.rejects(resolveAndroidBuild({ cwd: appRoot, root, env: {} }), /valid dot-separated Android package name/);
	} finally { Config.prompt = originalPrompt; }
});

test('Android build CLI resolves branch configuration from the selected project when called through the platform dispatcher', async t => {
	const appRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-cli-context-'));
	t.after(() => fs.rm(appRoot, { recursive: true, force: true }));
	await fs.mkdir(path.join(appRoot, 'src/admin'), { recursive: true });
	await fs.writeFile(path.join(appRoot, 'src/admin/index.html'), '<html><head></head><body>Android app</body></html>');
	await fs.writeFile(path.join(appRoot, 'src/manifest.webmanifest'), JSON.stringify({ name: 'Android Fixture', start_url: 'admin/index.html', icons: [] }));
	await fs.writeFile(path.join(appRoot, 'package.json'), JSON.stringify({ version: '2.3.4' }));
	await fs.writeFile(path.join(appRoot, 'CoCreate.config.js'), 'module.exports = { host: { $branch: { dev: "dev.android.example.test", main: "android.example.test" } }, apps: { android: {} } };\n');
	assert.equal(spawnSync('git', ['init', '-b', 'dev', appRoot], { encoding: 'utf8' }).status, 0);
	const prepared = path.join(appRoot, 'prepared');
	await fs.mkdir(prepared);
	await fs.writeFile(path.join(prepared, 'app.json'), JSON.stringify({ appId: 'dev.android.example.test.app', version: '2.3.4' }));
	const fakeBin = path.join(appRoot, 'bin');
	await fs.mkdir(fakeBin);
	const bashLog = path.join(appRoot, 'bash-context.json');
	await fs.writeFile(path.join(fakeBin, 'bash'), `#!/usr/bin/env node\nconst fs = require('node:fs'); fs.writeFileSync(process.env.ANDROID_BASH_CONTEXT, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2), assets: process.env.COCREATE_APPS_ASSETS, workspace: process.env.COCREATE_ANDROID_BUILD_DIR, distribution: process.env.COCREATE_APPS_ANDROID_DIST_DIRECTORY }));\n`);
	await fs.chmod(path.join(fakeBin, 'bash'), 0o755);
	const result = spawnSync(process.execPath, [path.join(root, 'scripts/android/build.mjs'), 'debug'], {
		cwd: root,
		env: { ...process.env, INIT_CWD: root, COCREATE_APPS_CONFIG: path.join(appRoot, 'CoCreate.config.js'), COCREATE_APPS_ASSETS: prepared, ANDROID_BASH_CONTEXT: bashLog, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` },
		encoding: 'utf8'
	});
	assert.equal(result.status, 0, result.stderr);
	const context = JSON.parse(await fs.readFile(bashLog, 'utf8'));
	assert.equal(context.cwd, appRoot);
	assert.equal(context.assets, prepared);
	assert.equal(context.workspace, path.join(appRoot, 'build/dev.android.example.test.app/android'));
	assert.equal(context.distribution, path.join(appRoot, 'apps/android'));
	assert.deepEqual(context.args, [path.join(root, 'scripts/android/build.sh'), 'debug']);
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
test('Android build reports a non-executable wrapper prerequisite without needing a toolchain', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-wrapper-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const repo = path.join(temp, 'repository'); const scriptDir = path.join(repo, 'scripts/android');
 const android = path.join(repo, 'src/native/android');
 await fs.mkdir(scriptDir, { recursive: true }); await fs.mkdir(android, { recursive: true });
 await fs.copyFile(path.join(root, 'scripts/android/build.sh'), path.join(scriptDir, 'build.sh'));
 const wrapper = path.join(android, 'gradlew'); await fs.writeFile(wrapper, '#!/bin/sh\nexit 0\n'); await fs.chmod(wrapper, 0o644);
 const result = spawnSync('bash', [path.join(scriptDir, 'build.sh'), 'debug'], { cwd: temp, encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.match(result.stderr, /host project template is not available: expected executable/);
});
test('Android launcher preparation reports missing required foreground artwork', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-android-artwork-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const web = path.join(temp, 'web');
 await fs.mkdir(web, { recursive: true });
 await fs.writeFile(path.join(web, 'app.json'), JSON.stringify({ webManifest: 'manifest.webmanifest' }));
 await fs.writeFile(path.join(web, 'manifest.webmanifest'), JSON.stringify({ background_color: '#fff' }));
 await assert.rejects(prepareAndroidLauncherArtwork(web, path.join(temp, 'resources')),
  /Required manifest resource \/assets\/images\/icons\/432x432-foreground\.png must provide image\/png with 432x432: file does not exist/);
});
test('iOS remote build validates staged inputs without checking Git metadata', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-remote-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const remoteApp = path.join(temp, 'applications/com.example.test'); const operation = path.join(remoteApp, '.cocreate/ios-operations/run-1');
 const assets = path.join(operation, 'assets'); await fs.mkdir(assets, { recursive: true });
 await fs.writeFile(path.join(assets, 'app.json'), JSON.stringify({ appId: 'com.example.test' }));
 const result = spawnSync('bash', ['scripts/ios/build-remote.sh', temp, remoteApp, operation, 'archive', 'CoCreateApps', '', '', '', assets,
  '1', 'Release', '', '', '', '', '3.0.2', 'digest'], { cwd: root, encoding: 'utf8' });
 assert.notEqual(result.status, 0); assert.match(result.stderr, /Transferred iOS toolchain is incomplete/);
 await assert.rejects(fs.stat(operation));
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
 const firstConfig = path.join(firstRoot, 'CoCreate.config.js'); const secondConfig = path.join(secondRoot, 'CoCreate.config.js');
 await fs.writeFile(firstConfig, 'module.exports = {};\n'); await fs.writeFile(secondConfig, 'module.exports = {};\n');
 const outputRoot = path.join(temp, 'metadata');
 const previousConfig = process.env.COCREATE_APPS_CONFIG;
 process.env.COCREATE_APPS_CONFIG = firstConfig;
 const firstOutput = await writeIOSBuildSettings(path.join(firstRoot, 'app.json'), { outputRoot });
 process.env.COCREATE_APPS_CONFIG = secondConfig;
 const secondOutput = await writeIOSBuildSettings(path.join(secondRoot, 'app.json'), { outputRoot });
 if (previousConfig === undefined) delete process.env.COCREATE_APPS_CONFIG; else process.env.COCREATE_APPS_CONFIG = previousConfig;
 assert.notEqual(firstOutput, secondOutput);
 assert.deepEqual(JSON.parse(await fs.readFile(firstOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: first.appId, APP_DISPLAY_NAME: first.name,
  MARKETING_VERSION: first.version, CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: '', COCREATE_APPS_ASSETS: firstRoot,
  COCREATE_IOS_BUILD_ROOT: path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator'),
  COCREATE_IOS_ASSET_CATALOG: path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets'),
  COCREATE_IOS_DERIVED_DATA: path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'DerivedData'),
  COCREATE_IOS_ARCHIVE_PATH: path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'archive', `${first.appId}-${first.version}-1.xcarchive`),
  COCREATE_IOS_EXPORT_PATH: path.join(firstRoot, 'dist/ios', first.appId, first.version, 'build-1')
 });
 assert.deepEqual(JSON.parse(await fs.readFile(secondOutput, 'utf8')), {
  PRODUCT_BUNDLE_IDENTIFIER: second.appId, APP_DISPLAY_NAME: second.name,
  MARKETING_VERSION: second.version, CURRENT_PROJECT_VERSION: '1', CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: '', COCREATE_APPS_ASSETS: secondRoot,
  COCREATE_IOS_BUILD_ROOT: path.join(secondRoot, 'build', second.appId, 'ios', second.version, 'build-1', 'Debug', 'simulator'),
  COCREATE_IOS_ASSET_CATALOG: path.join(secondRoot, 'build', second.appId, 'ios', second.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets'),
  COCREATE_IOS_DERIVED_DATA: path.join(secondRoot, 'build', second.appId, 'ios', second.version, 'build-1', 'Debug', 'simulator', 'DerivedData'),
  COCREATE_IOS_ARCHIVE_PATH: path.join(secondRoot, 'build', second.appId, 'ios', second.version, 'build-1', 'Debug', 'simulator', 'archive', `${second.appId}-${second.version}-1.xcarchive`),
  COCREATE_IOS_EXPORT_PATH: path.join(secondRoot, 'dist/ios', second.appId, second.version, 'build-1')
 });
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(firstRoot, 'app.json'), 'utf8')), first);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(secondRoot, 'app.json'), 'utf8')), second);
 assert.equal(await fs.readFile(path.join(firstRoot, 'images/icon.png'), 'utf8'), '\u0001\u0002\u0003');
 const encoded = spawnSync(process.execPath, [path.join(root, 'scripts/ios/build-metadata.mjs'), '--xcodebuild', firstOutput]);
 assert.equal(encoded.status, 0, encoded.stderr.toString());
 assert.deepEqual(encoded.stdout.toString().split('\0').filter(Boolean), [
  `PRODUCT_BUNDLE_IDENTIFIER=${first.appId}`, `APP_DISPLAY_NAME=${first.name}`,
  `MARKETING_VERSION=${first.version}`, 'CURRENT_PROJECT_VERSION=1', 'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO', 'CODE_SIGN_IDENTITY=', `COCREATE_APPS_ASSETS=${firstRoot}`,
  `COCREATE_IOS_BUILD_ROOT=${path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator')}`,
  `COCREATE_IOS_ASSET_CATALOG=${path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'Assets.xcassets')}`,
  `COCREATE_IOS_DERIVED_DATA=${path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'DerivedData')}`,
  `COCREATE_IOS_ARCHIVE_PATH=${path.join(firstRoot, 'build', first.appId, 'ios', first.version, 'build-1', 'Debug', 'simulator', 'archive', `${first.appId}-${first.version}-1.xcarchive`)}`,
  `COCREATE_IOS_EXPORT_PATH=${path.join(firstRoot, 'dist/ios', first.appId, first.version, 'build-1')}`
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
 const archiveStage = path.join(build, 'archive-operations/run-a/app.xcarchive'); const exportStage = path.join(build, 'export-operations/run-b');
 for (const directory of [derived, archive, exported, archiveStage, exportStage, path.dirname(unrelated)]) await fs.mkdir(directory, { recursive: true });
 await fs.writeFile(unrelated, 'keep'); await fs.writeFile(path.join(derived, 'stale'), 'stale'); await fs.writeFile(path.join(archive, 'stale'), 'stale');
 await fs.writeFile(path.join(archiveStage, 'stale'), 'stale'); await fs.writeFile(path.join(exportStage, 'stale'), 'stale');
 const reset = (action, archiveOverride = '', exportOverride = '') => spawnSync('bash', [path.join(root, 'scripts/ios/reset-build-outputs.sh'), action, derived, archive, archiveOverride, exported, exportOverride, archiveStage, exportStage], { encoding: 'utf8' });
 let result = reset('archive'); assert.equal(result.status, 0, result.stderr);
 for (const directory of [derived, archive, archiveStage]) await assert.rejects(fs.stat(directory));
 assert.equal(await fs.readFile(path.join(exportStage, 'stale'), 'utf8'), 'stale');
 assert.equal(await fs.readFile(unrelated, 'utf8'), 'keep');
 await fs.mkdir(archive, { recursive: true }); await fs.writeFile(path.join(archive, 'custom'), 'keep override');
 await fs.mkdir(exported, { recursive: true }); await fs.writeFile(path.join(exported, 'custom'), 'keep export override');
 result = reset('archive', archive, exported); assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(path.join(archive, 'custom'), 'utf8'), 'keep override');
 assert.equal(await fs.readFile(path.join(exported, 'custom'), 'utf8'), 'keep export override');
 result = reset('export'); assert.equal(result.status, 0, result.stderr);
 assert.equal(await fs.readFile(path.join(exported, 'custom'), 'utf8'), 'keep export override');
 await assert.rejects(fs.stat(exportStage));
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
test('iOS local build maps simulator, device, archive, configuration, and signing settings to mocked xcodebuild', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-xcode-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const bin = path.join(temp, 'bin'); const assets = path.join(temp, 'prepared web'); const source = path.join(temp, 'source web'); const appRoot = path.join(temp, 'consumer app'); const configPath = path.join(appRoot, 'CoCreate.config.js'); const capture = path.join(temp, 'xcode-args');
 const appId = `com.example.command${randomUUID().replaceAll('-', '')}`;
 await fs.mkdir(bin); await fs.mkdir(assets); await fs.mkdir(source); await fs.mkdir(appRoot, { recursive: true });
	await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.command.fixture', apps: { appId, id: appId, name: 'Command Fixture', version: '1.2.3', scope: '../source web' } }) + ';\n');
	await fs.writeFile(path.join(source, 'index.html'), '<html><head></head><body></body></html>');
	await fs.writeFile(path.join(source, 'manifest.webmanifest'), JSON.stringify({ name: 'Command Fixture', start_url: './index.html', icons: [] }));
 await fs.writeFile(path.join(assets, 'app.json'), JSON.stringify({ appId, name: 'Command Fixture', version: '1.2.3', entry: 'index.html', icon: 'assets/images/icons/1024x1024.png' }));
 await fs.writeFile(path.join(assets, 'index.html'), '<html><head></head><body></body></html>');
 const icon = Buffer.alloc(33); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(icon);
 icon.writeUInt32BE(13, 8); icon.write('IHDR', 12, 'ascii'); icon.writeUInt32BE(1024, 16); icon.writeUInt32BE(1024, 20);
 await fs.mkdir(path.join(assets, 'assets/images/icons'), { recursive: true });
 await fs.writeFile(path.join(assets, 'assets/images/icons/1024x1024.png'), icon);
 await fs.mkdir(path.join(source, 'assets/images/icons'), { recursive: true });
 await fs.writeFile(path.join(source, 'assets/images/icons/1024x1024.png'), icon);
 const executable = async (name, source) => { const file = path.join(bin, name); await fs.writeFile(file, `#!/bin/sh\n${source}\n`); await fs.chmod(file, 0o755); };
 await executable('uname', 'echo Darwin'); await executable('swift', 'exit 0');
 await executable('xcodebuild', `printf "%s\\0" "$@" > "$IOS_TEST_XCODE_CAPTURE"
derived=""; configuration=""; sdk=""; archive=""; export_path=""; export_mode=0
while [ "$#" -gt 0 ]; do
 case "$1" in
  -exportArchive) export_mode=1; shift ;;
  -derivedDataPath) derived="$2"; shift 2 ;;
  -configuration) configuration="$2"; shift 2 ;;
  -sdk) sdk="$2"; shift 2 ;;
  -archivePath) archive="$2"; shift 2 ;;
  -exportPath) export_path="$2"; shift 2 ;;
  *) shift ;;
 esac
done
if [ "$export_mode" = 1 ]; then mkdir -p "$export_path"; if [ "$IOS_TEST_NO_IPA" != 1 ]; then printf 'ipa' > "$export_path/Fixture Product.ipa"; fi; if [ "$IOS_TEST_AMBIGUOUS_IPA" = 1 ]; then printf 'ipa' > "$export_path/Second Product.ipa"; fi
elif [ -n "$archive" ]; then mkdir -p "$archive"; printf 'fixture' > "$archive/Info.plist"
else products="$derived/Build/Products/$configuration-$sdk/CoCreateApps.app"; mkdir -p "$products"; printf 'app' > "$products/Info.plist"; fi`);
 const cases = [
  { action: 'simulator', configuration: 'Debug', sdk: 'iphonesimulator', destination: 'simulator', signing: 'CODE_SIGNING_ALLOWED=NO', command: 'build', prepare: true },
  { action: 'simulator', configuration: 'Release', sdk: 'iphonesimulator', destination: 'simulator', signing: 'CODE_SIGNING_ALLOWED=NO', command: 'build' },
  { action: 'device', configuration: 'Debug', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Automatic', command: 'build' },
  { action: 'device', configuration: 'Release', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Manual', command: 'build', manual: true },
  { action: 'archive', configuration: 'Release', sdk: 'iphoneos', destination: 'iOS', signing: 'CODE_SIGN_STYLE=Automatic', command: 'archive' }
 ];
 for (const item of cases) {
  const result = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), item.action, item.configuration], {
   cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath,
    ...(item.prepare ? {} : { COCREATE_APPS_ASSETS: assets }), COCREATE_IOS_BUILD_NUMBER: '76', COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ',
    COCREATE_IOS_CODE_SIGN_STYLE: item.manual ? 'Manual' : 'Automatic',
    COCREATE_IOS_CODE_SIGN_IDENTITY: item.manual ? 'Apple Development: Fixture' : '',
    COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER: item.manual ? 'Fixture Profile' : '' }
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const args = (await fs.readFile(capture, 'utf8')).split('\0').filter(Boolean);
  assert(args.includes('-sdk')); assert.equal(args[args.indexOf('-sdk') + 1], item.sdk);
  assert(args.includes('-configuration')); assert.equal(args[args.indexOf('-configuration') + 1], item.configuration);
  const buildRoot = path.join(appRoot, 'build', appId, 'ios', '1.2.3/build-76', item.configuration, item.destination === 'simulator' ? 'simulator' : 'device');
  assert(args.includes(item.command)); assert(args.includes(`COCREATE_IOS_BUILD_ROOT=${buildRoot}`));
  assert(args.includes(`COCREATE_IOS_DERIVED_DATA=${path.join(buildRoot, 'DerivedData')}`));
  assert(args.includes(`COCREATE_IOS_ASSET_CATALOG=${path.join(buildRoot, 'Assets.xcassets')}`));
  assert(args.includes('-project')); assert.equal(args[args.indexOf('-project') + 1], path.join(buildRoot, 'project/CoCreateApps.xcodeproj'));
  assert.equal(await fs.readFile(path.join(buildRoot, 'project/../../../scripts/ios/copy-assets.sh'), 'utf8'), await fs.readFile(path.join(root, 'scripts/ios/copy-assets.sh'), 'utf8'));
  assert.equal(await fs.readFile(path.join(buildRoot, 'project/App/NativeEvaluate.swift'), 'utf8'), await fs.readFile(path.join(root, 'src/native/ios/App/NativeEvaluate.swift'), 'utf8'));
  if (item.prepare) {
   const prepared = path.join(appRoot, 'build', appId, 'web');
   const manifest = JSON.parse(await fs.readFile(path.join(prepared, 'app.json'), 'utf8'));
   assert.equal(manifest.appId, appId); assert.equal(manifest.entry, 'index.html');
   assert.equal(await fs.readFile(path.join(prepared, '_cocreate/apps.js'), 'utf8'), await fs.readFile(path.join(root, 'dist/native/CoCreate-apps.native.min.js'), 'utf8'));
   await assert.rejects(fs.stat(path.join(root, 'build', appId)), { code: 'ENOENT' });
  }
  assert(args.includes(item.signing));
  if (item.destination === 'simulator') assert(!args.some(arg => arg.startsWith('DEVELOPMENT_TEAM=')));
  else assert(args.includes('DEVELOPMENT_TEAM=ABCDEFGHIJ'));
 }
 const archiveOutput = path.join(appRoot, 'build', appId, 'ios/1.2.3/build-76/Release/device/archive', `${appId}-1.2.3-76.xcarchive`);
 assert.equal(await fs.readFile(path.join(archiveOutput, 'Info.plist'), 'utf8'), 'fixture');
 assert.equal(JSON.parse(await fs.readFile(path.join(appRoot, 'build', appId, 'web/app.json'), 'utf8')).appId, appId);
 const customWorkspace = path.join(temp, 'custom ios workspace'); const customDistribution = path.join(temp, 'custom ios distribution');
 const overridden = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'simulator', 'Debug'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath,
  COCREATE_APPS_ASSETS: assets, COCREATE_IOS_BUILD_NUMBER: '76', COCREATE_IOS_BUILD_DIR: customWorkspace, COCREATE_IOS_DIST_DIR: customDistribution
 } });
 assert.equal(overridden.status, 0, overridden.stderr || overridden.stdout);
 const overrideArgs = (await fs.readFile(capture, 'utf8')).split('\0').filter(Boolean);
 const overrideRoot = path.join(customWorkspace, '1.2.3/build-76/Debug/simulator');
 assert(overrideArgs.includes(`COCREATE_IOS_BUILD_ROOT=${overrideRoot}`));
 assert(overrideArgs.includes(`COCREATE_IOS_EXPORT_PATH=${path.join(customDistribution, appId, '1.2.3/build-76')}`));
 assert(overrideArgs.includes('-project')); assert.equal(overrideArgs[overrideArgs.indexOf('-project') + 1], path.join(overrideRoot, 'project/CoCreateApps.xcodeproj'));
 const archivePath = path.join(temp, 'archive with spaces', 'Fixture.xcarchive');
 const exportPath = path.join(temp, 'distribution with spaces'); const exportOptions = path.join(temp, 'Export Options.plist');
 await fs.mkdir(archivePath, { recursive: true }); await fs.writeFile(path.join(archivePath, 'Info.plist'), 'fixture archive');
 await fs.mkdir(exportPath, { recursive: true });
 await fs.writeFile(path.join(exportPath, 'old.ipa'), 'stale');
 await fs.writeFile(path.join(exportPath, 'keep.txt'), 'keep');
 await fs.writeFile(exportOptions, '<plist/>');
 const missingArchive = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'export'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath, COCREATE_IOS_BUILD_NUMBER: '76',
  COCREATE_IOS_ARCHIVE_PATH: path.join(temp, 'missing.xcarchive'), COCREATE_IOS_EXPORT_OPTIONS: exportOptions
 } });
 assert.notEqual(missingArchive.status, 0); assert.match(missingArchive.stderr, /archive is missing or invalid/);
 const missingOptions = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'export'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath, COCREATE_IOS_BUILD_NUMBER: '76',
  COCREATE_IOS_ARCHIVE_PATH: archivePath
 } });
 assert.notEqual(missingOptions.status, 0); assert.match(missingOptions.stderr, /existing ExportOptions.plist/);
 const exported = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'export'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath, COCREATE_IOS_BUILD_NUMBER: '76',
  COCREATE_IOS_ARCHIVE_PATH: archivePath, COCREATE_IOS_EXPORT_PATH: exportPath, COCREATE_IOS_EXPORT_OPTIONS: exportOptions
 } });
 assert.equal(exported.status, 0, exported.stderr || exported.stdout);
 const exportArgs = (await fs.readFile(capture, 'utf8')).split('\0').filter(Boolean);
 assert.equal(exportArgs[exportArgs.indexOf('-archivePath') + 1], archivePath);
 assert.equal(exportArgs[exportArgs.indexOf('-exportOptionsPlist') + 1], exportOptions);
 assert.equal(exportArgs[exportArgs.indexOf('-exportPath') + 1].includes('/export-operations/'), true);
 assert.equal(await fs.readFile(path.join(exportPath, 'Fixture Product.ipa'), 'utf8'), 'ipa');
 await assert.rejects(fs.stat(path.join(exportPath, 'old.ipa')));
 assert.equal(await fs.readFile(path.join(exportPath, 'keep.txt'), 'utf8'), 'keep');
 assert(exported.stdout.includes(`IOS_ARTIFACT_PATH=${path.join(exportPath, 'Fixture Product.ipa')}`));
 const ambiguousExport = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'export'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath, IOS_TEST_AMBIGUOUS_IPA: '1',
  COCREATE_IOS_BUILD_NUMBER: '76', COCREATE_IOS_ARCHIVE_PATH: archivePath, COCREATE_IOS_EXPORT_PATH: exportPath, COCREATE_IOS_EXPORT_OPTIONS: exportOptions
 } });
 assert.notEqual(ambiguousExport.status, 0); assert.match(ambiguousExport.stderr, /Expected one IPA from this export; found 2/);
 const missingIpa = spawnSync('bash', [path.join(root, 'scripts/ios/build-local.sh'), 'export'], { cwd: root, encoding: 'utf8', env: {
  ...process.env, PATH: `${bin}:${process.env.PATH}`, IOS_TEST_XCODE_CAPTURE: capture, COCREATE_APPS_CONFIG: configPath, IOS_TEST_NO_IPA: '1',
  COCREATE_IOS_BUILD_NUMBER: '76', COCREATE_IOS_ARCHIVE_PATH: archivePath, COCREATE_IOS_EXPORT_PATH: exportPath, COCREATE_IOS_EXPORT_OPTIONS: exportOptions
 } });
 assert.notEqual(missingIpa.status, 0); assert.match(missingIpa.stderr, /Expected one IPA from this export; found 0/);
});

test('native platform dispatcher forwards the explicit iOS target, destination, and configuration', { skip: process.platform === 'win32' }, async t => {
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

test('installed-package remote iOS build stages only toolchain and prepared assets without Git', { skip: process.platform === 'win32' }, async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-ios-remote-package-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 const packageRoot = path.join(temp, 'installed package'); const appRoot = path.join(temp, 'consumer app'); const remoteRoot = path.join(temp, 'remote Mac workspace');
 const assets = path.join(appRoot, 'build/assets fixture'); const configPath = path.join(appRoot, 'CoCreate.config.js'); const bin = path.join(temp, 'bin');
 await fs.mkdir(bin, { recursive: true }); await fs.mkdir(assets, { recursive: true });
 await fs.mkdir(packageRoot, { recursive: true });
 await fs.symlink(path.join(root, 'node_modules'), path.join(packageRoot, 'node_modules'), 'dir');
 const app = { appId: `com.example.remote-${randomUUID().replaceAll('-', '')}`, name: 'Remote', version: '1.0.0', entry: 'index.html', icon: 'icon.png' };
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ apps: { ...app, output: './releases' } }) + ';\n');
 await fs.writeFile(path.join(assets, 'index.html'), '<html><head></head></html>');
 const png = Buffer.alloc(33); Buffer.from([137,80,78,71,13,10,26,10]).copy(png); png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(1024, 16); png.writeUInt32BE(1024, 20); await fs.writeFile(path.join(assets, 'icon.png'), png);
 await fs.mkdir(path.join(assets, '_cocreate')); await fs.writeFile(path.join(assets, '_cocreate/apps.js'), 'native bridge fixture');
 const assetFiles = ['_cocreate/apps.js', 'icon.png', 'index.html']; const assetHash = createHash('sha256');
 for (const name of assetFiles) assetHash.update(`${name}\0`).update(await fs.readFile(path.join(assets, name)));
 app.assetsSha256 = assetHash.digest('hex'); await fs.writeFile(path.join(assets, 'app.json'), JSON.stringify(app));
 const files = ['scripts/config-path.mjs', 'scripts/stage-template.mjs', 'scripts/web-manifest.mjs', 'scripts/ios/build.sh', 'scripts/ios/build-remote.sh', 'scripts/ios/build-local.sh', 'scripts/ios/build-lock.sh', 'scripts/ios/build-metadata.mjs', 'scripts/ios/copy-assets.sh', 'scripts/ios/prepare-icon.mjs', 'scripts/ios/project.sh', 'scripts/ios/reset-build-outputs.sh'];
 for (const relative of files) { const target = path.join(packageRoot, relative); await fs.mkdir(path.dirname(target), { recursive: true }); await fs.copyFile(path.join(root, relative), target); await fs.chmod(target, (await fs.stat(path.join(root, relative))).mode); }
 await fs.mkdir(path.join(packageRoot, 'src/native'), { recursive: true }); await fs.cp(path.join(root, 'src/native/ios'), path.join(packageRoot, 'src/native/ios'), { recursive: true, preserveTimestamps: true });
 await fs.writeFile(path.join(packageRoot, 'package.json'), JSON.stringify({ version: '3.0.2' }));
 assert.equal(await fs.stat(path.join(packageRoot, '.git')).then(() => true, () => false), false);
 assert.equal(await fs.stat(path.join(packageRoot, 'node_modules')).then(() => true, () => false), true, 'installed package dependencies are available to local metadata resolution');
 const rsyncLog = path.join(temp, 'rsync log'); const sshLog = path.join(temp, 'ssh log'); const inventoryLog = path.join(temp, 'transfer inventory'); const gitLog = path.join(temp, 'git invocation');
 const writeCommand = async (name, body) => { const file = path.join(bin, name); await fs.writeFile(file, `#!/usr/bin/env bash\nset -e\n${body}\n`); await fs.chmod(file, 0o755); };
 await writeCommand('uname', '[[ "${IOS_REMOTE_PROCESS:-0}" == 1 ]] && echo Darwin || echo Linux');
 await writeCommand('git', `echo called >> ${JSON.stringify(gitLog)}; exit 99`);
 await writeCommand('ssh', `printf '%s\\n' "$2" >> ${JSON.stringify(sshLog)}
case "$2" in 'mkdir -p -- '*|'rm -rf -- '*) bash -c "$2" ;; *)
 if [[ "${'$'}IOS_FAIL_REMOTE" == 1 ]]; then echo 'mock remote build failed'; echo 'mock remote diagnostic' >&2; exit 45; fi
 IOS_REMOTE_PROCESS=1 bash -c "$2" ;; esac`);
 await writeCommand('rsync', `printf '%s\\n' "$*" >> ${JSON.stringify(rsyncLog)}
last=''; previous=''; for value in "$@"; do previous="${'$'}last"; last="${'$'}value"; done
source="${'$'}previous"; destination="${'$'}last"
if [[ "${'$'}IOS_FAIL_RSYNC" == input && "${'$'}destination" == fixture:* ]]; then exit 46; fi
if [[ "${'$'}source" == fixture:* ]]; then remote="${'$'}{source#fixture:}"; if [[ "${'$'}IOS_FAIL_RSYNC" == artifact ]]; then exit 47; fi; mkdir -p "$(dirname "${'$'}destination")"; if [[ -d "${'$'}remote" ]]; then if [[ "${'$'}source" == */ ]]; then mkdir -p "${'$'}destination"; cp -R "${'$'}{remote%/}/." "${'$'}destination/"; else mkdir -p "${'$'}destination/$(basename "${'$'}{remote%/}")"; cp -R "${'$'}remote/." "${'$'}destination/$(basename "${'$'}{remote%/}")/"; fi; else cp -p "${'$'}remote" "${'$'}destination"; fi
else remote="${'$'}{destination#fixture:}"; if [[ -d "${'$'}source" ]]; then find "${'$'}source" -type f -printf '%P\\n' >> ${JSON.stringify(inventoryLog)}; mkdir -p "${'$'}remote"; cp -R "${'$'}source/." "${'$'}remote/"; else mkdir -p "$(dirname "${'$'}remote")"; cp -p "${'$'}source" "${'$'}remote"; fi; fi`);
 await writeCommand('xcodebuild', `derived=''; configuration=''; sdk=''; archive=''; export_path=''; export_mode=0
while [[ "${'$'}#" -gt 0 ]]; do case "${'$'}1" in -exportArchive) export_mode=1; shift ;; -derivedDataPath) derived="${'$'}2"; shift 2 ;; -configuration) configuration="${'$'}2"; shift 2 ;; -sdk) sdk="${'$'}2"; shift 2 ;; -archivePath) archive="${'$'}2"; shift 2 ;; -exportPath) export_path="${'$'}2"; shift 2 ;; *) shift ;; esac; done
if [[ "${'$'}export_mode" == 1 ]]; then mkdir -p "${'$'}export_path"; echo ipa > "${'$'}export_path/Fixture.ipa"; elif [[ -n "${'$'}archive" ]]; then mkdir -p "${'$'}archive"; echo archive > "${'$'}archive/Info.plist"; else product="${'$'}derived/Build/Products/${'$'}configuration-${'$'}sdk/CoCreateApps.app"; mkdir -p "${'$'}product"; echo app > "${'$'}product/Info.plist"; fi`);
 const remoteAppRoot = path.join(remoteRoot, 'applications', app.appId);
 const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, INIT_CWD: appRoot, COCREATE_IOS_SSH_HOST: 'fixture', COCREATE_IOS_REMOTE_DIR: remoteRoot,
  COCREATE_APPS_ASSETS: assets, COCREATE_IOS_BUILD_NUMBER: '91', COCREATE_IOS_DEVELOPMENT_TEAM: 'ABCDEFGHIJ', COCREATE_IOS_CODE_SIGN_STYLE: 'Manual',
  COCREATE_IOS_CODE_SIGN_IDENTITY: 'AppleDevelopmentFixture', COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER: 'Profile-91' };
 const run = (action = 'device', configuration = 'Release', extra = {}) => spawnSync('bash', [path.join(packageRoot, 'scripts/ios/build.sh'), action, configuration], { cwd: appRoot, encoding: 'utf8', env: { ...env, ...extra } });
 const result = run(); assert.equal(result.status, 0, result.stderr || result.stdout);
 const localProduct = path.join(appRoot, 'build', app.appId, 'ios', app.version, 'build-91/Release/device/artifacts/CoCreateApps.app');
 assert.equal(await fs.stat(localProduct).then(() => true, () => false), true, `${result.stdout}\n${result.stderr}\n${await fs.readFile(rsyncLog, 'utf8').catch(() => '')}`);
 assert.equal(await fs.readFile(path.join(localProduct, 'Info.plist'), 'utf8'), 'app\n');
 const inventory = await fs.readFile(inventoryLog, 'utf8');
 for (const required of ['scripts/ios/build-local.sh', 'scripts/ios/build-metadata.mjs', 'src/native/ios/CoCreateApps.xcodeproj/project.pbxproj', 'app.json', 'index.html', 'icon.png', '_cocreate/apps.js']) assert(inventory.includes(required), required);
 for (const excluded of ['node_modules', '.git', 'CoCreate.config.js', 'test/', 'src/native/android', 'src/native/windows', 'src/native/ios/README.md']) assert(!inventory.includes(excluded), excluded);
 assert(inventory.includes('NativeEvaluate.swift')); assert(!inventory.includes('package.json'));
 assert.equal(await fs.stat(path.join(packageRoot, 'build')).then(() => true, () => false), false, 'remote packaging must not write into the installed package');
 assert.equal(await fs.stat(path.join(packageRoot, 'dist')).then(() => true, () => false), false, 'remote distributions must not write into the installed package');
 assert.equal(await fs.stat(path.join(remoteAppRoot, '.git')).then(() => true, () => false), false, 'remote workspace needs no Git checkout');
 assert.equal(await fs.readdir(path.join(remoteAppRoot, '.cocreate/ios-operations')).then(items => items.length), 0, 'successful operations are cleaned');
 const sshCommands = await fs.readFile(sshLog, 'utf8'); assert(sshCommands.includes('applications/')); assert(sshCommands.includes('bash -s --'));
 const transferLog = await fs.readFile(rsyncLog, 'utf8'); assert(transferLog.includes('toolchain')); assert(transferLog.includes('assets'));
 const checkoutBuild = spawnSync('bash', [path.join(root, 'scripts/ios/build.sh'), 'simulator', 'Debug'], { cwd: appRoot, encoding: 'utf8', env: { ...env, COCREATE_IOS_DEVELOPMENT_TEAM: '', COCREATE_IOS_CODE_SIGN_STYLE: 'Automatic' } });
 assert.equal(checkoutBuild.status, 0, checkoutBuild.stderr || checkoutBuild.stdout);
 const checkoutProduct = path.join(appRoot, 'build', app.appId, 'ios', app.version, 'build-91/Debug/simulator/artifacts/CoCreateApps.app');
 assert.equal(await fs.readFile(path.join(checkoutProduct, 'Info.plist'), 'utf8'), 'app\n');
 assert.equal(await fs.stat(gitLog).then(() => true, () => false), false, 'Apps checkout builds must not invoke Git');
 await assert.rejects(fs.stat(path.join(root, 'build', app.appId)));
 const failedRemote = run('device', 'Release', { IOS_FAIL_REMOTE: '1' }); assert.equal(failedRemote.status, 45); assert.match(failedRemote.stdout, /mock remote build failed/); assert.match(failedRemote.stderr, /mock remote diagnostic/);
 const failedTransfer = run('device', 'Release', { IOS_FAIL_RSYNC: 'input' }); assert.notEqual(failedTransfer.status, 0);
 const badArtifactTransfer = run('device', 'Release', { IOS_FAIL_RSYNC: 'artifact' }); assert.equal(badArtifactTransfer.status, 47);
 assert.equal(await fs.readFile(path.join(localProduct, 'Info.plist'), 'utf8'), 'app\n', 'failed operations do not replace a previously collected artifact');
 assert.equal(await fs.readdir(path.join(remoteAppRoot, '.cocreate/ios-operations')).then(items => items.length), 0, 'failed operations are cleaned');
 const archive = run('archive', 'Release'); assert.equal(archive.status, 0, archive.stderr || archive.stdout);
 const localArchive = path.join(appRoot, 'build', app.appId, 'ios', app.version, 'build-91/Release/device/archive', `${app.appId}-1.0.0-91.xcarchive`);
 assert.equal(await fs.readFile(path.join(localArchive, 'Info.plist'), 'utf8'), 'archive\n');
 const customRemoteArchive = path.join(remoteAppRoot, 'build', app.appId, 'ios', 'custom archive [review].xcarchive');
 const custom = run('archive', 'Release', { COCREATE_IOS_ARCHIVE_PATH: customRemoteArchive });
 assert.equal(custom.status, 0, custom.stderr || custom.stdout);
 assert.equal(await fs.readFile(path.join(appRoot, 'build', app.appId, 'ios', 'custom archive [review].xcarchive', 'Info.plist'), 'utf8'), 'archive\n');
 const exportOptions = path.join(temp, 'ExportOptions.plist'); await fs.writeFile(exportOptions, '<plist/>');
 const localDistOverride = path.join(appRoot, 'release output');
 const exported = run('export', 'Release', { COCREATE_IOS_EXPORT_OPTIONS: exportOptions, COCREATE_IOS_DIST_DIR: localDistOverride });
 assert.equal(exported.status, 0, exported.stderr || exported.stdout);
 const localExport = path.join(localDistOverride, app.appId, '1.0.0', 'build-91/Fixture.ipa');
 assert.equal(await fs.readFile(localExport, 'utf8'), 'ipa\n');
 assert.equal(await fs.stat(path.join(remoteAppRoot, 'dist/ios', app.appId, '1.0.0', 'build-91/Fixture.ipa')).then(() => true, () => false), true);
 const remoteOptions = path.join(remoteRoot, 'signing', 'Export Options.plist'); await fs.mkdir(path.dirname(remoteOptions), { recursive: true }); await fs.writeFile(remoteOptions, '<plist/>');
 const explicitExportDir = path.join(remoteAppRoot, 'dist/ios/custom export [final]');
 const explicitExport = run('export', 'Release', { COCREATE_IOS_REMOTE_EXPORT_OPTIONS: remoteOptions, COCREATE_IOS_EXPORT_PATH: explicitExportDir });
 assert.equal(explicitExport.status, 0, explicitExport.stderr || explicitExport.stdout);
 assert.equal(await fs.readFile(path.join(appRoot, 'dist/ios/custom export [final]/Fixture.ipa'), 'utf8'), 'ipa\n');
 assert.equal(await fs.readFile(remoteOptions, 'utf8'), '<plist/>', 'remote signing resources remain untouched');
 const configOnlyEnv = { ...env, COCREATE_APPS_CONFIG: configPath, COCREATE_IOS_EXPORT_OPTIONS: exportOptions };
 delete configOnlyEnv.COCREATE_APPS_ASSETS;
 const configOnlyExport = spawnSync('bash', [path.join(root, 'scripts/ios/build.sh'), 'export'], { cwd: appRoot, encoding: 'utf8', env: configOnlyEnv });
 assert.equal(configOnlyExport.status, 0, configOnlyExport.stderr || configOnlyExport.stdout);
 assert.equal(await fs.readFile(path.join(appRoot, 'releases/ios', app.appId, '1.0.0/build-91/Fixture.ipa'), 'utf8'), 'ipa\n');
 assert.equal(await fs.stat(path.join(appRoot, 'build', app.appId, 'web')).then(() => true, () => false), false, 'export reuses its archive without preparing web assets');
});

test('Xcode target compiles configuration, packages assets, and wires configured native execution', async () => {
 const project = await fs.readFile(path.join(root, 'src/native/ios/CoCreateApps.xcodeproj/project.pbxproj'), 'utf8');
 const build = await fs.readFile(path.join(root, 'scripts/ios/build-local.sh'), 'utf8');
 assert.match(project, /AppConfiguration\.swift in Sources/);
 assert.match(project, /NativeAuthorization\.swift in Sources/);
 assert.match(project, /NativeInvocationAdapter\.m in Sources/);
 assert.match(project, /NativeInvocationBridgingHeader\.h/);
 assert.equal([...project.matchAll(/CLANG_ENABLE_OBJC_ARC = YES/g)].length, 2);
 assert.equal([...project.matchAll(/SWIFT_OBJC_BRIDGING_HEADER = App\/NativeInvocationBridgingHeader\.h/g)].length, 2);
 assert.match(project, /IPHONEOS_DEPLOYMENT_TARGET = 16\.0/);
 const appConfiguration = await fs.readFile(path.join(root, 'src/native/ios/App/AppConfiguration.swift'), 'utf8');
 assert.match(appConfiguration, /Self\.nativeAuthorization\(from: manifest\)/);
 assert.match(appConfiguration, /NativeAuthorization\(entries: entries\)/);
 assert.match(project, /Package prepared web assets/);
 assert.match(project, /scripts\/ios\/copy-assets\.sh/);
 assert.match(project, /COCREATE_IOS_ASSET_CATALOG/);
 assert.match(project, /ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon/);
 assert.match(build, /prepare-icon\.mjs.*METADATA_FILE/);
 const iconPreparation = await fs.readFile(path.join(root, 'scripts/ios/prepare-icon.mjs'), 'utf8');
 assert.match(iconPreparation, /resolveManifestResource/);
 assert.match(iconPreparation, /1024x1024\.png/);
 await assert.rejects(fs.stat(path.join(root, 'scripts/ios/generate-app-icon.swift')));
 const host = await fs.readFile(path.join(root, 'src/native/ios/App/HostViewController.swift'), 'utf8');
 assert.match(host, /loadFileURL\(app\.entry, allowingReadAccessTo: app\.webDirectory\)/);
 assert.match(host, /app\.capabilities\.contains\("apps\.ios"\)[\s\S]*?NativeEvaluate\(authorization: app\.nativeAuthorization\)/);
 assert.match(host, /let executor: NativeRequests\.Executor\? = evaluator\.map[\s\S]*?evaluateResponse\(request, context: context\)/);
 assert.match(host, /AppConfiguration\.activeCapabilities\([\s\S]*?configured: app\.capabilities, executorAvailable: executor != nil/);
 assert.match(host, /NativeTransport\([\s\S]*?capabilities: capabilities\)/);
 assert.match(host, /NativeRequests\(capabilities: capabilities, executor: executor\)/);
 const repository = createRequire(import.meta.url)(path.join(root, 'CoCreate.config.js'));
 assert.equal(Object.hasOwn(repository, 'apps'), false, 'the Apps package root is not a consuming native application');
 assert.equal(repository.sources[0].object.path, '/docs/apps', 'repository documentation deployment remains configured');
});

test('documented iOS native example sends the shared Apps envelope and renders the response', async () => {
 const html = await fs.readFile(path.join(root, 'docs/examples/ios-execution.html'), 'utf8');
 const script = html.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
 assert(script, 'documentation example contains its execution handler');
 let click;
 let request;
 const button = { disabled: false, addEventListener(type, handler) { assert.equal(type, 'click'); click = handler; } };
 const result = { textContent: '' };
 const apps = {
  isSupported(execute) { return execute === 'apps.ios'; },
  async execute(envelope) { request = envelope; return { ios: { selected: 20, asyncResult: 20 } }; }
 };
 vm.runInNewContext(script, {
  document: { getElementById(id) { return id === 'select' ? button : result; } },
  window: { CoCreate: { apps } }
 });
 await click();
 assert.equal(request.execute, 'apps.ios');
 assert.equal(request.ios.nativeString['$NSString.stringWithString:'][0], 'CoCreate');
 assert.equal(request.ios.nativeStringLength, '$nativeString.length');
 assert.deepEqual(JSON.parse(JSON.stringify(request.ios.values)), [10, 20]);
 assert.equal(request.ios.formatted['$format'][0], '$selected');
 assert.equal(request.ios.asyncValue.$async.$function.body.$return, '$selected');
 assert.equal(request.ios.$return.asyncResult.$await.$asyncValue.length, 0);
 assert.deepEqual(JSON.parse(result.textContent), { selected: 20, asyncResult: 20 });
 assert.equal(button.disabled, false);
});

test('app preparation preserves exact native authorization entries and defaults to deny', async t => {
 const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'apps-native-auth-')); t.after(() => fs.rm(temp, { recursive: true, force: true }));
 await fs.mkdir(path.join(temp, 'app')); await fs.writeFile(path.join(temp, 'app/index.html'), '<html><head></head></html>');
 await fs.writeFile(path.join(temp, 'app/manifest.webmanifest'), JSON.stringify({ name: 'Test', icons: [] }));
 await fs.writeFile(path.join(temp, 'native.js'), 'native bootstrap');
 const config = { id: 'app.cocreate.auth', name: 'Test', version: '1.0.0', scope: './app', nativeAuthorization: ['com.example.NativeFixture', 'com.example.NativeFixture.run', 'System.Math', 'System.Math.Max', 'NSString', 'NSString.stringWithString:', 'NSMutableArray.addObject:', 'UIViewController.presentViewController:animated:completion:'] };
 const configPath = path.join(temp, 'CoCreate.config.js');
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.auth', apps: config }) + ';\n');
 Config.clear();
 const prepared = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 const written = JSON.parse(await fs.readFile(path.join(prepared.output, 'app.json'), 'utf8'));
 assert.deepEqual(written.nativeAuthorization, config.nativeAuthorization);
 for (const invalid of [
  ['com.example.NativeFixture.*'],
  ['NSString..description'],
  ['NSString.description:debugDescription'],
  ['NSString.description:debugDescription.foo'],
  ['NSString.description::'],
  ['NSString.description withSpace'],
  ['NSString.description()'],
  ['NSString.:description']
 ]) {
  config.nativeAuthorization = invalid;
  await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.auth', apps: config }) + ';\n');
  Config.clear();
  await assert.rejects(prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') }), /valid selector components/);
 }
 delete config.nativeAuthorization;
 await fs.writeFile(configPath, 'module.exports = ' + JSON.stringify({ host: 'app.cocreate.auth', apps: config }) + ';\n');
 Config.clear();
 Config.delete('apps.nativeAuthorization');
 const deniedByDefault = await prepareApp({ configPath, repoRoot: temp, bundlePath: path.join(temp, 'native.js') });
 assert.deepEqual(deniedByDefault.manifest.nativeAuthorization, []);
});
test('native bootstrap preserves a locked navigator and cleans up its Contacts integration', () => {
 const code = `
  import assert from 'node:assert/strict';
  const listeners = new Map();
  const originalContacts = { select() { return Promise.resolve([]); } };
  const original = { contacts: originalContacts, marker: 'kept' };
  const contactsDescriptor = Object.getOwnPropertyDescriptor(original, 'contacts');
  Object.defineProperty(globalThis, 'navigator', { configurable: false, get: () => original });
  globalThis.window = globalThis;
  globalThis.addEventListener = (name, listener) => listeners.set(name, listener);
  globalThis.removeEventListener = name => listeners.delete(name);
  const { default: NativeApps } = await import('./src/native/index.js');
  assert.equal(NativeApps.initializationError, undefined);
  assert.equal(globalThis.navigator, original);
  const installed = NativeApps.installNativeApps();
  assert.equal(typeof installed.execute, 'function');
  assert.equal(NativeApps.installNativeApps(), installed);
  assert.equal(globalThis.navigator.contacts, originalContacts);
  assert.equal(globalThis.navigator.marker, 'kept');
  assert.equal(listeners.size, 2);
  assert.equal(NativeApps.uninstallNativeApps(globalThis), true);
  assert.equal(listeners.size, 0);
  assert.deepEqual(Object.getOwnPropertyDescriptor(original, 'contacts'), contactsDescriptor);
  assert.equal(NativeApps.uninstallNativeApps(globalThis), false);
 `;
 const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' });
 assert.equal(result.status, 0, result.stderr);
});
