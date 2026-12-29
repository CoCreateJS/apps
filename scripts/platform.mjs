import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Config from '@cocreate/config';
import { resolveAppConfigPath } from './config-path.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const platforms = ['android', 'ios', 'windows'];
const actions = ['setup', 'doctor', 'build'];

const args = process.argv.slice(2);
let requestedConfig;
const invocationArgs = [];
for (let index = 0; index < args.length; index++) {
	if (args[index] === '--config') {
		if (requestedConfig !== undefined || !args[index + 1]) {
			console.error('Usage: platform.mjs setup|doctor|build [android|ios|windows] [device|simulator [Debug|Release]] [--config <application-config-path>]');
			process.exit(2);
		}
		requestedConfig = args[++index];
	} else {
		invocationArgs.push(args[index]);
	}
}
const configPath = resolveAppConfigPath(requestedConfig, { repoRoot: root });
const [action, target, ...extra] = invocationArgs;
const iosBuildArgs = action === 'build' && target === 'ios' &&
	((extra.length === 0) || (['device', 'simulator'].includes(extra[0]) && (extra.length === 1 || (extra.length === 2 && ['Debug', 'Release'].includes(extra[1])))));
if (!actions.includes(action) || (target && !platforms.includes(target)) || (extra.length && !iosBuildArgs)) {
	console.error('Usage: node scripts/platform.mjs setup|doctor|build [android|ios|windows] [device|simulator [Debug|Release]] [--config <application-config-path>]');
	process.exit(2);
}

let selected = [target];
if (!target) {
	const { apps } = await Config.prompt({
		'apps.platforms': ''
	}, true, true, configPath);
	const configured = apps?.platforms;
	if (!configured || typeof configured !== 'object' || Array.isArray(configured)) {
		console.error('CoCreate configuration requires an apps.platforms object.');
		process.exit(2);
	}
	selected = platforms.filter(platform => configured[platform]?.enabled === true);
	if (!selected.length) {
		console.error('No native platforms enabled in apps.platforms.');
		process.exit(2);
	}
}
const npm = process.env.npm_execpath;
if (!npm) {
	console.error('Run this dispatcher through npm or yarn.');
	process.exit(2);
}

let failed = false;
for (const platform of selected) {
	const command = 'apps:' + platform + ':' + action;
	console.log('\n' + command);
	const npmArgs = [npm, 'run', command];
	if (platform === 'ios' && extra.length) npmArgs.push('--', ...extra);
	const result = spawnSync(process.execPath, npmArgs, {
		cwd: root,
		env: { ...process.env, COCREATE_APPS_CONFIG: configPath },
		stdio: 'inherit'
	});
	if (result.error) console.error(result.error.message);
	if (result.error || result.status !== 0) {
		console.error(command + ' failed.');
		failed = true;
	}
}
process.exitCode = failed ? 1 : 0;
