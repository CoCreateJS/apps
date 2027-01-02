import path from 'node:path';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveApplicationDefinition } from '../application-definition.mjs';
import { prepareApp } from '../prepare.mjs';
import { resolveAppDistributionPath } from '../config-path.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const applicationIdPattern = /^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/;

export async function resolveAndroidBuild({ configPath, cwd, env = process.env, root = packageRoot } = {}) {
	const application = await resolveApplicationDefinition({ configPath, cwd, packageRoot: root });
	if (!applicationIdPattern.test(application.id))
		throw new Error(`Android applicationId must be a valid dot-separated Android package name; received "${application.id}".`);
	const preparedPath = env.COCREATE_APPS_ASSETS
		? path.resolve(root, env.COCREATE_APPS_ASSETS)
		: (await prepareApp({ application, repoRoot: root })).output;
	let prepared;
	try { prepared = JSON.parse(await fs.readFile(path.join(preparedPath, 'app.json'), 'utf8')); }
	catch (error) { throw new Error(`Prepared Android app metadata is missing or invalid at ${preparedPath}: ${error.message}`); }
	if (prepared.appId !== application.id || prepared.version !== application.metadata.version)
		throw new Error('Prepared Android app identity or version does not match the normalized application definition.');
	const buildDirectory = path.resolve(application.projectRoot,
		env.COCREATE_ANDROID_BUILD_DIR || path.join('build', application.id, 'android'));
	const distributionDirectory = resolveAppDistributionPath({ output: application.outputRoot }, 'android', {
		appRoot: application.projectRoot
	});
	return { application, preparedPath, buildDirectory, distributionDirectory };
}

export async function buildAndroid({ variant = 'release', configPath, cwd, env = process.env, root = packageRoot } = {}) {
	if (!['debug', 'release'].includes(variant)) throw new Error('Android build variant must be debug or release.');
	if (!['linux', 'darwin'].includes(process.platform)) throw new Error('Android packaging requires Linux or macOS.');
	const wrapper = path.join(root, 'src/native/android/gradlew');
	try {
		const wrapperStat = await fs.stat(wrapper);
		if (!wrapperStat.isFile() || !(wrapperStat.mode & 0o111)) throw new Error();
	} catch { throw new Error(`Android host project template is not available: expected executable ${wrapper}.`); }
	const context = await resolveAndroidBuild({ configPath, cwd, env, root });
	const result = spawnSync('bash', [path.join(root, 'scripts/android/build.sh'), variant], {
		cwd: context.application.projectRoot,
		env: {
			...env,
			COCREATE_APPS_ASSETS: context.preparedPath,
			COCREATE_ANDROID_BUILD_DIR: context.buildDirectory,
			COCREATE_APPS_ANDROID_DIST_DIRECTORY: context.distributionDirectory
		},
		stdio: 'inherit'
	});
	if (result.error) throw result.error;
	if (result.status !== 0) throw new Error(`Android ${variant} build failed${result.signal ? ` (${result.signal})` : ` with exit code ${result.status}`}.`);
	return context;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const invocationRoot = process.env.COCREATE_APPS_CONFIG
		? path.dirname(path.resolve(process.env.COCREATE_APPS_CONFIG))
		: process.env.INIT_CWD;
	if (invocationRoot && path.resolve(invocationRoot) !== process.cwd()) {
		const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
			cwd: invocationRoot, env: process.env, stdio: 'inherit'
		});
		if (result.error) { console.error(`Android build failed: ${result.error.message}`); process.exitCode = 1; }
		else process.exitCode = result.status ?? 1;
	} else {
		try { await buildAndroid({ variant: process.argv[2] || 'release' }); }
		catch (error) {
			console.error(`Android build failed: ${error.message}`);
			process.exitCode = 1;
		}
	}
}
