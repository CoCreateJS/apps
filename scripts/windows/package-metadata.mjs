import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const forbiddenNames = new Set(['con', 'prn', 'aux', 'nul', ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`), ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`)]);

export function createWindowsPackageMetadata(config, architecture, configuration) {
	const appId = config?.appId;
	const packageName = typeof appId === 'string' ? appId.toLowerCase() : '';
	if (typeof appId !== 'string' || appId.length < 3 || appId.length > 50 || !/^[A-Za-z0-9.-]+$/.test(appId) || appId.endsWith('.') || packageName.includes('.xn--') || packageName.startsWith('xn--') || [...forbiddenNames].some(name => packageName === name || packageName.startsWith(`${name}.`))) {
		throw new Error('App appId is not a valid Windows package identity name.');
	}
	if (typeof config.version !== 'string' || !/^(?<major>0|[1-9]\d*)\.(?<minor>0|[1-9]\d*)\.(?<patch>0|[1-9]\d*)$/.test(config.version)) {
		throw new Error('Windows packages require a stable three-part semantic version without prerelease or build metadata.');
	}
	const [, major, minor, patch] = config.version.match(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
	const components = [major, minor, patch].map(Number);
	if (components.some(component => !Number.isSafeInteger(component) || component > 65535) || components[0] === 0) {
		throw new Error('Windows package version requires a major component from 1 to 65535 and minor and patch components from 0 to 65535.');
	}
	if (!['x64', 'arm64', 'x86'].includes(architecture) || !['Debug', 'Release'].includes(configuration)) {
		throw new Error('Windows package architecture or configuration is unsupported.');
	}
	return {
		appId,
		applicationVersion: config.version,
		packageVersion: `${components.join('.')}.0`,
		architecture,
		configuration,
		fileName: `${appId}-${config.version}-${architecture}-${configuration.toLowerCase()}.msix`
	};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const [configPath, architecture, configuration] = process.argv.slice(2);
		if (!configPath || !architecture || !configuration) throw new Error('Usage: node package-metadata.mjs <app.json> <architecture> <configuration>');
		const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
		console.log(JSON.stringify(createWindowsPackageMetadata(config, architecture, configuration)));
	} catch (error) {
		console.error(`Windows package metadata failed: ${error.message}`);
		process.exitCode = 1;
	}
}
