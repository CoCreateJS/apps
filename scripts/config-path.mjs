import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultPackageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveAppConfigPath(configPath, { packageRoot, repoRoot, cwd = process.env.INIT_CWD || process.cwd() } = {}) {
	const appsPackageRoot = path.resolve(packageRoot ?? repoRoot ?? defaultPackageRoot);
	const selected = configPath ?? process.env.COCREATE_APPS_CONFIG;
	if (selected !== undefined) {
		if (typeof selected !== 'string' || !selected.trim()) throw new Error('Selected application configuration path must be nonempty.');
		const resolved = path.resolve(cwd, selected);
		let stat;
		try { stat = fs.statSync(resolved); }
		catch { throw new Error(`Selected application configuration does not exist: ${resolved}`); }
		if (!stat.isFile()) throw new Error(`Selected application configuration is not a file: ${resolved}`);
		return resolved;
	}

	const invocationConfig = path.resolve(cwd, 'CoCreate.config.js');
	if (fs.existsSync(invocationConfig)) {
		if (!fs.statSync(invocationConfig).isFile()) throw new Error(`Application configuration is not a file: ${invocationConfig}`);
		return invocationConfig;
	}
	return path.join(appsPackageRoot, 'CoCreate.config.js');
}

export function resolveAppPaths(configPath, options = {}) {
	const selectedConfigPath = resolveAppConfigPath(configPath, options);
	return {
		packageRoot: path.resolve(options.packageRoot ?? options.repoRoot ?? defaultPackageRoot),
		appRoot: path.dirname(selectedConfigPath),
		configPath: selectedConfigPath
	};
}

export function resolveAppVersion(config, configPath) {
	let version = config.version;
	if (version === undefined) {
		let packageMetadata;
		try { packageMetadata = JSON.parse(fs.readFileSync(path.join(path.dirname(configPath), 'package.json'), 'utf8')); }
		catch { throw new Error('App version is not configured and the application package.json is missing or malformed.'); }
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
		if (args.length && (args.length !== 2 || args[0] !== '--config')) throw new Error('Usage: config-path.mjs [--config <application-config-path>]');
		console.log(resolveAppConfigPath(args[1]));
	} catch (error) {
		console.error(`Apps configuration selection failed: ${error.message}`);
		process.exitCode = 1;
	}
}
