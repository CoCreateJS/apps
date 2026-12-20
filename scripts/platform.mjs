import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const platforms = ['android', 'ios', 'windows'];
const actions = ['setup', 'doctor', 'build'];

const [action, target, ...extra] = process.argv.slice(2);
if (!actions.includes(action) || (target && !platforms.includes(target)) || extra.length) {
	console.error('Usage: node scripts/platform.mjs setup|doctor|build [android|ios|windows]');
	process.exit(2);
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
	const result = spawnSync(process.execPath, [npm, 'run', command], {
		cwd: root,
		stdio: 'inherit'
	});
	if (result.error) console.error(result.error.message);
	if (result.error || result.status !== 0) {
		console.error(command + ' failed.');
		failed = true;
	}
}
process.exitCode = failed ? 1 : 0;
