import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Config from '@cocreate/config';
import { resolveAppConfigPath, resolveAppPaths, resolveAppVersion, resolveAppDistributionPath } from './config-path.mjs';
import { createIOSBuildSettings } from './ios/build-metadata.mjs';
import { discoverWebManifest, resolveAppEntry } from './web-manifest.mjs';
import { findPythonZipTool } from './chrome/archive.mjs';
import { resolveChromeOrigin } from './chrome/manifest.mjs';
import { resolveApplicationDefinition } from './application-definition.mjs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.argv[2];
const tools = { android: [['java', '-version'], ['javac', '-version'], ['adb', '--version']], ios: [['xcodebuild', '-version']], windows: [['dotnet', '--version'], ['winapp', '--version']], chrome: [] };
const appIdPattern = /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/;

function runCommand(command, args) {
	return spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
}

function probe(run, command, args) {
	const result = run(command, args);
	const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
	return { available: !result.error && result.status === 0, output, error: result.error?.code || undefined };
}

function resolveFrom(rootPath, configured, fallback) {
	return configured ? path.resolve(rootPath, configured) : fallback;
}

function statusPath(directory) {
	return { path: directory, status: !directory ? 'unavailable' : fs.existsSync(directory) ? 'available' : 'not-created' };
}

function inspectDistribution(directory, platform) {
	if (!directory) return { path: directory, status: 'unavailable', count: 0, artifacts: [] };
	if (!fs.existsSync(directory)) return { path: directory, status: 'not-created', count: 0, artifacts: [] };
	const extensions = { android: ['.apk', '.aab'], windows: ['.msix', '.msixbundle', '.msixupload'], ios: ['.ipa'], chrome: ['.zip'] }[platform];
	const artifacts = [];
	function walk(current, prefix = '') {
		for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
			if (entry.isSymbolicLink()) continue;
			const relative = path.join(prefix, entry.name);
			if (entry.isDirectory()) walk(path.join(current, entry.name), relative);
			else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase())) artifacts.push(relative);
		}
	}
	try { walk(directory); }
	catch { return { path: directory, status: 'unavailable', count: 0, artifacts: [] }; }
	return { path: directory, status: artifacts.length ? 'artifacts-present' : 'empty', count: artifacts.length, artifacts: artifacts.slice(0, 10) };
}

