import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import Config from '@cocreate/config';
import { resolveAppPaths } from './config-path.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIOSBuildSettings } from './ios/build-metadata.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const platform = process.argv[2];
const tools = { android: [['java', '-version'], ['adb', '--version']], ios: [['xcodebuild', '-version']], windows: [['dotnet', '--version'], ['winapp', '--version']] };

function runCommand(command, args) {
	return spawnSync(command, args, { encoding: 'utf8', timeout: 10000 });
}

function probe(run, command, args) {
	const result = run(command, args);
	const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
	return { available: !result.error && result.status === 0, output, error: result.error?.code || undefined };
}

function inspectPreparedApp(repoRoot, app) {
	if (!app || typeof app.appId !== 'string' || !app.appId) return { status: 'unavailable', reason: 'Application identity is not configured.' };
	const directory = path.join(repoRoot, 'build', app.appId, 'web');
	const manifestPath = path.join(directory, 'app.json');
	if (!fs.existsSync(manifestPath)) return { status: 'not-prepared', expected: 'build/<appId>/web/app.json' };
	try {
		const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
		const entryName = typeof manifest.entry === 'string' ? decodeURIComponent(manifest.entry.split(/[?#]/, 1)[0]) : '';
		const entryPath = entryName ? path.resolve(directory, entryName) : '';
		const relativeEntry = entryPath ? path.relative(directory, entryPath) : '..';
		const entryExists = relativeEntry !== '..' && !relativeEntry.startsWith(`..${path.sep}`) && entryPath && fs.existsSync(entryPath) && fs.statSync(entryPath).isFile();
		const bridge = fs.existsSync(path.join(directory, '_cocreate/apps.js'));
		const iconPath = typeof manifest.icon === 'string' && manifest.icon ? path.resolve(directory, manifest.icon) : '';
		const iconRelative = iconPath ? path.relative(directory, iconPath) : '..';
		const icon = !iconPath ? 'not-configured' : (iconRelative !== '..' && !iconRelative.startsWith(`..${path.sep}`) && fs.existsSync(iconPath) ? 'available' : 'missing');
		const identityMatches = manifest.appId === app.appId && manifest.version === app.version;
		return {
			status: identityMatches && entryExists && bridge ? 'available' : 'incomplete-or-invalid',
			metadata: true,
			entry: entryExists,
			bridge,
			icon,
			identityMatches
		};
	} catch {
		return { status: 'invalid', metadata: false, entry: false };
	}
}

export function collectIOSDiagnostics({ repoRoot = root, appRoot = repoRoot, host = process.platform, architecture = process.arch, env = process.env, app, run = runCommand } = {}) {
	const xcode = probe(run, 'xcodebuild', ['-version']);
	const firstLaunch = xcode.available ? probe(run, 'xcodebuild', ['-checkFirstLaunchStatus']) : { available: false, output: '', error: xcode.error };
	const developerDirectory = probe(run, 'xcode-select', ['--print-path']);
	const swift = probe(run, 'swift', ['--version']);
	const phoneSdk = probe(run, 'xcrun', ['--sdk', 'iphoneos', '--show-sdk-path']);
	const simulatorSdk = probe(run, 'xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']);
	const runtimes = probe(run, 'xcrun', ['simctl', 'list', 'runtimes']);
	const projectDirectory = path.join(repoRoot, 'src/native/ios');
	const appId = typeof app?.appId === 'string' && /^[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(app.appId) ? app.appId : null;
	const resolveAppOutput = (configured, fallback) => configured ? path.resolve(appRoot, configured) : fallback;
	const buildWorkspace = appId ? resolveAppOutput(env.COCREATE_IOS_BUILD_DIR, path.join(appRoot, 'build', appId, 'ios')) : null;
	const distributionDirectory = resolveAppOutput(env.COCREATE_IOS_DIST_DIR, path.join(appRoot, 'dist/ios'));
	const configuredProject = env.COCREATE_IOS_PROJECT;
	const configuredProjectPath = configuredProject ? path.resolve(configuredProject) : path.join(projectDirectory, 'CoCreateApps.xcodeproj');
	const projectPresent = fs.existsSync(configuredProjectPath);
	const projectStatus = !projectPresent ? 'missing' : (configuredProject && !/\.(xcodeproj|xcworkspace)$/.test(configuredProjectPath) ? 'invalid' : 'available');
	const scheme = env.COCREATE_IOS_SCHEME || 'CoCreateApps';
	const schemePath = path.join(projectDirectory, 'CoCreateApps.xcodeproj', 'xcshareddata', 'xcschemes', `${scheme}.xcscheme`);
	const schemeStatus = configuredProject ? (projectStatus === 'available' ? 'unverified' : projectStatus) : (fs.existsSync(schemePath) ? 'available' : 'missing');
	const nativeBundle = fs.existsSync(path.join(repoRoot, 'dist/native/CoCreate-apps.native.min.js'));
	const prepared = inspectPreparedApp(appRoot, app);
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
	} catch {
		signingConfiguration = 'invalid';
	}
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
	const simulatorReady = localToolsAvailable && projectStatus === 'available' && schemeStatus === 'available';
	return {
		host: { os: host, architecture },
		localBuild: host !== 'darwin' ? 'unavailable-host-requires-macos' : (simulatorReady ? 'available' : 'missing-prerequisites'),
		tools: {
			xcode: { available: xcode.available, version: xcode.output.split('\n')[0] || '', firstLaunchReady: firstLaunch.available, error: xcode.error || firstLaunch.error },
			selectedDeveloperDirectory: developerDirectory.available ? { status: 'available', path: developerDirectory.output } : { status: 'unavailable', error: developerDirectory.error },
			swift: { ...swift, version: swift.output },
			sdks: { iphoneos: phoneSdk.available ? { status: 'available', path: phoneSdk.output } : { status: 'unavailable', error: phoneSdk.error }, iphonesimulator: simulatorSdk.available ? { status: 'available', path: simulatorSdk.output } : { status: 'unavailable', error: simulatorSdk.error } },
			simulator: { available: runtimes.available, runtimes: runtimes.available ? runtimes.output.split('\n').filter(line => /iOS\s+\d|tvOS\s+\d|watchOS\s+\d/.test(line)).map(line => line.trim()) : [], error: runtimes.error }
		},
		project: { directory: fs.existsSync(projectDirectory), selectedProject: projectStatus, scheme, schemeStatus },
		workspace: { directory: buildWorkspace, exists: Boolean(buildWorkspace && fs.existsSync(buildWorkspace)) },
		distributionDirectory,
		assets: { nativeBundle, prepared },
		artwork: { generator: false, strategy: 'exact-1024x1024-png', swiftAvailable: swift.available, configuredIcon: typeof app?.icon === 'string' && app.icon.length > 0, source: prepared.icon || 'unprepared' },
		signing: {
			configuration: signingConfiguration === 'invalid' ? 'invalid' : (signingConfigured ? 'valid' : 'not-configured'),
			...signing,
			simulator: 'not-required',
			deviceAndArchive: signingConfiguration === 'invalid' ? 'invalid-configuration' : (signingConfigured ? 'signing-material-and-Xcode-account-unverified' : 'not-configured; signing-material-and-Xcode-account-unverified'),
			exportOptions
		},
		release: { buildNumberConfigured: Boolean(buildNumber), buildNumberValid, requiredFor: ['archive', 'export'] },
		remote: { status: remote, hostConfigured: remoteHost, repositoryConfigured: remoteDirectory, readiness: remote === 'configured-unverified' ? 'not-checked; doctor does not connect to the host' : 'unavailable' }
	};
}

async function main() {
	if (!tools[platform]) { console.error('Usage: node scripts/doctor.mjs android|ios|windows'); process.exit(2); }
	const appPaths = resolveAppPaths(undefined, { packageRoot: root });
	const { apps } = await Config.prompt({ apps: {} }, false, false, appPaths.configPath);
	const report = { target: platform, host: process.platform, projectDirectory: path.join(root, 'src/native', platform), nativeBundle: fs.existsSync(path.join(root, 'dist/native/CoCreate-apps.native.min.js')), appConfiguration: Boolean(apps && typeof apps === 'object' && !Array.isArray(apps)), tools: {} };
	if (platform === 'ios') report.ios = collectIOSDiagnostics({ repoRoot: root, appRoot: appPaths.appRoot, app: apps });
	if (platform === 'android') {
		const appId = typeof apps?.appId === 'string' && /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/.test(apps.appId) ? apps.appId : null;
		const buildWorkspace = appId ? path.join(appPaths.appRoot, 'build', appId, 'android') : null;
		report.android = {
			templateDirectory: report.projectDirectory,
			buildWorkspace,
			distributionDirectory: path.join(appPaths.appRoot, 'dist/android'),
			stagedProject: buildWorkspace && fs.existsSync(path.join(buildWorkspace, 'gradlew'))
		};
	}
	if (platform === 'windows') {
		const appId = typeof apps?.appId === 'string' && /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/.test(apps.appId) ? apps.appId : null;
		const buildWorkspace = appId ? path.join(appPaths.appRoot, 'build', appId, 'windows') : null;
		report.windows = {
			templateDirectory: report.projectDirectory,
			buildWorkspace,
			distributionDirectory: path.join(appPaths.appRoot, 'dist/windows'),
			workspaceExists: Boolean(buildWorkspace && fs.existsSync(buildWorkspace))
		};
	}
	for (const [command, ...args] of tools[platform]) {
		if (platform === 'ios' && command === 'xcodebuild') {
			report.tools[command] = report.ios.tools.xcode.available ? report.ios.tools.xcode.version : report.ios.tools.xcode.error;
			continue;
		}
		const result = runCommand(command, args);
		report.tools[command] = result.error ? result.error.code : (result.stdout + result.stderr).trim().split('\n')[0];
	}
	report.projectPresent = fs.existsSync(report.projectDirectory) && fs.readdirSync(report.projectDirectory).some(name => /gradlew|\.xcodeproj$|\.xcworkspace$|\.csproj$/.test(name));
	report.signing = 'Not inspected; configure on the platform build host.';
	console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
