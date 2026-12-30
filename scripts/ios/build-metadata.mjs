import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAppPaths, resolveAppVersion, resolveAppDistributionPath } from '../config-path.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function createIOSBuildSettings(app, { action = 'simulator', buildNumber, configuration, signing = {} } = {}) {
	const appId = app?.appId;
	if (typeof appId !== 'string' || !/^[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(appId))
		throw new Error('iOS appId must contain dot-separated alphanumeric or hyphenated bundle identifier components.');
	if (typeof app.name !== 'string' || !app.name.trim() || /[\u0000-\u001f\u007f]|\$\(/.test(app.name))
		throw new Error('iOS app name must be a nonempty display name without control characters or build-setting expressions.');
	if (typeof app.version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(app.version))
		throw new Error('iOS version must be a stable three-component numeric version without prerelease or build metadata.');
	if (!['simulator', 'device', 'archive', 'export'].includes(action)) throw new Error('Unsupported iOS metadata build action.');

	if (buildNumber === undefined || buildNumber === '') {
		if (action === 'archive' || action === 'export') throw new Error('Set COCREATE_IOS_BUILD_NUMBER to a unique positive integer for Release archives and exports.');
		buildNumber = '1';
	}
	if (typeof buildNumber !== 'string' || !/^[1-9]\d*$/.test(buildNumber) || !Number.isSafeInteger(Number(buildNumber)))
		throw new Error('iOS build number must be a positive safe integer.');

	const isSimulator = action === 'simulator';
	const buildConfiguration = configuration || (action === 'simulator' || action === 'device' ? 'Debug' : 'Release');
	if (!['Debug', 'Release'].includes(buildConfiguration)) throw new Error('iOS build configuration must be Debug or Release.');
	if ((action === 'archive' || action === 'export') && buildConfiguration !== 'Release') throw new Error('iOS archives and exports require Release configuration.');
	const settings = {
		PRODUCT_BUNDLE_IDENTIFIER: appId,
		APP_DISPLAY_NAME: app.name,
		MARKETING_VERSION: app.version,
		CURRENT_PROJECT_VERSION: buildNumber
	};
	if (isSimulator) return { ...settings, CODE_SIGNING_ALLOWED: 'NO', CODE_SIGNING_REQUIRED: 'NO', CODE_SIGN_IDENTITY: '' };

	const style = signing.codeSignStyle || 'Automatic';
	if (!['Automatic', 'Manual'].includes(style)) throw new Error('COCREATE_IOS_CODE_SIGN_STYLE must be Automatic or Manual.');
	if (signing.developmentTeam !== undefined && signing.developmentTeam !== '' &&
		(typeof signing.developmentTeam !== 'string' || !/^[A-Z0-9]{10}$/.test(signing.developmentTeam)))
		throw new Error('COCREATE_IOS_DEVELOPMENT_TEAM must be a 10-character Apple team ID.');
	for (const [name, value] of Object.entries({ CODE_SIGN_IDENTITY: signing.codeSignIdentity, PROVISIONING_PROFILE_SPECIFIER: signing.provisioningProfileSpecifier })) {
		if (value !== undefined && value !== '' && (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]|\$\(/.test(value))) throw new Error(`${name} must be a nonempty value without control characters or build-setting expressions.`);
	}
	if (style === 'Manual' && !signing.provisioningProfileSpecifier) throw new Error('Manual iOS signing requires COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER.');
	if (style !== 'Manual' && (signing.codeSignIdentity || signing.provisioningProfileSpecifier)) throw new Error('Set COCREATE_IOS_CODE_SIGN_STYLE=Manual before specifying a signing identity or provisioning profile.');
	settings.CODE_SIGN_STYLE = style;
	if (signing.developmentTeam) settings.DEVELOPMENT_TEAM = signing.developmentTeam;
	if (signing.codeSignIdentity) settings.CODE_SIGN_IDENTITY = signing.codeSignIdentity;
	if (signing.provisioningProfileSpecifier) settings.PROVISIONING_PROFILE_SPECIFIER = signing.provisioningProfileSpecifier;
	return settings;
}

function createIOSBuildPaths(app, { action = 'simulator', buildNumber, configuration, runId = 'local', buildDirectory = path.join(root, 'build'), distributionDirectory = path.join(root, 'dist'), remoteRoot = root, appRoot, workspaceRoot } = {}) {
	const metadataAction = action === 'export' ? 'archive' : action;
	const settings = createIOSBuildSettings(app, { action: metadataAction, buildNumber, configuration });
	if (!/^[A-Za-z0-9-]+$/.test(runId)) throw new Error('iOS build run ID must contain only letters, digits, or hyphens.');
	const buildConfiguration = configuration || (action === 'simulator' || action === 'device' ? 'Debug' : 'Release');
	const destination = action === 'simulator' ? 'simulator' : 'device';
	const applicationWorkspace = workspaceRoot || (appRoot && path.join(appRoot, 'build', settings.PRODUCT_BUNDLE_IDENTIFIER, 'ios'));
	const buildRoot = applicationWorkspace
		? path.join(applicationWorkspace, settings.MARKETING_VERSION, `build-${settings.CURRENT_PROJECT_VERSION}`, buildConfiguration, destination)
		: path.join(buildDirectory, 'ios', 'apps', settings.PRODUCT_BUNDLE_IDENTIFIER,
			settings.MARKETING_VERSION, `build-${settings.CURRENT_PROJECT_VERSION}`, buildConfiguration, destination);
	const stageSuffix = path.join(settings.PRODUCT_BUNDLE_IDENTIFIER,
		settings.MARKETING_VERSION, `build-${settings.CURRENT_PROJECT_VERSION}`, buildConfiguration, destination, runId);
	const localStageRoot = applicationWorkspace
		? path.join(applicationWorkspace, 'remote-input', stageSuffix)
		: path.join(buildDirectory, 'ios-input', stageSuffix);
	const remoteStageRoot = path.join(remoteRoot, 'build', 'ios-input', stageSuffix);
	return {
		appId: settings.PRODUCT_BUNDLE_IDENTIFIER,
		version: settings.MARKETING_VERSION,
		buildNumber: settings.CURRENT_PROJECT_VERSION,
		configuration: buildConfiguration,
		destination,
		buildRoot,
		lockRoot: applicationWorkspace ? path.join(applicationWorkspace, 'locks') : path.join(buildDirectory, 'ios', 'locks'),
		projectPath: path.join(buildRoot, 'project'),
		preparedAssetsPath: appRoot ? path.join(appRoot, 'build', settings.PRODUCT_BUNDLE_IDENTIFIER, 'web') : path.join(buildRoot, 'prepared', 'web'),
		localStagingPath: path.join(localStageRoot, 'web'),
		metadataPath: path.join(buildRoot, 'metadata.json'),
		assetCatalogPath: path.join(buildRoot, 'Assets.xcassets'),
		derivedDataPath: path.join(buildRoot, 'DerivedData'),
		archivePath: path.join(buildRoot, 'archive', `${settings.PRODUCT_BUNDLE_IDENTIFIER}-${settings.MARKETING_VERSION}-${settings.CURRENT_PROJECT_VERSION}.xcarchive`),
		archiveStagePath: path.join(buildRoot, 'archive-operations', runId, `${settings.PRODUCT_BUNDLE_IDENTIFIER}-${settings.MARKETING_VERSION}-${settings.CURRENT_PROJECT_VERSION}.xcarchive`),
		exportStagePath: path.join(buildRoot, 'export-operations', runId),
		exportPath: path.join(distributionDirectory, ...(applicationWorkspace ? [] : ['ios']), settings.PRODUCT_BUNDLE_IDENTIFIER,
			settings.MARKETING_VERSION, `build-${settings.CURRENT_PROJECT_VERSION}`),
		remoteStageRoot,
		remoteAssetsPath: path.join(remoteStageRoot, 'web'),
		lockPath: path.join(buildRoot, '.build-lock')
	};
}

function configuredBuildPaths(app, action, buildNumber, configuration, runId = 'local', remoteRoot = root, configured = {}) {
	const remoteBuild = process.env.COCREATE_IOS_REMOTE_BUILD === '1';
	const appPaths = remoteBuild ? undefined : (configured.appPaths || resolveAppPaths(process.env.COCREATE_APPS_CONFIG, { packageRoot: root }));
	const appRoot = appPaths?.appRoot;
	const resolveOverride = (value, fallback) => value ? path.resolve(appRoot || root, value) : fallback;
	const workspaceRoot = process.env.COCREATE_IOS_BUILD_DIR
		? resolveOverride(process.env.COCREATE_IOS_BUILD_DIR, undefined)
		: (appRoot && path.join(appRoot, 'build', app.appId, 'ios'));
	const distributionDirectory = resolveAppDistributionPath(configured.apps || app, 'ios', {
		appRoot: appRoot || root,
		override: process.env.COCREATE_IOS_DIST_DIR
	});
	return createIOSBuildPaths(app, { action, buildNumber, configuration, runId, remoteRoot, appRoot, workspaceRoot, distributionDirectory });
}

async function writeIOSBuildSettings(manifestPath, { action = 'simulator', buildNumber, configuration, outputRoot, signing = {} } = {}) {
	const assetsPath = path.resolve(path.dirname(manifestPath));
	const app = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	await resolveLocalEntry(assetsPath, app.entry);
	const settings = createIOSBuildSettings(app, { action, buildNumber, configuration, signing });
	const configured = process.env.COCREATE_IOS_REMOTE_BUILD === '1' ? {} : await loadConfiguredApp(undefined, true);
	const paths = configuredBuildPaths(app, action, buildNumber, configuration, 'local', root, configured);
	settings.COCREATE_APPS_ASSETS = assetsPath;
	settings.COCREATE_IOS_BUILD_ROOT = paths.buildRoot;
	settings.COCREATE_IOS_ASSET_CATALOG = paths.assetCatalogPath;
	settings.COCREATE_IOS_DERIVED_DATA = paths.derivedDataPath;
	settings.COCREATE_IOS_ARCHIVE_PATH = paths.archivePath;
	settings.COCREATE_IOS_EXPORT_PATH = paths.exportPath;
	const output = outputRoot === undefined
		? paths.metadataPath
		: path.join(outputRoot, app.appId, app.version, settings.CURRENT_PROJECT_VERSION, `${paths.configuration}-${paths.destination}.json`);
	await fs.mkdir(path.dirname(output), { recursive: true });
	await fs.writeFile(output, JSON.stringify(settings, null, 2) + '\n');
	return output;
}

async function loadConfiguredApp(configPath, allowMissingApps = false) {
	const { default: Config } = await import('@cocreate/config');
	const appPaths = resolveAppPaths(configPath, { packageRoot: root });
	const { apps } = await Config.prompt({ apps: {} }, false, false, appPaths.configPath);
	if (!apps || typeof apps !== 'object' || Array.isArray(apps)) {
		if (!allowMissingApps) throw new Error('CoCreate configuration requires an apps object.');
		return { apps: {}, appPaths };
	}
	return { apps: { ...apps, version: resolveAppVersion(apps, appPaths.configPath) }, appPaths };
}

async function resolveLocalEntry(assetsPath, entry) {
	if (typeof entry !== 'string' || !entry.trim() || entry.includes('\\') || path.isAbsolute(entry) || path.win32.isAbsolute(entry))
		throw new Error('iOS app entry must be a relative local file path.');
	if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(entry) || entry.startsWith('//'))
		throw new Error('Remote iOS app entries are not supported yet; remote loading is deferred to IOS02.');
	let parsed;
	try { parsed = new URL(entry, 'https://ios-entry.invalid/'); }
	catch { throw new Error('iOS app entry is invalid.'); }
	if (parsed.origin !== 'https://ios-entry.invalid' || parsed.pathname.startsWith('//'))
		throw new Error('Remote iOS app entries are not supported yet; remote loading is deferred to IOS02.');
	let decodedPath;
	try { decodedPath = decodeURIComponent(entry.split(/[?#]/, 1)[0]); }
	catch { throw new Error('iOS app entry contains invalid path encoding.'); }
	if (!decodedPath || decodedPath.startsWith('/') || decodedPath.split('/').some(part => part === '..' || part === '.'))
		throw new Error('iOS app entry must remain within the prepared web directory.');
	const rootPath = await fs.realpath(assetsPath);
	const entryPath = await fs.realpath(path.join(rootPath, ...decodedPath.split('/')));
	const relative = path.relative(rootPath, entryPath);
	if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
		throw new Error('iOS app entry must remain within the prepared web directory.');
	if (!(await fs.stat(entryPath)).isFile()) throw new Error('iOS app entry must be a file.');
	return { path: entryPath, fragment: parsed.hash };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv[2] === '--xcodebuild') {
			const settings = JSON.parse(await fs.readFile(process.argv[3], 'utf8'));
			for (const [key, value] of Object.entries(settings)) process.stdout.write(`${key}=${value}\0`);
		} else if (process.argv[2] === '--paths-config') {
			const [action, buildNumber, runId, remoteRoot, configuration] = process.argv.slice(3);
			const configured = await loadConfiguredApp();
			const paths = configuredBuildPaths(configured.apps, action, buildNumber, configuration, runId, remoteRoot || root, configured);
			console.log(JSON.stringify(paths));
		} else if (process.argv[2] === '--paths') {
			const [manifestPath, action, buildNumber, runId, remoteRoot, configuration] = process.argv.slice(3);
			const app = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
			const configured = process.env.COCREATE_IOS_REMOTE_BUILD === '1' ? {} : await loadConfiguredApp(undefined, true);
			const paths = configuredBuildPaths(app, action, buildNumber, configuration, runId, remoteRoot || root, configured);
			console.log(JSON.stringify(paths));
		} else {
			const [manifestPath, action, buildNumber, configuration] = process.argv.slice(2);
			if (!manifestPath || !action) throw new Error('Usage: build-metadata.mjs <app.json> <simulator|device|archive|export> [build-number] [Debug|Release]');
			const signing = {
				developmentTeam: process.env.COCREATE_IOS_DEVELOPMENT_TEAM,
				codeSignStyle: process.env.COCREATE_IOS_CODE_SIGN_STYLE,
				codeSignIdentity: process.env.COCREATE_IOS_CODE_SIGN_IDENTITY,
				provisioningProfileSpecifier: process.env.COCREATE_IOS_PROVISIONING_PROFILE_SPECIFIER
			};
			console.log(await writeIOSBuildSettings(manifestPath, { action, buildNumber, configuration, signing }));
		}
	} catch (error) {
		console.error(`iOS build metadata failed: ${error.message}`);
		process.exitCode = 1;
	}
}

export { createIOSBuildSettings, createIOSBuildPaths, writeIOSBuildSettings, resolveLocalEntry };
