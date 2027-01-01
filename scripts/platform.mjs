import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveAppConfigPath } from './config-path.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const platforms = ['android', 'ios', 'windows', 'chrome'];
const actions = ['setup', 'doctor', 'build'];
const usage = 'Usage: platform.mjs setup <platform>|doctor [platform]|build <platform> [device|simulator [Debug|Release]] [--config <path>]';

const args = process.argv.slice(2);
let requestedConfig;
const invocationArgs = [];
for (let index = 0; index < args.length; index++) {
	if (args[index] === '--config') {
		if (requestedConfig !== undefined || !args[index + 1]) {
			console.error('Usage: platform.mjs setup|doctor|build [android|ios|windows|chrome] [device|simulator [Debug|Release]] [--config <application-config-path>]');
			process.exit(2);
		}
		requestedConfig = args[++index];
	} else {
		invocationArgs.push(args[index]);
	}
}
const [action, target, ...extra] = invocationArgs;
const iosBuildArgs = action === 'build' && target === 'ios' &&
	((extra.length === 0) || (['device', 'simulator'].includes(extra[0]) && (extra.length === 1 || (extra.length === 2 && ['Debug', 'Release'].includes(extra[1])))));

function fail(message) {
	console.error(`${message}\n${usage}`);
	process.exit(2);
}

if (!actions.includes(action)) fail('Choose setup, doctor, or build.');
if (target && !platforms.includes(target)) fail(`Unknown platform: ${target}`);
if (action === 'build' && !target) fail('Build requires exactly one platform target.');
if (action === 'setup' && !target) fail('Setup requires exactly one platform target.');
if (action === 'doctor' && extra.length) fail('Doctor accepts at most one platform target.');
if (action === 'setup' && extra.length) fail('Setup accepts exactly one platform target.');
if (action === 'build' && extra.length && !iosBuildArgs) fail('Build accepts exactly one platform target; only iOS also accepts a destination and configuration.');

const configPath = resolveAppConfigPath(requestedConfig);
if (target === 'chrome' && action === 'build') {
	console.error('Chrome extension packaging is not implemented yet.');
	process.exit(1);
}
if (target === 'chrome' && action === 'setup') {
	console.log('Chrome requires no native SDK setup; extension packaging is not implemented yet.');
	process.exit(0);
}
const selected = target ? [target] : platforms;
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
