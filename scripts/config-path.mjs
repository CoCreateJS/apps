import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const defaultPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distributionPlatforms = ['android', 'windows', 'ios', 'chrome'];
const distributionOverrides = {
	windows: 'COCREATE_WINDOWS_DIST_DIR',
	ios: 'COCREATE_IOS_DIST_DIR',
	chrome: 'COCREATE_CHROME_DIST_DIR'
};

export function resolveConfigPath(configPath, {
    cwd = process.env.INIT_CWD || process.cwd(),
    configName = 'CoCreate.config.js',
    environmentVariable,
    fallbackPath,
    label = 'Configuration'
} = {}) {
	const selected = configPath ?? (environmentVariable ? process.env[environmentVariable] : undefined);
	if (selected !== undefined) {
		if (typeof selected !== 'string' || !selected.trim()) throw new Error(`Selected ${label.toLowerCase()} path must be nonempty.`);
		const resolved = path.resolve(cwd, selected);
		let stat;
		try { stat = fs.statSync(resolved); }
		catch { throw new Error(`Selected ${label.toLowerCase()} does not exist: ${resolved}`); }
		if (!stat.isFile()) throw new Error(`Selected ${label.toLowerCase()} is not a file: ${resolved}`);
		return resolved;
	}

 const invocationConfig = path.resolve(cwd, configName);
	if (fs.existsSync(invocationConfig)) {
		if (!fs.statSync(invocationConfig).isFile()) throw new Error(`${label} is not a file: ${invocationConfig}`);
		return invocationConfig;
	}
	if (fallbackPath !== undefined && fallbackPath !== null) return path.resolve(fallbackPath);
	throw new Error(`${label} was not found in the invoking application directory: ${invocationConfig}`);
}

export function resolveAppConfigPath(configPath, { cwd = process.env.INIT_CWD || process.cwd() } = {}) {
 return resolveConfigPath(configPath, {
  cwd,
  configName: 'CoCreate.config.js',
  environmentVariable: 'COCREATE_APPS_CONFIG',
  label: 'Application configuration'
 });
}

export function resolveAppPaths(configPath, options = {}) {
	const selectedConfigPath = resolveAppConfigPath(configPath, options);
	return {
		packageRoot: path.resolve(options.packageRoot ?? options.repoRoot ?? defaultPackageRoot),
		appRoot: path.dirname(selectedConfigPath),
		configPath: selectedConfigPath
	};
}

export function resolveAppDistributionPath(app, platform, { appRoot = process.cwd(), override } = {}) {
	if (!distributionPlatforms.includes(platform)) throw new Error(`Unsupported distribution platform: ${platform}.`);
	const root = path.resolve(appRoot);
	const configuredOutput = app?.output;
	if (configuredOutput !== undefined && (typeof configuredOutput !== 'string' || !configuredOutput.trim() || /[\u0000-\u001f\u007f]/.test(configuredOutput)))
		throw new Error('apps.output must be a nonempty filesystem path string.');
	const outputRoot = path.resolve(root, configuredOutput ?? './dist');
	if (override !== undefined && override !== '') {
		if (typeof override !== 'string' || !override.trim() || /[\u0000-\u001f\u007f]/.test(override))
			throw new Error(`${distributionOverrides[platform]} must be a nonempty filesystem path string.`);
		return path.resolve(root, override);
	}
	return path.join(outputRoot, platform);
}

export function loadAppPackageMetadata(configPath, { required = false } = {}) {
	const packagePath = path.join(path.dirname(configPath), 'package.json');
	let contents;
	try { contents = fs.readFileSync(packagePath, 'utf8'); }
	catch (error) {
		if (!required && error.code === 'ENOENT') return undefined;
		throw new Error('App version is not configured and the application package.json is missing or malformed.');
	}
	try {
		const metadata = JSON.parse(contents);
		if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) return metadata;
	} catch {}
	if (!required) return undefined;
	throw new Error('App version is not configured and the application package.json is missing or malformed.');
}

export function resolveAppVersion(config, configPath, packageMetadata) {
	let version = config.version;
	if (version === undefined) {
		packageMetadata ??= loadAppPackageMetadata(configPath, { required: true });
		version = packageMetadata?.version;
	}
	if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version))
		throw new Error(config.version === undefined
			? 'App version is not configured and the application package.json must contain a semantic version.'
			: 'App configuration requires a semantic version in apps.version.');
	return version;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const args = process.argv.slice(2);
		if (args[0] === '--app-root') {
			if (args.length !== 1 && (args.length !== 3 || args[1] !== '--config')) throw new Error('Usage: config-path.mjs --app-root [--config <application-config-path>]');
			console.log(resolveAppPaths(args[2], { packageRoot: defaultPackageRoot }).appRoot);
		} else if (args[0] === '--distribution') {
			if (args.length !== 2 || !distributionPlatforms.includes(args[1])) throw new Error('Usage: config-path.mjs --distribution <android|windows|ios|chrome>');
			if (args[1] === 'chrome' || args[1] === 'android') {
				const definitionUrl = new URL('./application-definition.mjs', import.meta.url).href;
				const source = `import { resolveApplicationDefinition } from ${JSON.stringify(definitionUrl)};\n` +
					`import { resolveAppDistributionPath } from ${JSON.stringify(new URL('./config-path.mjs', import.meta.url).href)};\n` +
					`const application = await resolveApplicationDefinition({ packageRoot: ${JSON.stringify(defaultPackageRoot)} });\n` +
					`const platform = ${JSON.stringify(args[1])};\n` +
					`const override = platform === 'chrome' ? process.env.COCREATE_CHROME_DIST_DIR : undefined;\n` +
					`console.log(resolveAppDistributionPath({ output: application.outputRoot }, platform, { appRoot: application.projectRoot, override }));`;
				const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
					cwd: process.env.INIT_CWD || process.cwd(), env: process.env, stdio: 'inherit'
				});
				if (result.error) throw result.error;
				if (result.status !== 0) throw new Error(`${args[1]} distribution path resolution failed with exit code ${result.status}.`);
			} else {
				const { default: Config } = await import('@cocreate/config');
				const appPaths = resolveAppPaths(undefined, { packageRoot: defaultPackageRoot });
				const { apps } = await Config.prompt({ apps: {} }, false, false, appPaths.configPath);
				if (!apps || typeof apps !== 'object' || Array.isArray(apps)) throw new Error('CoCreate configuration requires an apps object.');
				console.log(resolveAppDistributionPath(apps, args[1], { appRoot: appPaths.appRoot, override: process.env[distributionOverrides[args[1]]] }));
			}
		} else {
			if (args.length && (args.length !== 2 || args[0] !== '--config')) throw new Error('Usage: config-path.mjs [--config <application-config-path>]');
			console.log(resolveAppConfigPath(args[1]));
		}
	} catch (error) {
		console.error(`Apps configuration selection failed: ${error.message}`);
		process.exitCode = 1;
	}
}
