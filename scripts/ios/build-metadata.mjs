import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function createIOSBuildSettings(app, { action = 'simulator', buildNumber } = {}) {
	const appId = app?.appId;
	if (typeof appId !== 'string' || !/^[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9]+(?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/.test(appId))
		throw new Error('iOS appId must contain dot-separated alphanumeric or hyphenated bundle identifier components.');
	if (typeof app.name !== 'string' || !app.name.trim() || /[\u0000-\u001f\u007f]|\$\(/.test(app.name))
		throw new Error('iOS app name must be a nonempty display name without control characters or build-setting expressions.');
	if (typeof app.version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(app.version))
		throw new Error('iOS version must be a stable three-component numeric version without prerelease or build metadata.');
	if (!['simulator', 'archive'].includes(action)) throw new Error('Unsupported iOS metadata build action.');

	if (buildNumber === undefined || buildNumber === '') {
		if (action === 'archive') throw new Error('Set COCREATE_IOS_BUILD_NUMBER to a unique positive integer for Release archives.');
		buildNumber = '1';
	}
	if (typeof buildNumber !== 'string' || !/^[1-9]\d*$/.test(buildNumber) || !Number.isSafeInteger(Number(buildNumber)))
		throw new Error('iOS build number must be a positive safe integer.');

	return {
		PRODUCT_BUNDLE_IDENTIFIER: appId,
		APP_DISPLAY_NAME: app.name,
		MARKETING_VERSION: app.version,
		CURRENT_PROJECT_VERSION: buildNumber
	};
}

async function writeIOSBuildSettings(manifestPath, { action = 'simulator', buildNumber, outputRoot = path.join(root, 'build', 'ios', 'metadata') } = {}) {
	const app = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	const settings = createIOSBuildSettings(app, { action, buildNumber });
	const output = path.join(outputRoot, app.appId, app.version,
		`${settings.CURRENT_PROJECT_VERSION}.json`);
	await fs.mkdir(path.dirname(output), { recursive: true });
	await fs.writeFile(output, JSON.stringify(settings, null, 2) + '\n');
	return output;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv[2] === '--xcodebuild') {
			const settings = JSON.parse(await fs.readFile(process.argv[3], 'utf8'));
			for (const [key, value] of Object.entries(settings)) process.stdout.write(`${key}=${value}\0`);
		} else {
			const [manifestPath, action, buildNumber] = process.argv.slice(2);
			if (!manifestPath || !action) throw new Error('Usage: build-metadata.mjs <app.json> <simulator|archive> [build-number]');
			console.log(await writeIOSBuildSettings(manifestPath, { action, buildNumber }));
		}
	} catch (error) {
		console.error(`iOS build metadata failed: ${error.message}`);
		process.exitCode = 1;
	}
}

export { createIOSBuildSettings, writeIOSBuildSettings };