function safePreparedFile(directory, value) {
	if (typeof value !== 'string' || !value || path.isAbsolute(value) || path.win32.isAbsolute(value)) return null;
	let decoded;
	try { decoded = decodeURIComponent(value.split(/[?#]/, 1)[0]); } catch { return null; }
	const candidate = path.resolve(directory, decoded);
	const lexical = path.relative(directory, candidate);
	if (!lexical || lexical === '..' || lexical.startsWith(`..${path.sep}`) || path.isAbsolute(lexical)) return null;
	try {
		const realRoot = fs.realpathSync(directory);
		const realCandidate = fs.realpathSync(candidate);
		const relative = path.relative(realRoot, realCandidate);
		if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
		return fs.statSync(realCandidate).isFile() ? realCandidate : null;
	} catch { return null; }
}

function inspectPreparedApp(appRoot, app, packageRoot = root, configuredAssets) {
	if (!app || typeof app.appId !== 'string' || !appIdPattern.test(app.appId)) return { status: 'unavailable', reason: 'A valid application appId is required to locate prepared assets.' };
	const directory = configuredAssets ? path.resolve(packageRoot, configuredAssets) : path.join(appRoot, 'build', app.appId, 'web');
	const manifestPath = path.join(directory, 'app.json');
	if (!fs.existsSync(manifestPath)) return { status: 'not-prepared', directory, expected: path.join(directory, 'app.json') };
	try {
		const realDirectory = fs.realpathSync(directory);
		const realManifest = fs.realpathSync(manifestPath);
		if (!fs.statSync(realManifest).isFile() || !path.relative(realDirectory, realManifest)) return { status: 'invalid', directory, metadata: false };
		const manifest = JSON.parse(fs.readFileSync(realManifest, 'utf8'));
		const entry = safePreparedFile(realDirectory, manifest.entry);
		const bridge = safePreparedFile(realDirectory, '_cocreate/apps.js');
		const icon = typeof manifest.icon !== 'string' || !manifest.icon ? 'not-configured' : safePreparedFile(realDirectory, manifest.icon) ? 'available' : 'missing';
		const identityMatches = manifest.appId === app.appId && (app.version === undefined || manifest.version === app.version);
		const valid = typeof manifest.name === 'string' && Boolean(manifest.name.trim()) &&
			typeof manifest.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(manifest.version) &&
			typeof manifest.entry === 'string' && identityMatches;
		return {
			status: !valid ? 'invalid-metadata' : entry && bridge ? 'available' : 'incomplete',
			directory,
			metadata: valid,
			appId: manifest.appId,
			version: manifest.version,
			entry: Boolean(entry),
			bridge: Boolean(bridge),
			icon,
			identityMatches
		};
	} catch {
		return { status: 'invalid-metadata', directory, metadata: false, entry: false, bridge: false };
	}
}

function packageResources(packageRoot, platform) {
	const templateDirectory = path.join(packageRoot, 'src/native', platform);
	const bridgePath = path.join(packageRoot, 'dist/native/CoCreate-apps.native.min.js');
	const required = platform === 'android'
		? ['gradlew', 'gradle/wrapper/gradle-wrapper.jar', 'app/build.gradle', 'app/src/main/AndroidManifest.xml']
		: platform === 'windows' ? ['CoCreateApps.csproj'] : ['CoCreateApps.xcodeproj/project.pbxproj'];
	const missing = required.filter(file => !fs.existsSync(path.join(templateDirectory, file)));
	return { packageRoot, templateDirectory, templateStatus: missing.length ? 'incomplete' : 'available', missingTemplateResources: missing, bridgePath, bridgeAvailable: fs.existsSync(bridgePath) };
}

function preparedAssetsReady(paths) {
	return paths.preparedAssets.inspection?.status === 'available';
}

function appPathsReport(appPaths, app, env, platform) {
	const { appRoot, packageRoot } = appPaths;
	const preparedDirectory = env.COCREATE_APPS_ASSETS ? path.resolve(packageRoot, env.COCREATE_APPS_ASSETS) :
		(app && appIdPattern.test(app.appId || '') ? path.join(appRoot, 'build', app.appId, 'web') : null);
	const defaults = {
		android: ['COCREATE_ANDROID_BUILD_DIR', undefined, 'android'],
		windows: ['COCREATE_WINDOWS_BUILD_DIR', 'COCREATE_WINDOWS_DIST_DIR', 'windows'],
		ios: ['COCREATE_IOS_BUILD_DIR', 'COCREATE_IOS_DIST_DIR', 'ios'],
		chrome: ['COCREATE_CHROME_BUILD_DIR', 'COCREATE_CHROME_DIST_DIR', 'chrome']
	};
	const [buildKey, distKey, name] = defaults[platform];
	const buildWorkspace = app && appIdPattern.test(app.appId || '') ?
		resolveFrom(appRoot, env[buildKey], path.join(appRoot, 'build', app.appId, name)) : null;
	const distributionDirectory = resolveAppDistributionPath(app, platform, { appRoot, override: distKey ? env[distKey] : undefined });
	return {
		packageRoot,
		appRoot,
		configPath: appPaths.configPath,
		templateDirectory: platform === 'chrome' ? null : path.join(packageRoot, 'src/native', platform),
		preparedAssets: { ...statusPath(preparedDirectory), ...(preparedDirectory ? { inspection: inspectPreparedApp(appRoot, app, packageRoot, env.COCREATE_APPS_ASSETS) } : {}) },
		buildWorkspace: statusPath(buildWorkspace),
		distribution: inspectDistribution(distributionDirectory, platform)
	};
}

export function collectAndroidDiagnostics({ packageRoot = root, appRoot = packageRoot, configPath, host = process.platform, architecture = process.arch, env = process.env, app, application, applicationError, run = runCommand } = {}) {
	if (application) {
		appRoot = application.projectRoot;
		app = { appId: application.id, name: application.metadata.name, version: application.metadata.version, output: application.outputRoot };
	}
	const template = packageResources(packageRoot, 'android');
	const java = probe(run, env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', `java${host === 'win32' ? '.exe' : ''}`) : 'java', ['-version']);
	const javac = probe(run, env.JAVA_HOME ? path.join(env.JAVA_HOME, 'bin', `javac${host === 'win32' ? '.exe' : ''}`) : 'javac', ['-version']);
	const adb = probe(run, 'adb', ['--version']);
	const jdk17 = java.available && javac.available && /version\s+["']?17(?:\.|$)/.test(java.output) && /javac\s+17(?:\.|$)/.test(javac.output);
	const sdkRoot = env.ANDROID_SDK_ROOT || env.ANDROID_HOME || (host === 'win32' && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android/Sdk') : path.join(osHome(), 'Android/Sdk'));
	const buildToolsPath = path.join(sdkRoot, 'build-tools');
	let hasBuildTools = false;
	try { hasBuildTools = fs.readdirSync(buildToolsPath, { withFileTypes: true }).some(entry => entry.isDirectory() && fs.existsSync(path.join(buildToolsPath, entry.name, `aapt${host === 'win32' ? '.exe' : ''}`))); } catch {}
	const sdk = {
		path: sdkRoot,
		available: fs.existsSync(path.join(sdkRoot, 'platforms/android-35/android.jar')) && hasBuildTools,
		platform35: fs.existsSync(path.join(sdkRoot, 'platforms/android-35/android.jar')),
		buildTools: hasBuildTools
	};
	const paths = appPathsReport({ packageRoot, appRoot, configPath }, app, env, 'android');
	const preparedReady = preparedAssetsReady(paths);
	const missing = [applicationError && `Application configuration is invalid: ${applicationError}`, !template.bridgeAvailable && !preparedReady && `compiled bridge is missing at ${template.bridgePath}; run npm run build:native from the Apps package before preparing`, template.templateStatus !== 'available' && `Android template resources are missing: ${template.missingTemplateResources.join(', ')}`, !['linux', 'darwin'].includes(host) && 'Android packaging requires Linux or macOS', (!app || !appIdPattern.test(app.appId || '')) && 'normalized application identity is not a valid Android applicationId', !jdk17 && 'JDK 17 is required (set JAVA_HOME or run apps:android:setup)', !sdk.available && `Android SDK API 35 and build tools are required under ${sdkRoot}`, !preparedReady && `prepared application assets are not ready at ${paths.preparedAssets.path || path.join(appRoot, 'build/<appId>/web')} (run cocreate-apps prepare)`].filter(Boolean);
	return { host: { os: host, architecture }, package: { ...template, bridgeStatus: template.bridgeAvailable ? 'available' : preparedReady ? 'missing; supplied prepared assets remain usable' : 'missing' }, paths, templateDirectory: template.templateDirectory, buildWorkspace: paths.buildWorkspace.path, distributionDirectory: paths.distribution.path, stagedProject: Boolean(paths.buildWorkspace.path && fs.existsSync(path.join(paths.buildWorkspace.path, 'gradlew'))), tools: { java, javac, jdk17, adb, sdk }, readiness: missing.length ? 'missing-prerequisites' : 'ready-for-gradle-build', missing };
}

function osHome() { return process.env.HOME || process.env.USERPROFILE || ''; }

export function collectWindowsDiagnostics({ packageRoot = root, appRoot = packageRoot, configPath, host = process.platform, architecture = process.arch, env = process.env, app, run = runCommand } = {}) {
	const template = packageResources(packageRoot, 'windows');
	const dotnet = probe(run, 'dotnet', ['--version']);
	const winapp = probe(run, 'winapp', ['--version']);
	const dotnet10 = dotnet.available && /^10\./.test(dotnet.output);
	const winappMatch = winapp.output.match(/\d+\.\d+\.\d+/)?.[0];
	const winappParts = winappMatch?.split('.').map(Number) || [];
	const winappReady = winapp.available && winappParts.length === 3 && (winappParts[0] > 0 || (winappParts[0] === 0 && winappParts[1] >= 6));
	const paths = appPathsReport({ packageRoot, appRoot, configPath }, app, env, 'windows');
	const appIdValid = typeof app?.appId === 'string' && appIdPattern.test(app.appId);
	const project = env.COCREATE_WINDOWS_PROJECT ? path.resolve(env.COCREATE_WINDOWS_PROJECT) : path.join(template.templateDirectory, 'CoCreateApps.csproj');
	const projectAvailable = fs.existsSync(project);
	const preparedReady = preparedAssetsReady(paths);
	const validMetadata = preparedReady || (appIdValid && typeof app?.name === 'string' && Boolean(app.name.trim()) && typeof app?.version === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(app.version));
	const missing = [host !== 'win32' && 'Windows packaging requires a Windows host', !template.bridgeAvailable && !preparedReady && `compiled bridge is missing at ${template.bridgePath}; run npm run build:native from the Apps package before preparing`, template.templateStatus !== 'available' && `Windows template resources are missing: ${template.missingTemplateResources.join(', ')}`, !projectAvailable && `Windows project is missing: ${project}`, !dotnet10 && 'the .NET 10 SDK is missing; run apps:windows:setup on Windows', !winappReady && 'winapp 0.6.0 or newer is missing; run apps:windows:setup on Windows', !validMetadata && 'application metadata requires a valid appId, name, and stable semantic version', !preparedReady && `prepared application assets are not ready at ${paths.preparedAssets.path || path.join(appRoot, 'build/<appId>/web')} (run cocreate-apps prepare)`].filter(Boolean);
	return { host: { os: host, architecture }, package: { ...template, bridgeStatus: template.bridgeAvailable ? 'available' : preparedReady ? 'missing; supplied prepared assets remain usable' : 'missing', project: { path: project, status: projectAvailable ? 'available' : 'missing' } }, paths: { ...paths, packageWorkspace: statusPath(paths.buildWorkspace.path ? path.join(paths.buildWorkspace.path, 'x64/Release') : null) }, templateDirectory: template.templateDirectory, buildWorkspace: paths.buildWorkspace.path, distributionDirectory: paths.distribution.path, workspaceExists: paths.buildWorkspace.status === 'available', tools: { dotnet, dotnet10, winapp, winappReady }, signing: 'Unsigned packaging is supported; signing configuration is optional.', readiness: missing.length ? 'missing-prerequisites' : 'ready-for-unsigned-package', missing };
}

export function collectIOSDiagnostics({ repoRoot = root, packageRoot = repoRoot, appRoot = repoRoot, configPath, host = process.platform, architecture = process.arch, env = process.env, app, versionError, run = runCommand } = {}) {
	const template = packageResources(packageRoot, 'ios');
	const xcode = probe(run, 'xcodebuild', ['-version']);
	const firstLaunch = xcode.available ? probe(run, 'xcodebuild', ['-checkFirstLaunchStatus']) : { available: false, output: '', error: xcode.error };
	const developerDirectory = probe(run, 'xcode-select', ['--print-path']);
	const swift = probe(run, 'swift', ['--version']);
	const phoneSdk = probe(run, 'xcrun', ['--sdk', 'iphoneos', '--show-sdk-path']);
	const simulatorSdk = probe(run, 'xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']);
	const runtimes = probe(run, 'xcrun', ['simctl', 'list', 'runtimes']);
	const projectDirectory = template.templateDirectory;
	const appId = typeof app?.appId === 'string' && appIdPattern.test(app.appId) ? app.appId : null;
	const paths = appPathsReport({ packageRoot, appRoot, configPath }, app, env, 'ios');
	const configuredProjectPath = env.COCREATE_IOS_PROJECT ? path.resolve(env.COCREATE_IOS_PROJECT) : path.join(projectDirectory, 'CoCreateApps.xcodeproj');
	const projectPresent = fs.existsSync(configuredProjectPath);
	const projectStatus = !projectPresent ? 'missing' : (env.COCREATE_IOS_PROJECT && !/\.(xcodeproj|xcworkspace)$/.test(configuredProjectPath) ? 'invalid' : 'available');
	const scheme = env.COCREATE_IOS_SCHEME || 'CoCreateApps';
	const schemePath = path.join(projectDirectory, 'CoCreateApps.xcodeproj', 'xcshareddata', 'xcschemes', `${scheme}.xcscheme`);
	const schemeStatus = env.COCREATE_IOS_PROJECT ? (projectStatus === 'available' ? 'unverified' : projectStatus) : (fs.existsSync(schemePath) ? 'available' : 'missing');
	const signing = {
		developmentTeam: typeof env.COCREATE_IOS_DEVELOPMENT_TEAM === 'string' && env.COCREATE_IOS_DEVELOPMENT_TEAM.length > 0,
		codeSignStyle: env.COCREATE_IOS_CODE_SIGN_STYLE || 'Automatic',
		identity: typeof env.COCREATE_IOS_CODE_SIGN_IDENTITY === 'string' && env.COCREATE_IOS_CODE_SIGN_IDENTITY.length > 0,
		provisioningProfile: typeof env.COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER === 'string' && env.COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER.length > 0
	};
	const signingConfigured = signing.developmentTeam || signing.identity || signing.provisioningProfile || Boolean(env.COCREATE_IOS_CODE_SIGN_STYLE);
	let signingConfiguration = 'valid';
	try {
		createIOSBuildSettings({ appId: 'com.cocreate.doctor', name: 'iOS Doctor', version: '1.0.0' }, {
			action: 'device', buildNumber: '1', signing: {
				developmentTeam: env.COCREATE_IOS_DEVELOPMENT_TEAM,
				codeSignStyle: env.COCREATE_IOS_CODE_SIGN_STYLE,
				codeSignIdentity: env.COCREATE_IOS_CODE_SIGN_IDENTITY,
				provisioningProfileSpecifier: env.COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER
			}
		});
	} catch { signingConfiguration = 'invalid'; }
	const exportOptionsPath = env.COCREATE_IOS_EXPORT_OPTIONS;
	const remoteExportOptionsPath = env.COCREATE_IOS_REMOTE_EXPORT_OPTIONS;
	let exportOptions = 'not-configured';
	if (exportOptionsPath && remoteExportOptionsPath) exportOptions = 'invalid-both-specified';
	else if (exportOptionsPath) exportOptions = fs.existsSync(exportOptionsPath) && exportOptionsPath.endsWith('.plist') ? 'local-file-available' : 'invalid-local-file';
	else if (remoteExportOptionsPath) exportOptions = path.isAbsolute(remoteExportOptionsPath) && remoteExportOptionsPath.endsWith('.plist') ? 'remote-path-unverified' : 'invalid-remote-path';
	const buildNumber = env.COCREATE_IOS_BUILD_NUMBER || '';
	const buildNumberValid = /^[1-9]\d*$/.test(buildNumber) && Number.isSafeInteger(Number(buildNumber));
	const remoteHost = Boolean(env.COCREATE_IOS_SSH_HOST);
	const remoteDirectory = Boolean(env.COCREATE_IOS_REMOTE_DIR);
	const remote = remoteHost && remoteDirectory ? 'configured-unverified' : (remoteHost || remoteDirectory ? 'invalid-incomplete-configuration' : 'not-configured');
	const localToolsAvailable = host === 'darwin' && xcode.available && firstLaunch.available && developerDirectory.available && swift.available && phoneSdk.available && simulatorSdk.available;
	const preparedReady = paths.preparedAssets.inspection?.status === 'available';
	const simulatorReady = localToolsAvailable && projectStatus === 'available' && schemeStatus === 'available' &&
		template.templateStatus === 'available' && template.bridgeAvailable && preparedReady;
	const buildNumberSegment = /^[1-9]\d*$/.test(env.COCREATE_IOS_BUILD_NUMBER || '') ? `build-${env.COCREATE_IOS_BUILD_NUMBER}` : 'build-<buildNumber>';
	const prepared = paths.preparedAssets.inspection;
	const preparedAppId = prepared?.metadata ? prepared.appId : appId;
	const preparedVersion = prepared?.metadata ? prepared.version : app?.version;
	const validVersion = typeof preparedVersion === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(preparedVersion);
	const buildLayout = preparedAppId && appIdPattern.test(preparedAppId) && validVersion
		? path.join(preparedVersion, buildNumberSegment, 'Release', 'device') : null;
	const archivePath = env.COCREATE_IOS_ARCHIVE_PATH
		? path.resolve(env.COCREATE_IOS_ARCHIVE_PATH)
		: buildLayout ? path.join(paths.buildWorkspace.path, buildLayout, 'archive', `${preparedAppId}-${preparedVersion}-${buildNumberSegment.slice(6)}.xcarchive`) : null;
	const exportPath = env.COCREATE_IOS_EXPORT_PATH
		? path.resolve(env.COCREATE_IOS_EXPORT_PATH)
		: buildLayout ? path.join(paths.distribution.path, appId, preparedVersion, buildNumberSegment) : null;
	const validMetadata = prepared?.metadata === true && appId !== null && !versionError;
	const remoteReady = remote === 'configured-unverified' && template.templateStatus === 'available' && (template.bridgeAvailable || preparedReady) && validMetadata && preparedReady;
	const localMissing = [host !== 'darwin' && 'local Xcode builds require macOS', !template.bridgeAvailable && !preparedReady && `compiled bridge is missing at ${template.bridgePath}; run npm run build:native from the Apps package before preparing`, template.templateStatus !== 'available' && `iOS template resources are missing: ${template.missingTemplateResources.join(', ')}`, !validMetadata && 'application metadata requires a valid appId, name, and stable semantic version', !preparedReady && `prepared application assets are not ready at ${paths.preparedAssets.path || path.join(appRoot, 'build/<appId>/web')} (run cocreate-apps prepare)`, !xcode.available && 'Xcode is missing', !firstLaunch.available && 'Xcode first-launch setup is incomplete', !developerDirectory.available && 'xcode-select has no selected developer directory', !swift.available && 'Swift is missing', !phoneSdk.available && 'the iPhoneOS SDK is missing', !simulatorSdk.available && 'the iPhoneSimulator SDK is missing', projectStatus !== 'available' && `iOS project is ${projectStatus}: ${configuredProjectPath}`, schemeStatus !== 'available' && `iOS scheme is ${schemeStatus}: ${scheme}`].filter(Boolean);
	return {
		host: { os: host, architecture },
		localBuild: host !== 'darwin' ? 'unavailable-host-requires-macos' : (simulatorReady ? 'available' : 'missing-prerequisites'),
		remoteBuild: remote === 'configured-unverified' ? (remoteReady ? 'configured-unverified' : 'missing-prerequisites') : remote,
		package: { ...template, bridgeStatus: template.bridgeAvailable ? 'available' : preparedReady ? 'missing; supplied prepared assets remain usable' : 'missing' },
		project: { directory: fs.existsSync(projectDirectory), selectedProject: projectStatus, selectedProjectPath: configuredProjectPath, scheme, schemeStatus },
		paths,
		workspace: { directory: paths.buildWorkspace.path, status: paths.buildWorkspace.status, exists: paths.buildWorkspace.status === 'available' },
		distributionDirectory: paths.distribution.path,
		outputs: {
			layout: buildLayout,
			derivedData: { path: buildLayout ? path.join(paths.buildWorkspace.path, buildLayout, 'DerivedData') : null, status: buildLayout ? statusPath(path.join(paths.buildWorkspace.path, buildLayout, 'DerivedData')).status : 'unavailable' },
			archive: { path: archivePath, status: archivePath && fs.existsSync(archivePath) ? 'available' : 'not-created', overridden: Boolean(env.COCREATE_IOS_ARCHIVE_PATH) },
			export: { ...inspectDistribution(exportPath, 'ios'), overridden: Boolean(env.COCREATE_IOS_EXPORT_PATH) },
			exportIntermediates: { path: buildLayout ? path.join(paths.buildWorkspace.path, buildLayout, 'export-operations') : null, status: buildLayout ? statusPath(path.join(paths.buildWorkspace.path, buildLayout, 'export-operations')).status : 'unavailable' }
		},
		assets: { nativeBundle: template.bridgeAvailable, prepared: paths.preparedAssets.inspection || { status: 'unavailable' } },
		artwork: { generator: false, strategy: 'exact-1024x1024-png', swiftAvailable: swift.available, configuredIcon: typeof app?.icon === 'string' && app.icon.length > 0, source: paths.preparedAssets.inspection?.icon || 'unprepared' },
		tools: {
			xcode: { available: xcode.available, version: xcode.output.split('\n')[0] || '', firstLaunchReady: firstLaunch.available, error: xcode.error || firstLaunch.error },
			selectedDeveloperDirectory: developerDirectory.available ? { status: 'available', path: developerDirectory.output } : { status: 'unavailable', error: developerDirectory.error },
			swift: { ...swift, version: swift.output },
			sdks: { iphoneos: phoneSdk.available ? { status: 'available', path: phoneSdk.output } : { status: 'unavailable', error: phoneSdk.error }, iphonesimulator: simulatorSdk.available ? { status: 'available', path: simulatorSdk.output } : { status: 'unavailable', error: simulatorSdk.error } },
			simulator: { available: runtimes.available, runtimes: runtimes.available ? runtimes.output.split('\n').filter(line => /iOS\s+\d|tvOS\s+\d|watchOS\s+\d/.test(line)).map(line => line.trim()) : [], error: runtimes.error }
		},
		signing: {
			configuration: signingConfiguration === 'invalid' ? 'invalid' : (signingConfigured ? 'valid' : 'not-configured'),
			...signing,
			simulator: 'not-required',
			deviceAndArchive: signingConfiguration === 'invalid' ? 'invalid-configuration' : (signingConfigured ? 'signing-material-and-Xcode-account-unverified' : 'not-configured; signing-material-and-Xcode-account-unverified'),
			exportOptions
		},
		release: { buildNumberConfigured: Boolean(buildNumber), buildNumberValid, requiredFor: ['archive', 'export'] },
		remote: {
			status: remote,
			hostConfigured: remoteHost,
			workspaceConfigured: remoteDirectory,
			workspaceBase: remoteDirectory ? path.resolve(env.COCREATE_IOS_REMOTE_DIR) : null,
			appsGitCheckoutRequired: false,
			readiness: remoteReady ? 'not-checked; doctor does not connect to the host' : remote === 'configured-unverified' ? 'configuration is present, but local package and application prerequisites are incomplete' : 'unavailable; configure SSH host and writable remote directory'
		},
		missing: host === 'darwin' ? localMissing : remote === 'configured-unverified' ? localMissing.filter(item => item !== 'local Xcode builds require macOS' && item !== 'Xcode is missing' && item !== 'Xcode first-launch setup is incomplete' && item !== 'xcode-select has no selected developer directory' && item !== 'Swift is missing' && item !== 'the iPhoneOS SDK is missing' && item !== 'the iPhoneSimulator SDK is missing') : localMissing
	};
}

export function collectChromeDiagnostics({ packageRoot = root, application, host = process.platform, architecture = process.arch, env = process.env, run = runCommand } = {}) {
	const appRoot = application?.projectRoot ?? packageRoot;
	const buildWorkspace = resolveFrom(appRoot, env.COCREATE_CHROME_BUILD_DIR, application ? path.join(appRoot, 'build', application.id, 'chrome') : null);
	const distributionDirectory = env.COCREATE_CHROME_DIST_DIR
		? path.resolve(appRoot, env.COCREATE_CHROME_DIST_DIR)
		: application?.outputRoot ? path.join(application.outputRoot, 'chrome') : null;
	const paths = {
		packageRoot,
		appRoot,
		buildWorkspace: statusPath(buildWorkspace),
		distribution: statusPath(distributionDirectory)
	};
	const pythonZip = findPythonZipTool({ host, run });
	const appIdValid = typeof application?.id === 'string' && /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*$/.test(application.id);
	const version = application?.metadata?.version;
	const versionSegments = typeof version === 'string' ? version.split('.') : [];
	const versionParts = versionSegments.map(Number);
	const versionValid = versionSegments.length >= 1 && versionSegments.length <= 4 &&
		versionSegments.every(segment => /^(?:0|[1-9]\d*)$/.test(segment)) &&
		versionParts.every(value => value <= 65535) && versionParts.some(value => value > 0);
	const webDirectory = typeof application?.sourceScope === 'string' ? application.sourceScope : null;
	const compiledDistribution = webDirectory ? path.join(webDirectory, 'dist') : null;
	let compiledDistributionStatus = 'unavailable';
	try { compiledDistributionStatus = fs.statSync(compiledDistribution).isDirectory() ? 'available' : 'invalid'; }
	catch { compiledDistributionStatus = 'missing'; }
	const archivePath = appIdValid && versionValid && paths.distribution.path
		? path.join(paths.distribution.path, `${application.id}-${version}.zip`) : null;
	let origin;
	let originStatus = 'not-configured';
	try {
		origin = resolveChromeOrigin(application?.host);
		if (origin) originStatus = 'valid';
	} catch { originStatus = 'invalid'; }
	const missing = [
		!appIdValid && 'a valid normalized application id is required for Chrome archive naming',
		!versionValid && 'a Chrome-compatible application version is required for the manifest and archive name',
		!webDirectory && 'a normalized application source scope is required',
		originStatus === 'not-configured' && 'the required top-level host is not configured',
		compiledDistributionStatus !== 'available' && `compiled application distribution is ${compiledDistributionStatus}${compiledDistribution ? `: ${compiledDistribution}` : ''}`,
		!pythonZip.available && 'Python 3.8 or newer with the standard-library zipfile module is required',
		originStatus === 'invalid' && 'configured host must be a valid hostname or HTTP, HTTPS, WS, or WSS URL'
	].filter(Boolean);
	return {
		host: { os: host, architecture },
		paths,
		buildWorkspace: paths.buildWorkspace.path,
		distributionDirectory: paths.distribution.path,
		archive: { path: archivePath, status: archivePath && fs.existsSync(archivePath) ? 'available' : 'not-created' },
		compiledDistribution: { path: compiledDistribution, status: compiledDistributionStatus },
		origin: { status: originStatus, value: origin },
		tools: { pythonZip },
		packaging: 'Chrome Web Store-compatible ZIP; signing, publishing, and runtime validation are not performed.',
		readiness: missing.length ? 'missing-prerequisites' : 'ready-for-zip-build',
		warnings: [],
		missing
	};
}

async function main() {
	if (!tools[platform]) { console.error('Usage: node scripts/doctor.mjs android|ios|windows|chrome'); process.exit(2); }
	if (platform === 'android') {
		const configPath = resolveAppConfigPath();
		let application;
		let applicationError;
		try { application = await resolveApplicationDefinition({ configPath, packageRoot: root }); }
		catch (error) { applicationError = error.message; }
		const appRoot = application?.projectRoot ?? path.dirname(configPath);
		const platformReport = collectAndroidDiagnostics({ packageRoot: root, appRoot, configPath, application, applicationError });
		const report = {
			target: platform,
			configuration: {
				status: application ? 'available' : 'invalid',
				path: configPath,
				metadata: application ? {
					host: application.host,
					appId: appIdPattern.test(application.id) ? 'valid' : 'invalid',
					name: 'valid', version: 'valid', entry: 'valid', resolvedEntry: application.start.url
				} : { application: 'invalid', error: applicationError }
			},
			packageRoot: root,
			appRoot,
			readOnly: true,
			host: process.platform,
			projectDirectory: platformReport.package.templateDirectory,
			projectPresent: platformReport.package.templateStatus === 'available',
			appConfiguration: Boolean(application),
			tools: { java: platformReport.tools.java.output.split('\n')[0], adb: platformReport.tools.adb.output.split('\n')[0] },
			signing: 'Not inspected; configure on the Android build host.',
			android: platformReport
		};
		console.log(JSON.stringify(report, null, 2));
		if (applicationError) process.exitCode = 1;
		return;
	}
	if (platform === 'chrome') {
		const application = await resolveApplicationDefinition({ packageRoot: root });
		const platformReport = collectChromeDiagnostics({ packageRoot: root, application });
		const report = {
			target: platform,
			configuration: {
				status: 'available',
				path: application.configPath,
				metadata: { appId: 'valid', name: 'valid', version: 'valid', entry: 'valid', resolvedEntry: application.start.url }
			},
			packageRoot: root,
			appRoot: application.projectRoot,
			readOnly: true,
			host: process.platform,
			appConfiguration: true,
			tools: { pythonZip: platformReport.tools.pythonZip.available ? platformReport.tools.pythonZip.version : platformReport.tools.pythonZip.error },
			signing: 'Not applicable; the generated ZIP is unsigned.',
			chrome: platformReport
		};
		console.log(JSON.stringify(report, null, 2));
		return;
	}
	const appPaths = resolveAppPaths(undefined, { packageRoot: root });
	const { apps } = await Config.prompt({ apps: {} }, false, false, appPaths.configPath);
	const configuredApp = apps && typeof apps === 'object' && !Array.isArray(apps) ? apps : null;
	let app = configuredApp;
	let versionError;
	if (app) {
		try { app = { ...app, version: resolveAppVersion(app, appPaths.configPath) }; }
		catch (error) { versionError = error.message; }
	}
	const appIdStatus = !app || app.appId === undefined ? 'missing' : appIdPattern.test(app.appId) ? 'valid' : 'invalid';
	const versionStatus = !configuredApp ? 'missing' : versionError ? 'invalid' : configuredApp.version === undefined ? 'can-be-derived-from-package-json' : 'valid';
	let resolvedEntry, entryError;
	let entryStatus = !app ? 'missing' : 'valid';
	if (app) {
		if (app.entry !== undefined && (typeof app.entry !== 'string' || !app.entry.trim())) entryStatus = 'invalid';
		else if (typeof app.entry === 'string' && /^https:\/\//i.test(app.entry)) resolvedEntry = app.entry;
		else if (typeof app.webDir !== 'string' || !app.webDir.trim()) {
			entryStatus = app.entry === undefined ? 'invalid' : 'valid';
			if (app.entry === undefined) entryError = 'apps.webDir is required to derive a packaged entry.';
		} else {
			try {
				const webRoot = await fs.promises.realpath(path.resolve(appPaths.appRoot, app.webDir));
				const discovery = await resolveAppEntry(webRoot, app.entry);
				const discoveryHTML = await fs.promises.readFile(path.join(webRoot, discovery.path), 'utf8');
				const webManifest = await discoverWebManifest(webRoot, discovery.path, discoveryHTML);
				resolvedEntry = (await resolveAppEntry(webRoot, app.entry, webManifest)).entry;
			} catch (error) {
				entryStatus = 'invalid';
				entryError = error.message;
			}
		}
	}
	const nameStatus = !app || app.name === undefined ? 'can-be-derived-from-local-web-manifest' : typeof app.name === 'string' && Boolean(app.name.trim()) ? 'valid' : 'invalid';
	const metadataInvalid = [appIdStatus, versionStatus, entryStatus, nameStatus].includes('invalid');
	const common = { target: platform, configuration: { status: !app ? 'invalid' : metadataInvalid ? 'invalid-metadata' : 'available', path: appPaths.configPath, metadata: { appId: appIdStatus, name: nameStatus, version: versionStatus, ...(versionError ? { versionError } : {}), entry: entryStatus, ...(resolvedEntry ? { resolvedEntry } : {}), ...(entryError ? { entryError } : {}) } }, packageRoot: appPaths.packageRoot, appRoot: appPaths.appRoot, readOnly: true };
	const diagnosticOptions = { packageRoot: appPaths.packageRoot, appRoot: appPaths.appRoot, configPath: appPaths.configPath, app, versionError };
	const platformReport = platform === 'ios' ? collectIOSDiagnostics(diagnosticOptions) : platform === 'android' ? collectAndroidDiagnostics(diagnosticOptions) : platform === 'windows' ? collectWindowsDiagnostics(diagnosticOptions) : collectChromeDiagnostics(diagnosticOptions);
	const templateDirectory = path.join(appPaths.packageRoot, 'src/native', platform);
	const nativeBundle = fs.existsSync(path.join(appPaths.packageRoot, 'dist/native/CoCreate-apps.native.min.js'));
	const toolResults = platformReport.tools;
	const toolsReport = platform === 'chrome' ? { pythonZip: toolResults.pythonZip.available ? toolResults.pythonZip.version : toolResults.pythonZip.error } : platform === 'ios' ? { xcodebuild: toolResults.xcode.available ? toolResults.xcode.version : toolResults.xcode.error } :
		platform === 'android' ? { java: toolResults.java.output.split('\n')[0], adb: toolResults.adb.output.split('\n')[0] } :
		{ dotnet: toolResults.dotnet.output.split('\n')[0], winapp: toolResults.winapp.output.split('\n')[0] };
	const report = {
		...common,
		host: process.platform,
		...(platform === 'chrome' ? {} : { projectDirectory: templateDirectory, nativeBundle }),
		appConfiguration: Boolean(app),
		tools: toolsReport,
		...(platform === 'chrome' ? {} : { projectPresent: platformReport.package.templateStatus === 'available' }),
		signing: platformReport.signing || (platform === 'chrome' ? 'Not applicable; the generated ZIP is unsigned.' : 'Not inspected; configure on the platform build host.'),
		[platform]: platformReport
	};
	console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const invocationRoot = process.env.COCREATE_APPS_CONFIG
		? path.dirname(path.resolve(process.env.COCREATE_APPS_CONFIG))
		: process.env.INIT_CWD;
	if (platform === 'android' && invocationRoot && path.resolve(invocationRoot) !== process.cwd()) {
		const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
			cwd: invocationRoot, env: process.env, stdio: 'inherit'
		});
		if (result.error) { console.error(`Apps doctor failed: ${result.error.message}`); process.exitCode = 1; }
		else process.exitCode = result.status ?? 1;
	} else {
		try { await main(); }
		catch (error) {
			console.error(`Apps doctor failed: ${error.message}`);
			process.exitCode = 1;
		}
	}
}
