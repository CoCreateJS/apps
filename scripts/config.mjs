import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

export function loadAppsConfig({ configPath, repoRoot = defaultRoot } = {}) {
	configPath = path.resolve(configPath || process.env.COCREATE_APPS_CONFIG || path.join(repoRoot, 'CoCreate.config.js'));
	delete require.cache[require.resolve(configPath)];
	const config = require(configPath).apps;
	if (!config || typeof config !== 'object' || Array.isArray(config)) {
		throw new Error('CoCreate configuration requires an apps object.');
	}
	return { config, configPath };
}
